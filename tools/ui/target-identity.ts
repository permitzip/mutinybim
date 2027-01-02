// SPDX-License-Identifier: Apache-2.0
//
// Part of permitzip/mutinybim#3505: aim at the right target.
//
// Two pure checks a driver runs before it sends input, kept apart from any
// driver so they can be tested on plain data:
//
// 1. **Re-finding a control.** At look time, a control gets a ref only if
//    exactly one element in a complete look matches its predicate: its role
//    plus every stable field it had (developer id, name, description). A
//    repeated control (a Delete button on every row) is identified inside its
//    nearest uniquely identified ancestor, such as its row. At action time the
//    driver counts the same predicate on the live tree: zero is `stale`, two
//    or more is `ambiguous`. A field that could not be read never counts as a
//    match, and a node that might match but could not be read fully makes the
//    count unproven (`identity_unproven`), so an unreadable twin can never
//    make a control look unique. Current values and bounds are never part of
//    identity, so a text box keeps its ref while its text changes.
// 2. **Pixels under the target.** Before the first input of a batch, the
//    driver takes a fresh frame and compares a small square around each pixel
//    target with the same square in the frame the model saw. Any difference,
//    or a frame of another size, refuses the whole batch with
//    `screen_changed_under_target`.
//
// Every refusal is `not_delivered`: nothing was sent, so the loop takes a new
// look and never guesses. The look and node shapes are main's `ScreenLook` and
// `ScreenNode` from `fail-closed-evidence.ts`, with the two extra stable
// fields read as the same three-state `Evidence`. Refs are indexes into the
// look's ref table; the `<view id>:<n>` string and its view id belong to the
// view ledger, not to this module. Waiting out a blinking caret is left for a
// later slice.

import { z } from "zod";
import type { ActionDelivery } from "./action-retry-safety";
import {
  evidenceSchema,
  isLookTrulyComplete,
  parseScreenLook,
  type Evidence,
  type ScreenLook,
  type ScreenNode,
} from "./fail-closed-evidence";

// ---------------------------------------------------------------------------
// 1. Shapes
// ---------------------------------------------------------------------------

export const TARGET_IDENTITY_REFUSAL_CODES = [
  "look_incomplete",
  "no_ref",
  "stale",
  "ambiguous",
  "identity_unproven",
  "bad_frame",
  "target_outside_frame",
  "screen_changed_under_target",
] as const;
export type TargetIdentityRefusalCode = (typeof TARGET_IDENTITY_REFUSAL_CODES)[number];

/** The stable fields that make up a control's identity, besides its role. */
export const STABLE_FIELDS = ["developerId", "name", "description"] as const;
export type StableField = (typeof STABLE_FIELDS)[number];

/**
 * A screen node with the two stable fields `ScreenNode` does not carry. A
 * field the driver did not read is left out, and counts as unknown.
 */
export interface IdentityNode extends ScreenNode {
  readonly developerId?: Evidence<string>;
  readonly description?: Evidence<string>;
}

export interface IdentityLook extends ScreenLook {
  readonly nodes: readonly IdentityNode[];
}

/**
 * Role plus every stable field the control had at look time, and the
 * predicate of the nearest uniquely identified ancestor when the control
 * alone was not unique.
 */
export interface TargetPredicate {
  readonly role: string;
  readonly developerId?: string;
  readonly name?: string;
  readonly description?: string;
  readonly within?: TargetPredicate;
}

export interface TargetRefusal {
  readonly decision: "refuse";
  readonly code: TargetIdentityRefusalCode;
  readonly detail: string;
  readonly delivery: Extract<ActionDelivery, "not_delivered">;
}

export interface RefTable {
  readonly lookId: string;
  /** Ref index to predicate. Index `n` is the ref `<view id>:<n>`. */
  readonly refs: ReadonlyMap<number, TargetPredicate>;
  /** Ref index to the node id it named in the look. */
  readonly nodeIds: ReadonlyMap<number, string>;
  /** Actionable nodes that got no ref, with the reason. */
  readonly withoutRef: readonly { readonly nodeId: string; readonly code: TargetIdentityRefusalCode }[];
}

export type RefTableResult = { readonly decision: "allow"; readonly table: RefTable } | TargetRefusal;

export type ResolveResult = { readonly decision: "allow"; readonly nodeId: string } | TargetRefusal;

const identityFieldsSchema = z.looseObject({
  developerId: evidenceSchema(z.string()).optional(),
  description: evidenceSchema(z.string()).optional(),
});

/** Deepest ancestor chain followed when scoping a repeated control. */
export const MAX_SCOPE_DEPTH = 8;

function refuse(code: TargetIdentityRefusalCode, detail: string): TargetRefusal {
  return { decision: "refuse", code, detail, delivery: "not_delivered" };
}

/**
 * Checks a look read from a driver: main's look schema, then the two extra
 * stable fields on each node. Outside data is checked here, once.
 */
export function parseIdentityLook(input: unknown): { ok: true; look: IdentityLook } | { ok: false; message: string } {
  const parsed = parseScreenLook(input);
  if (!parsed.success) {
    return { ok: false, message: `The look is not a valid screen look: ${parsed.error.issues[0]?.message ?? "invalid"}` };
  }
  const nodes = (input as { nodes: unknown[] }).nodes;
  for (let i = 0; i < nodes.length; i += 1) {
    const fields = identityFieldsSchema.safeParse(nodes[i]);
    if (!fields.success) {
      return { ok: false, message: `Node ${i} has an invalid developerId or description.` };
    }
  }
  return { ok: true, look: parsed.data as IdentityLook };
}

// ---------------------------------------------------------------------------
// 2. Matching
// ---------------------------------------------------------------------------

type Match = "yes" | "no" | "maybe";

function knownString(evidence: Evidence<string> | undefined): string | undefined {
  return evidence?.state === "known" ? evidence.value : undefined;
}

function fieldEvidence(node: IdentityNode, field: StableField): Evidence<string> | undefined {
  return field === "name" ? node.name : node[field];
}

/** Whether one node matches a predicate's own fields, ignoring its scope. */
function matchOwnFields(node: IdentityNode, predicate: TargetPredicate): Match {
  let result: Match = "yes";
  const role = node.role;
  if (role.state === "known") {
    if (role.value !== predicate.role) return "no";
  } else {
    result = "maybe";
  }
  for (const field of STABLE_FIELDS) {
    const wanted = predicate[field];
    if (wanted === undefined) continue;
    const evidence = fieldEvidence(node, field);
    if (evidence?.state === "known") {
      if (evidence.value !== wanted) return "no";
    } else {
      // Unread or absent: never a match, but it might be one.
      result = "maybe";
    }
  }
  return result;
}

interface Index {
  readonly byId: ReadonlyMap<string, IdentityNode>;
}

function indexLook(look: IdentityLook): Index {
  const byId = new Map<string, IdentityNode>();
  for (const node of look.nodes) byId.set(node.id, node);
  return { byId };
}

/** Whether `node` lies under `ancestorId`. An unreadable parent link is "maybe". */
function isUnder(index: Index, node: IdentityNode, ancestorId: string): Match {
  let current: IdentityNode | undefined = node;
  for (let depth = 0; depth < index.byId.size + 1; depth += 1) {
    const parent: Evidence<string | null> | undefined = current?.parentId;
    if (parent === undefined || parent.state !== "known") return "maybe";
    if (parent.value === null) return "no";
    if (parent.value === ancestorId) return "yes";
    current = index.byId.get(parent.value);
    if (current === undefined) return "maybe";
  }
  return "maybe";
}

interface Count {
  readonly yes: readonly string[];
  readonly maybe: number;
}

function countMatches(index: Index, nodes: readonly IdentityNode[], predicate: TargetPredicate): Count | TargetRefusal {
  let scopeId: string | undefined;
  if (predicate.within !== undefined) {
    const scope = resolveIn(index, nodes, predicate.within);
    if (scope.decision === "refuse") return scope;
    scopeId = scope.nodeId;
  }
  const yes: string[] = [];
  let maybe = 0;
  for (const node of nodes) {
    let match = matchOwnFields(node, predicate);
    if (match === "no") continue;
    if (scopeId !== undefined) {
      const under = isUnder(index, node, scopeId);
      if (under === "no") continue;
      if (under === "maybe") match = "maybe";
    }
    if (match === "yes") yes.push(node.id);
    else maybe += 1;
  }
  return { yes, maybe };
}

function resolveIn(index: Index, nodes: readonly IdentityNode[], predicate: TargetPredicate): ResolveResult {
  const count = countMatches(index, nodes, predicate);
  if ("decision" in count) return count;
  if (count.yes.length === 0) {
    if (count.maybe > 0) {
      return refuse(
        "identity_unproven",
        `No control provably matches the ${predicate.role} the look saw, and ${count.maybe} could not be read fully.`,
      );
    }
    return refuse("stale", `No control matches the ${predicate.role} the look saw.`);
  }
  if (count.yes.length > 1) {
    return refuse("ambiguous", `${count.yes.length} controls match the ${predicate.role} the look saw.`);
  }
  if (count.maybe > 0) {
    return refuse(
      "identity_unproven",
      `One control matches, but ${count.maybe} more could not be read fully and might match too.`,
    );
  }
  const [nodeId] = count.yes;
  return { decision: "allow", nodeId: nodeId as string };
}

/** The predicate of a node's own role and stable fields, or undefined if its role is unknown. */
function ownPredicate(node: IdentityNode): TargetPredicate | undefined {
  if (node.role.state !== "known") return undefined;
  const developerId = knownString(node.developerId);
  const name = knownString(node.name);
  const description = knownString(node.description);
  return {
    role: node.role.value,
    ...(developerId !== undefined ? { developerId } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(description !== undefined ? { description } : {}),
  };
}

function isUnique(index: Index, nodes: readonly IdentityNode[], predicate: TargetPredicate, nodeId: string): boolean {
  const resolved = resolveIn(index, nodes, predicate);
  return resolved.decision === "allow" && resolved.nodeId === nodeId;
}

/**
 * The predicate that picks out exactly this node in the look, scoped to its
 * nearest uniquely identified ancestor when it is not unique alone, or a
 * refusal saying why it gets no ref.
 */
function predicateFor(
  index: Index,
  nodes: readonly IdentityNode[],
  node: IdentityNode,
  memo: Map<string, TargetPredicate | TargetRefusal>,
): TargetPredicate | TargetRefusal {
  const cached = memo.get(node.id);
  if (cached !== undefined) return cached;
  const result = computePredicate(index, nodes, node, memo);
  memo.set(node.id, result);
  return result;
}

function computePredicate(
  index: Index,
  nodes: readonly IdentityNode[],
  node: IdentityNode,
  memo: Map<string, TargetPredicate | TargetRefusal>,
): TargetPredicate | TargetRefusal {
  const own = ownPredicate(node);
  if (own === undefined) return refuse("no_ref", `Node ${node.id} has no readable role.`);
  if (isUnique(index, nodes, own, node.id)) return own;

  let ancestor: IdentityNode | undefined = node;
  for (let depth = 0; depth < MAX_SCOPE_DEPTH; depth += 1) {
    const parent: Evidence<string | null> | undefined = ancestor?.parentId;
    if (parent === undefined || parent.state !== "known" || parent.value === null) break;
    ancestor = index.byId.get(parent.value);
    if (ancestor === undefined) break;
    const scope = predicateFor(index, nodes, ancestor, memo);
    if ("decision" in scope) continue;
    const scoped: TargetPredicate = { ...own, within: scope };
    if (isUnique(index, nodes, scoped, node.id)) return scoped;
  }
  return refuse("no_ref", `Node ${node.id} is not unique, even inside its ancestors.`);
}

// ---------------------------------------------------------------------------
// 3. Look time and action time
// ---------------------------------------------------------------------------

/**
 * Gives a ref to every actionable node that exactly one element matches. A
 * partial look gives no refs at all, since an unseen part could hold a twin.
 * Refs are numbered from 1 in tree order.
 */
export function buildRefTable(look: IdentityLook): RefTableResult {
  if (!isLookTrulyComplete(look)) {
    return refuse("look_incomplete", "The look did not read the whole window or page, so it gives no refs.");
  }
  const index = indexLook(look);
  const refs = new Map<number, TargetPredicate>();
  const nodeIds = new Map<number, string>();
  const withoutRef: { nodeId: string; code: TargetIdentityRefusalCode }[] = [];
  const memo = new Map<string, TargetPredicate | TargetRefusal>();
  let next = 1;
  for (const node of look.nodes) {
    if (node.actionable.state !== "known" || !node.actionable.value) continue;
    const predicate = predicateFor(index, look.nodes, node, memo);
    if ("decision" in predicate) {
      withoutRef.push({ nodeId: node.id, code: predicate.code });
      continue;
    }
    refs.set(next, predicate);
    nodeIds.set(next, node.id);
    next += 1;
  }
  return { decision: "allow", table: { lookId: look.lookId, refs, nodeIds, withoutRef } };
}

/**
 * Counts a ref's predicate on the live tree just before input. Exactly one
 * provable match is the target; anything else refuses with nothing sent.
 */
export function resolveRef(table: RefTable, refIndex: number, live: IdentityLook): ResolveResult {
  const predicate = table.refs.get(refIndex);
  if (predicate === undefined) {
    return refuse("no_ref", `Look ${table.lookId} gave no ref ${refIndex}.`);
  }
  if (!isLookTrulyComplete(live)) {
    return refuse("look_incomplete", "The live read did not cover the whole window or page, so uniqueness is unproven.");
  }
  return resolveIn(indexLook(live), live.nodes, predicate);
}

// ---------------------------------------------------------------------------
// 4. Pixels under the target
// ---------------------------------------------------------------------------

/** One captured frame as RGBA bytes, row by row. */
export interface ScreenFrame {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface PixelPoint {
  readonly x: number;
  readonly y: number;
}

/** Side of the square compared around each pixel target, in pixels. */
export const DEFAULT_TARGET_SQUARE = 65;
export const MAX_TARGET_SQUARE = 257;
export const MAX_TARGET_POINTS = 64;

export type PixelCheckResult =
  | { readonly decision: "allow" }
  | (TargetRefusal & { readonly point?: PixelPoint; readonly at?: PixelPoint });

const pixelPointSchema: z.ZodType<PixelPoint> = z
  .object({ x: z.number().int().nonnegative(), y: z.number().int().nonnegative() })
  .strict();

function frameProblem(frame: ScreenFrame, label: string): string | undefined {
  if (!Number.isInteger(frame.width) || !Number.isInteger(frame.height) || frame.width <= 0 || frame.height <= 0) {
    return `The ${label} frame has no valid size.`;
  }
  if (!(frame.rgba instanceof Uint8Array) || frame.rgba.length !== frame.width * frame.height * 4) {
    return `The ${label} frame's bytes do not match its size.`;
  }
  return undefined;
}

/**
 * Compares the square around each point in the frame the model saw with the
 * same square in a fresh frame. The first difference refuses the whole batch
 * and names the point and the first pixel that changed. A square is clipped
 * at the frame's edges; a point outside the frame is refused.
 */
export function checkPixelsUnderTargets(
  seen: ScreenFrame,
  fresh: ScreenFrame,
  points: readonly PixelPoint[],
  square: number = DEFAULT_TARGET_SQUARE,
): PixelCheckResult {
  const seenProblem = frameProblem(seen, "seen");
  if (seenProblem !== undefined) return refuse("bad_frame", seenProblem);
  const freshProblem = frameProblem(fresh, "fresh");
  if (freshProblem !== undefined) return refuse("bad_frame", freshProblem);
  if (!Number.isInteger(square) || square < 1 || square % 2 === 0 || square > MAX_TARGET_SQUARE) {
    return refuse("bad_frame", `The square must be an odd number of pixels from 1 to ${MAX_TARGET_SQUARE}.`);
  }
  if (points.length === 0 || points.length > MAX_TARGET_POINTS) {
    return refuse("bad_frame", `A batch names 1 to ${MAX_TARGET_POINTS} pixel targets.`);
  }
  if (seen.width !== fresh.width || seen.height !== fresh.height) {
    return refuse(
      "screen_changed_under_target",
      `The frame changed size from ${seen.width}x${seen.height} to ${fresh.width}x${fresh.height}.`,
    );
  }
  const half = (square - 1) / 2;
  for (const raw of points) {
    const parsed = pixelPointSchema.safeParse(raw);
    if (!parsed.success) return refuse("bad_frame", "A pixel target is not a whole, non-negative point.");
    const point = parsed.data;
    if (point.x >= seen.width || point.y >= seen.height) {
      return { ...refuse("target_outside_frame", `Point ${point.x},${point.y} is outside the frame.`), point };
    }
    const x0 = Math.max(0, point.x - half);
    const x1 = Math.min(seen.width - 1, point.x + half);
    const y0 = Math.max(0, point.y - half);
    const y1 = Math.min(seen.height - 1, point.y + half);
    for (let y = y0; y <= y1; y += 1) {
      const rowStart = (y * seen.width + x0) * 4;
      const rowEnd = (y * seen.width + x1) * 4 + 4;
      for (let i = rowStart; i < rowEnd; i += 1) {
        if (seen.rgba[i] !== fresh.rgba[i]) {
          const at = { x: x0 + Math.floor((i - rowStart) / 4), y };
          return {
            ...refuse(
              "screen_changed_under_target",
              `The screen changed at ${at.x},${at.y}, under the target at ${point.x},${point.y}.`,
            ),
            point,
            at,
          };
        }
      }
    }
  }
  return { decision: "allow" };
}
