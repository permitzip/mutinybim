/**
 * @jest-environment node
 *
 * i9-import-groups: a group of the file finds its class by the class's IFC
 * home, as a product does, and comes in through that class's rule when the
 * rule converts groups (`convertGroup`). The kernel names no kind of group:
 * here an add-on's rule brings zones in, with nothing in the kernel edited.
 * A group no rule converts, or one its rule refuses, is named in the report,
 * with the rule's reason when it gave one. A record that names others (a
 * served-from link) is written on them too, or not planned at all.
 *
 * Fails before the group hook: `ImportRuleDef` had no `convertGroup`, and a
 * group became a record only as a side effect of a product's rule.
 */
import {
  DEFAULT_SETTINGS,
  KERNEL_IMPORT_RULES,
  asElementId,
  asRevision,
  closeLinks,
  planIfcImport,
  reverseClassMap,
  activeClassRegistry,
  type BimElement,
  type ImportGroup,
  type ImportGroupContext,
  type ImportRuleDef,
  type ImportSource,
  type ModelState,
  type PartInstance,
  type ServiceLink,
  type Zone,
} from "@permitzip/bim-kernel";

const model: ModelState = { modelId: "i9-groups", revision: asRevision(1), elements: {}, connections: [], settings: DEFAULT_SETTINGS };

const group = (sourceId: string, entity: string, name: string, more: Partial<ImportGroup> = {}): ImportGroup => ({ sourceId, entity, name, predefinedType: null, objectType: null, ...more });

function source(groups: readonly ImportGroup[]): ImportSource {
  return { id: "ver-1", label: "Groups", disciplines: ["mechanical"], storeys: [], groups, products: [], unreadable: [] };
}

const plan = (groups: readonly ImportGroup[], rules: readonly ImportRuleDef[]) => planIfcImport(source(groups), { model, referenceId: "ref", sourceKey: "a", rules });

/** An add-on's rule for the zone kind: a zone from the group's name and one of its own properties. */
const zoneRule = (convertGroup: ImportRuleDef["convertGroup"]): ImportRuleDef => ({
  id: "zz.zone",
  label: "Zones",
  forKinds: ["zone"],
  convert: () => ({ ok: false, reason: "zones are groups" }),
  ...(convertGroup ? { convertGroup } : {}),
});

const asZone = (g: ImportGroup, ctx: ImportGroupContext): Zone => ({
  id: ctx.idFor(g.sourceId),
  kind: "zone",
  version: 0,
  authoredRev: {},
  name: g.name ?? "Zone",
  purpose: g.properties?.["Zz_Zone"]?.["Purpose"] === "ventilation" ? "ventilation" : "thermal",
  spaceIds: [],
  provenance: ctx.provenance(g),
});

describe("i9-import-groups", () => {
  const zones = [group("0000000000000000000ZA1", "IfcZone", "Zone A", { properties: { Zz_Zone: { Purpose: "ventilation" } }, memberIds: ["0000000000000000000SP1"] }), group("0000000000000000000ZB1", "IfcZone", "Zone B")];

  it("a group comes in through its class's rule: the record, its GlobalId, the report's class line, and no note", () => {
    const seen: string[] = [];
    const { records, converted, report } = plan(zones, [
      ...KERNEL_IMPORT_RULES,
      zoneRule((g, ctx) => {
        seen.push(`${ctx.cls.id}:${g.sourceId}:${(g.memberIds ?? []).join(",")}`);
        return { ok: true, records: [asZone(g, ctx)] };
      }),
    ]);
    expect(seen).toEqual(["gen.zone:0000000000000000000ZA1:0000000000000000000SP1", "gen.zone:0000000000000000000ZB1:"]);
    expect(records).toMatchObject([
      { id: "imp.a.0000000000000000000ZA1", kind: "zone", name: "Zone A", purpose: "ventilation", provenance: { ifcGlobalId: "0000000000000000000ZA1", source: "ver-1" } },
      { id: "imp.a.0000000000000000000ZB1", kind: "zone", name: "Zone B", purpose: "thermal" },
    ]);
    expect(converted.get("0000000000000000000ZA1")).toBe("imp.a.0000000000000000000ZA1");
    expect(report.classes).toEqual([{ classId: "gen.zone", label: "Zones", converted: 2, linked: [] }]);
    expect(report.notes).toEqual([]);
  });

  it("with no rule that converts groups of its class, the group is named in the report as before", () => {
    for (const rules of [KERNEL_IMPORT_RULES, [...KERNEL_IMPORT_RULES, zoneRule(undefined)]]) {
      const { records, report } = plan(zones, rules);
      expect(records).toEqual([]);
      expect(report.notes).toEqual(["2 zones weren't brought in (Zone A and Zone B); anything in them that converted came in on its own, so set them up again by hand"]);
    }
  });

  it("a group its rule refuses, or one the rule fails on, is named with the reason, one note per reason", () => {
    const quiet = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const { records, report } = plan(
      [...zones, group("0000000000000000000ZC1", "IfcZone", "Zone C")],
      [
        zoneRule((g, ctx) => {
          if (g.name === "Zone B") return { ok: false, reason: "none of its spaces came in" };
          if (g.name === "Zone C") throw new Error("boom");
          return { ok: true, records: [asZone(g, ctx)] };
        }),
      ],
    );
    expect(records.map((r) => r.id)).toEqual(["imp.a.0000000000000000000ZA1"]);
    expect(quiet).toHaveBeenCalledTimes(1);
    quiet.mockRestore();
    expect(report.notes).toEqual([
      "1 zone wasn't brought in (Zone B): none of its spaces came in; anything in it that converted came in on its own, so set it up again by hand",
      "1 zone wasn't brought in (Zone C): the zones rule failed on it; anything in it that converted came in on its own, so set it up again by hand",
    ]);
  });

  it("the reverse map chooses a group's class only when its rule converts groups", () => {
    const registry = activeClassRegistry();
    const g = { entity: "IfcZone", predefinedType: null, objectType: null };
    expect(reverseClassMap(registry, KERNEL_IMPORT_RULES).chooseGroup(g)).toMatchObject({ ok: false, cls: { id: "gen.zone" } });
    expect(reverseClassMap(registry, [zoneRule(undefined)]).chooseGroup(g)).toMatchObject({ ok: false, cls: { id: "gen.zone" } });
    expect(reverseClassMap(registry, [zoneRule(() => ({ ok: true, records: [] }))]).chooseGroup(g)).toMatchObject({ ok: true, choice: { cls: { id: "gen.zone" }, rule: { id: "zz.zone" } } });
    expect(reverseClassMap(registry, KERNEL_IMPORT_RULES).chooseGroup({ entity: "IfcDistributionCircuit", predefinedType: "ELECTRICAL", objectType: null })).toMatchObject({ ok: true, choice: { rule: { id: "kernel.service_link" } } });
    expect(reverseClassMap(registry, KERNEL_IMPORT_RULES).chooseGroup({ entity: "IfcNoSuchGroup", predefinedType: null, objectType: null })).toMatchObject({ ok: false, cls: null });
  });

  it("the kernel's link rule says plainly why a group with nothing usable in it isn't brought in", () => {
    const link = { adapter: null, role: null, sourceId: null, sourcePort: null, positions: [] };
    const { records, report } = plan(
      [group("0000000000000000000KA1", "IfcDistributionCircuit", "Empty", { memberIds: [] }), group("0000000000000000000KB1", "IfcDistributionCircuit", "Gone", { memberIds: ["0000000000000000000PX1"], link: { ...link, sourceId: "0000000000000000000PX1" } })],
      KERNEL_IMPORT_RULES,
    );
    expect(records).toEqual([]);
    expect(report.notes).toEqual([
      "1 circuit or feeder wasn't brought in (Empty): the file puts nothing in it; anything in it that converted came in on its own, so set it up again by hand",
      "1 circuit or feeder wasn't brought in (Gone): 0000000000000000000PX1, which feeds it, didn't come in as a part; anything in it that converted came in on its own, so set it up again by hand",
    ]);
  });

  describe("closeLinks writes a link on the records it names, all of them or none", () => {
    const part = (id: string, more: Partial<PartInstance> = {}): PartInstance => ({ id: asElementId(id), kind: "part", version: 0, authoredRev: {}, typeId: asElementId("t"), levelId: asElementId("L1"), position: { x: 0, y: 0 }, offsetMm: 0, rotationDeg: 0, mark: id, values: {}, ...more });
    const link = (id: string, sourceId: string, members: readonly string[]): ServiceLink => ({ id: asElementId(id), kind: "service_link", version: 0, authoredRev: {}, trade: "plumbing", role: "branch", source: { elementId: asElementId(sourceId), port: "out", positions: [] }, members: members.map((m) => ({ elementId: asElementId(m), connector: "in" })), description: id });
    const planOf = (...records: BimElement[]) => {
      const byId = new Map(records.map((r) => [r.id, r]));
      return { byId, input: { record: (id: string) => byId.get(asElementId(id)), replace: (r: BimElement) => void byId.set(r.id, r) } };
    };

    it("the source lists it and each member names it against its connector", () => {
      const { byId, input } = planOf(part("s"), part("a"), part("b"));
      expect(closeLinks(input, [link("k", "s", ["a", "b"])])).toBeNull();
      expect(byId.get(asElementId("s"))).toMatchObject({ feeds: ["k"] });
      expect(byId.get(asElementId("a"))).toMatchObject({ served: { in: "k" } });
      expect(byId.get(asElementId("b"))).toMatchObject({ served: { in: "k" } });
    });

    it("a member already on another link, or one that isn't a part of the plan: the reason, and nothing written", () => {
      const taken = planOf(part("s"), part("a"), part("b", { served: { in: asElementId("other") } }));
      expect(closeLinks(taken.input, [link("k", "s", ["a", "b"])])).toBe("b is already on another link the file has");
      expect([...taken.byId.values()]).toEqual([part("s"), part("a"), part("b", { served: { in: asElementId("other") } })]);
      const missing = planOf(part("s"), part("a"));
      expect(closeLinks(missing.input, [link("k", "s", ["a", "nowhere"])])).toBe("something on it isn't a part that came in");
      expect(closeLinks(missing.input, [link("k", "nowhere", ["a"])])).toBe("what feeds it isn't a part that came in");
      expect([...missing.byId.values()]).toEqual([part("s"), part("a")]);
    });

    it("records that name nothing are left alone", () => {
      const { byId, input } = planOf(part("s"));
      expect(closeLinks(input, [part("z")])).toBeNull();
      expect([...byId.values()]).toEqual([part("s")]);
    });
  });
});
