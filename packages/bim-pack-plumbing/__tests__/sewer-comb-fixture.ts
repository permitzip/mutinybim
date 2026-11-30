import { asElementId, type BimElement } from "@permitzip/bim-kernel";
import { FT, SewerSite } from "./p13-fixtures";

/**
 * A comb with N laterals, N elbows and N hosted taps on N+1 trunk pipes.
 * Copy routed record shapes so a large read-only fixture takes linear time to build.
 */
export function combDrain(count: number) {
  const s = new SewerSite();
  s.manhole({ invertFt: -15, rimFt: -2 });
  s.drawDrain();
  const seed = s.segments[0]!;
  s.ok({
    type: "route_run",
    idPrefix: "side",
    levelId: "lvl-b",
    domain: "pipe",
    size: { shape: "pipe", nominalMm: 50.8, material: "pvc" },
    system: { id: "san-1", name: "Sanitary", kind: "sanitary" },
    elevationMm: 300,
    points: [
      { x: 10 * FT, y: 10 * FT },
      { x: 10 * FT, y: 0 },
    ],
    to: { kind: "run_branch", segmentId: seed },
  });
  s.linkToPart("mh-1");
  const pipe = s.head.elements[seed];
  if (pipe?.kind !== "run_segment") throw new Error("missing trunk");
  const elbow = s.head.elements[pipe.links.end!.elementId];
  const tap = s.head.elements[pipe.branches[0]!];
  const outfall = s.head.elements["mh-1"];
  if (elbow?.kind !== "run_fitting" || tap?.kind !== "run_fitting" || !tap.host || outfall?.kind !== "part") {
    throw new Error("missing fittings");
  }
  const elements: Record<string, BimElement> = { ...s.head.elements };
  for (const element of Object.values(elements)) {
    if (element.kind === "run_segment" || element.kind === "run_fitting") delete elements[element.id];
  }
  const ref = (name: string, port: string) => ({ elementId: asElementId(name), port });
  const heads = [asElementId("trunk-0")];
  for (let i = 0; i <= count; i++) {
    const id = asElementId(`trunk-${i}`);
    const start = i === 0 ? undefined : ref(`bend-${i - 1}`, elbow.ports[1]!.id);
    const end = i === count ? ref("mh-1", "inlet") : ref(`bend-${i}`, elbow.ports[0]!.id);
    const tapId = asElementId(`tap-${i}`);
    elements[id] = { ...pipe, id, links: { start, end }, branches: i === count ? [] : [tapId] };
    if (i === count) break;
    const side = asElementId(`side-${i}`);
    heads.push(side);
    elements[side] = { ...pipe, id: side, links: { end: ref(tapId, tap.ports[0]!.id) }, branches: [] };
    elements[tapId] = {
      ...tap,
      id: tapId,
      host: { ...tap.host, segmentId: id },
      ports: [{ ...tap.ports[0]!, link: ref(side, "end") }],
    };
    const bend = asElementId(`bend-${i}`);
    elements[bend] = {
      ...elbow,
      id: bend,
      ports: [
        { ...elbow.ports[0]!, link: ref(id, "end") },
        { ...elbow.ports[1]!, link: ref(`trunk-${i + 1}`, "start") },
      ],
    };
  }
  elements[outfall.id] = { ...outfall, links: { inlet: ref(`trunk-${count}`, "end") } };
  return { model: { ...s.head, elements }, heads };
}
