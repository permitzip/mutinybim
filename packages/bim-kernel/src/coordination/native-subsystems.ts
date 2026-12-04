import { z } from "zod";
import { canonicalBytes, payloadDigest } from "../authorship/canonical";
import { CONNECTOR_DOMAINS } from "../parts";
import { angleBetween, connectorAccepts, dist3, len3, partConnector, portInfo, type PortInfo, type WorldConnector } from "../routing/geometry";
import { connectorDomainOf, sameSize } from "../routing/rules";
import { RUN_DOMAINS, type RunPoint, type RunSize } from "../routing/types";
import type { ModelState, PartInstance } from "../types";

const id = z.string().min(1).max(200).refine((value) => value.trim() === value);
const point = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict();
const port = z.object({ elementId: id, port: id }).strict();
const end = { id, from: port, to: port, toleranceMm: z.number().positive().max(100), toleranceDeg: z.number().positive().max(15) };
const member = z.object({
  id, role: id, typeId: id, levelId: id, zone: id,
  // Local insertion height above the selected level, not absolute Z.
  pose: z.object({ atMm: point, rotationDeg: z.number().finite(), toleranceMm: z.number().positive().max(100), toleranceDeg: z.number().positive().max(15) }).strict(),
}).strict();
const attachment = z.object({ ...end, kind: z.literal("attachment"), connectorDomain: z.enum(CONNECTOR_DOMAINS), service: id }).strict();
const routeStep = z.object({ elementId: id, enter: id, exit: id }).strict();
const route = z.object({
  ...end, kind: z.literal("route"), domain: z.enum(RUN_DOMAINS), systemId: id, service: id,
  path: z.array(routeStep).max(200).optional(),
}).strict();

const nativeSubsystemSchema = z.object({
  id, members: z.array(member).min(2).max(100),
  interfaces: z.array(z.discriminatedUnion("kind", [attachment, route])).min(1).max(100),
}).strict().superRefine((recipe, ctx) => {
  const members = new Set(recipe.members.map((row) => row.id));
  const check = (valid: boolean, message: string, path: (string | number)[]) => {
    if (!valid) ctx.addIssue({ code: "custom", message, path });
  };
  check(members.size === recipe.members.length, "Member IDs must be unique.", ["members"]);
  check(new Set(recipe.interfaces.map((row) => row.id)).size === recipe.interfaces.length, "Interface IDs must be unique.", ["interfaces"]);
  for (const [i, row] of recipe.interfaces.entries()) {
    check(members.has(row.from.elementId) && members.has(row.to.elementId) && row.from.elementId !== row.to.elementId, "An interface needs two distinct declared native members.", ["interfaces", i]);
    if (row.kind !== "route" || !row.path) continue;
    check(new Set(row.path.map((step) => step.elementId)).size === row.path.length, "An authored route cannot repeat a native element.", ["interfaces", i, "path"]);
    for (const [j, step] of row.path.entries()) {
      check(step.enter !== step.exit && !members.has(step.elementId), "A route step must use two distinct ports on a non-member.", ["interfaces", i, "path", j]);
    }
  }
});

export type NativeSubsystemRecipe = z.input<typeof nativeSubsystemSchema>;
type Endpoint = z.infer<typeof port>;
type Interface = NativeSubsystemRecipe["interfaces"][number];
type IssueCode =
  | "member_missing" | "member_type" | "member_level" | "member_zone" | "member_pose"
  | "member_unverified" | "connector_missing" | "connector_service" | "connector_size"
  | "route_not_supplied" | "system_missing" | "route_element" | "route_port" | "joint_link" | "joint_position" | "joint_direction";

interface Issue {
  readonly code: IssueCode;
  readonly subject: string;
}

interface NativeJoint {
  readonly ref: Endpoint;
  readonly atMm: RunPoint;
  readonly direction: RunPoint;
  readonly elementVersion: number;
  readonly link?: Endpoint;
  readonly size?: RunSize;
}

interface MemberEvidence {
  readonly id: string;
  readonly role: string;
  readonly observed?: {
    readonly typeId: string;
    readonly levelId: string;
    readonly zone: string | null;
    readonly atMm: RunPoint;
    readonly rotationDeg: number;
    readonly elementVersion: number;
    readonly typeVersion: number;
    readonly levelVersion: number;
  };
  readonly issues: readonly Issue[];
}

interface InterfaceEvidence {
  readonly id: string;
  readonly status: "unresolved" | "references_aligned" | "native_route_verified";
  readonly joints: readonly NativeJoint[];
  readonly systemVersion?: number;
  readonly issues: readonly Issue[];
}

export interface NativeSubsystemReceipt {
  readonly format: "mutinybim-native-subsystem-v1";
  readonly modelId: string;
  readonly recipeId: string;
  readonly digest: string;
  readonly status: "layouts_verified" | "unresolved";
  readonly members: readonly MemberEvidence[];
  readonly interfaces: readonly InterfaceEvidence[];
}

const keyOf = (ref: Endpoint): string => `${ref.elementId}:${ref.port}`;
const matches = (link: Endpoint | undefined, ref: Endpoint): boolean => link?.elementId === ref.elementId && link.port === ref.port;
// Native rotation/rounding can produce -0. Use the same values the JSON receipt will carry.
const jsonPoint = ({ x, y, z }: RunPoint): RunPoint => ({ x: x + 0, y: y + 0, z: z + 0 });

function facing(issues: Issue[], left: NativeJoint, right: NativeJoint, spec: Interface): void {
  const subject = `${keyOf(left.ref)} / ${keyOf(right.ref)}`;
  if (dist3(left.atMm, right.atMm) > spec.toleranceMm) issues.push({ code: "joint_position", subject });
  if (len3(left.direction) === 0 || len3(right.direction) === 0 || 180 - angleBetween(left.direction, right.direction) > spec.toleranceDeg) {
    issues.push({ code: "joint_direction", subject });
  }
}

/**
 * Review exactly the supplied native placement and connections. No route search, connect,
 * sizing, or host approval. Z at an interface includes that element's stored level offset.
 */
export function reviewNativeSubsystem(model: ModelState, input: NativeSubsystemRecipe): NativeSubsystemReceipt {
  const recipe = nativeSubsystemSchema.parse(input);
  const elements = model.elements;
  const validMembers = new Map<string, PartInstance>();
  const members = recipe.members.map((expected): MemberEvidence => {
    const part = elements[expected.id];
    const issues: Issue[] = [];
    const issue = (code: IssueCode) => issues.push({ code, subject: expected.id });
    if (part?.kind !== "part" || part.planned) {
      issue("member_missing");
      return { id: expected.id, role: expected.role, issues };
    }
    const type = elements[part.typeId];
    const level = elements[part.levelId];
    if (type?.kind !== "part_type" || part.typeId !== expected.typeId) issue("member_type");
    if (level?.kind !== "level" || part.levelId !== expected.levelId) issue("member_level");
    if (part.partition?.zone !== expected.zone) issue("member_zone");
    const atMm = jsonPoint({ ...part.position, z: part.offsetMm });
    const delta = Math.abs(((part.rotationDeg - expected.pose.rotationDeg) % 360 + 360) % 360);
    if (dist3(atMm, expected.pose.atMm) > expected.pose.toleranceMm || Math.min(delta, 360 - delta) > expected.pose.toleranceDeg) issue("member_pose");
    if (issues.length === 0) validMembers.set(part.id, part);
    return {
      id: expected.id, role: expected.role,
      ...(type?.kind === "part_type" && level?.kind === "level" ? { observed: {
        typeId: part.typeId, levelId: part.levelId, zone: part.partition?.zone ?? null, atMm, rotationDeg: part.rotationDeg,
        elementVersion: part.version, typeVersion: type.version, levelVersion: level.version,
      } } : {}),
      issues,
    };
  });

  const interfaces = recipe.interfaces.map((spec): InterfaceEvidence => {
    const issues: Issue[] = [];
    const joints: NativeJoint[] = [];
    const issue = (code: IssueCode, subject: string) => issues.push({ code, subject });
    const domain = spec.kind === "route" ? connectorDomainOf(spec.domain) : spec.connectorDomain;
    const endpoint = (ref: Endpoint): { world: WorldConnector; joint: NativeJoint; link?: Endpoint } | undefined => {
      const part = validMembers.get(ref.elementId);
      if (!part) { issue("member_unverified", ref.elementId); return; }
      const type = elements[part.typeId];
      const level = elements[part.levelId];
      if (type?.kind !== "part_type" || level?.kind !== "level") return;
      const world = partConnector(part, type, ref.port);
      if (!world) { issue("connector_missing", keyOf(ref)); return; }
      if (world.connector.domain !== domain || world.connector.systemKind !== spec.service) {
        issue("connector_service", keyOf(ref));
      }
      const joint = {
        ref, atMm: jsonPoint({ ...world.position, z: world.position.z + level.elevationMm }),
        direction: jsonPoint(world.direction), elementVersion: part.version,
        ...(part.links?.[ref.port] ? { link: part.links[ref.port] } : {}),
      };
      return { world, joint, link: part.links?.[ref.port] };
    };

    const a = endpoint(spec.from);
    const b = endpoint(spec.to);
    if (a) joints.push(a.joint);

    if (spec.kind === "attachment") {
      if (b) joints.push(b.joint);
      if (a && b) facing(issues, a.joint, b.joint, spec);
      return { id: spec.id, status: issues.length ? "unresolved" : "references_aligned", joints, issues };
    }

    const system = elements[spec.systemId];
    const validSystem = system?.kind === "mep_system" && system.domain === spec.domain && system.systemKind === spec.service;
    if (!validSystem) issue("system_missing", spec.systemId);
    if (!spec.path?.length) issue("route_not_supplied", spec.id);
    let previous: { joint: NativeJoint; link?: Endpoint; size?: PortInfo["size"] } | undefined = a;
    function inspectPair(left: NonNullable<typeof previous>, right: NonNullable<typeof previous>): void {
      const subject = `${keyOf(left.joint.ref)} / ${keyOf(right.joint.ref)}`;
      if (!matches(left.link, right.joint.ref) || !matches(right.link, left.joint.ref)) issue("joint_link", subject);
      if (left.size && right.size && !sameSize(left.size, right.size)) issue("connector_size", subject);
      facing(issues, left.joint, right.joint, spec);
    }
    for (const [i, step] of (spec.path ?? []).entries()) {
      const element = elements[step.elementId];
      if ((element?.kind !== "run_segment" && element?.kind !== "run_fitting") || element.systemId !== spec.systemId || element.domain !== spec.domain) {
        issue("route_element", step.elementId); previous = undefined; continue;
      }
      const level = elements[element.levelId];
      const readPort = (name: string) => {
        const ref = { elementId: element.id, port: name };
        const info = portInfo(elements, ref);
        if (!info?.size || level?.kind !== "level") { issue("route_port", keyOf(ref)); return; }
        const joint = {
          ref, atMm: jsonPoint({ ...info.position, z: info.position.z + level.elevationMm }),
          direction: jsonPoint(info.direction), elementVersion: element.version,
          size: info.size, ...(info.link ? { link: info.link } : {}),
        };
        joints.push(joint);
        return { joint, link: info.link, size: info.size };
      };
      const entry = readPort(step.enter);
      const exit = readPort(step.exit);
      if (previous && entry) inspectPair(previous, entry);
      if (i === 0 && a && entry && !connectorAccepts(a.world.connector, entry.size)) issue("connector_size", keyOf(spec.from));
      previous = exit;
    }
    if (b) {
      joints.push(b.joint);
      if (spec.path?.length && previous) {
        inspectPair(previous, b);
        if (previous.size && !connectorAccepts(b.world.connector, previous.size)) issue("connector_size", keyOf(spec.to));
      }
    }
    return {
      id: spec.id, status: issues.length ? "unresolved" : "native_route_verified", joints, issues,
      ...(validSystem ? { systemVersion: system.version } : {}),
    };
  });

  const stable = {
    format: "mutinybim-native-subsystem-v1" as const, modelId: model.modelId, recipeId: recipe.id,
    status: (members.some((row) => row.issues.length) || interfaces.some((row) => row.issues.length) ? "unresolved" : "layouts_verified") as NativeSubsystemReceipt["status"],
    members, interfaces,
  };
  return { ...stable, digest: payloadDigest(canonicalBytes({ recipe, ...stable })) };
}
