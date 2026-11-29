/**
 * @jest-environment node
 *
 * i9-import-links: a served-from link the import plans is one the link
 * commands would have made on the whole model. The rule checks a link
 * against the few records around it, so those must reach as far as the
 * command's own checks read: all the way up from what feeds the link, so a
 * link that closes a ring further up is refused as the command refuses it;
 * and the whole membership, however long, since a link is not held to what
 * one request may list.
 */
import { KERNEL_IMPORT_RULES, serviceLinkCommandSchema, type BimElement, type ElementId, type ImportGroup, type ImportGroupContext, type ImportRuleResult, type ServiceLink } from "@permitzip/bim-kernel";
import { Building } from "./fixtures/electrical-building";

const rule = KERNEL_IMPORT_RULES.find((r) => r.id === "kernel.service_link");

/** The file's id for a part of the model: the part's own id, as if each had come in from a product of that name. */
function convert(b: Building, group: ImportGroup): ImportRuleResult {
  const notes: string[] = [];
  const ctx: ImportGroupContext = {
    cls: { id: "mep.service_link", label: "Links", discipline: "general", source: "builtin" } as ImportGroupContext["cls"],
    fields: {},
    options: {},
    idFor: (sourceId) => `imp.t.${sourceId}` as ElementId,
    product: () => null,
    converted: (sourceId) => b.head.elements[sourceId] ?? null,
    record: (id): BimElement | undefined => b.head.elements[id],
    written: () => [],
    provenance: (g) => ({ ifcGlobalId: g.sourceId, source: "ver-1" }),
    note: (text) => void notes.push(text),
  };
  if (!rule?.convertGroup) throw new Error("no kernel.service_link rule that converts groups");
  return rule.convertGroup(group, ctx);
}

const group = (sourceId: string, source: string, members: readonly string[], positions: readonly number[] = []): ImportGroup => ({
  sourceId,
  entity: "IfcDistributionCircuit",
  name: sourceId,
  predefinedType: null,
  objectType: null,
  memberIds: [source, ...members],
  link: { adapter: null, role: null, sourceId: source, sourcePort: null, positions },
});

describe("i9-import-links", () => {
  it("a link that would close a ring several links up is refused, as the command refuses it on the whole model", () => {
    const b = new Building();
    for (const id of ["a", "b", "c", "d"]) b.place(id, "panel208", { panel_name: id.toUpperCase() });
    b.ok({ type: "create_service_link", linkId: "ab", sourceId: "a", members: [{ elementId: "b" }] });
    b.ok({ type: "create_service_link", linkId: "bc", sourceId: "b", members: [{ elementId: "c" }] });
    b.ok({ type: "create_service_link", linkId: "cd", sourceId: "c", members: [{ elementId: "d" }] });
    const onModel = b.refused({ type: "create_service_link", linkId: "da", sourceId: "d", members: [{ elementId: "a" }] });
    expect(onModel).toBe("A already feeds D; feeding it from there would make a loop");
    expect(convert(b, group("da", "d", ["a"]))).toEqual({ ok: false, reason: onModel });
    // One link up was already seen: it stays refused.
    expect(convert(b, group("ba", "b", ["a"]))).toEqual({ ok: false, reason: "A already feeds B; feeding it from there would make a loop" });
    // And a link that closes no ring still comes in.
    b.place("e", "panel208", { panel_name: "E" });
    expect(convert(b, group("de", "d", ["e"]))).toMatchObject({ ok: true, records: [{ kind: "service_link", role: "feeder", source: { elementId: "d" }, members: [{ elementId: "e", connector: "feeder" }] }] });
  });

  it("a link with more on it than one request may list comes in whole, the same link the commands make in two requests", () => {
    const b = new Building();
    b.place("p", "panel208", { panel_name: "P" });
    const loads = Array.from({ length: 201 }, (_, i) => b.place(`r${i}`, "receptacle", { voltage: 120, load_va: 10 }));
    const result = convert(b, group("big", "p", loads, [1]));
    if (!result.ok) throw new Error(`the link didn't come in: ${result.reason}`);
    const planned = result.records[0] as ServiceLink;
    expect(planned.members).toHaveLength(201);
    // What a person gets for the same link: 200 listed when it is made (the most one request takes), the last one added.
    expect(serviceLinkCommandSchema.safeParse({ type: "create_service_link", linkId: "big", sourceId: "p", positions: [1], members: loads.map((elementId) => ({ elementId })), description: "big" }).success).toBe(false);
    b.ok({ type: "create_service_link", linkId: "big", sourceId: "p", positions: [1], members: loads.slice(0, 200).map((elementId) => ({ elementId })), description: "big" });
    b.ok({ type: "add_link_members", linkId: "big", members: loads.slice(200).map((elementId) => ({ elementId })) });
    b.valid();
    const made = b.el("big") as ServiceLink;
    expect({ role: planned.role, trade: planned.trade, source: planned.source, members: planned.members, description: planned.description, electrical: planned.electrical }).toEqual({
      role: made.role,
      trade: made.trade,
      source: made.source,
      members: made.members,
      description: made.description,
      electrical: made.electrical,
    });
  });

  it("the member checks still apply to every member past the first request's worth", () => {
    const b = new Building();
    b.place("p", "panel208", { panel_name: "P" });
    const loads = Array.from({ length: 200 }, (_, i) => b.place(`r${i}`, "receptacle", { voltage: 120, load_va: 10 }));
    // The 201st is a two-pole load: it can't share a one-pole link, wherever in the list it sits.
    b.place("wh", "equip2", { voltage: 208, load_va: 4500 }, "WH-1");
    const result = convert(b, group("big", "p", [...loads, "wh"], [1]));
    expect(result).toEqual({ ok: false, reason: "WH-1 needs a 2-pole circuit; this circuit has 1 pole" });
  });
});
