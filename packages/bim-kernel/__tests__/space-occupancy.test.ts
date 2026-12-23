/**
 * @jest-environment node
 *
 * @mutinybim-bare-kernel: the density citation comes from an add-on's row
 * inside a set (`withTables`); the rest prove what a bare kernel says.
 *
 * A space's people: the count its use's table density gives beside the count
 * it is designed for, the reason a typed count stands, and what still needs
 * approval. The numbers calculations read never change with the new record.
 */
import { contribute, definePack, PackSet, withPackSet } from "../src/packs";
import { executeSpaceDesignCommand, type SpaceDesignCommand } from "../src/spaces/space-commands";
import { OCCUPANT_DENSITY_SOURCE_POINT, occupancyOf, type OccupantDensitySource } from "../src/spaces/occupancy";
import { occupantsBasisSchema, SPACES_OCCUPANTS_BASIS_FEATURE } from "../src/spaces/occupancy-basis";
import { spaceBasis } from "../src/spaces/space-density";
import { densityFingerprint } from "../src/spaces/space-use";
import { asElementId, canonicalJson, commandSchema, DEFAULT_SETTINGS, fieldProviderRegistry, fieldText, planCommit, tagFieldValue, withUpgradePolicy, type BimElement, type Changeset, type Command, type ModelState, type Space } from "../src";

const FT = 304.8;
const FT2 = FT * FT / 1e6;
const L1 = asElementId("L1");
const GYM = { libraryId: "lib:a", useId: "gym", name: "Gym floor", revision: 1, occupantsPerM2: 7 / (1000 * FT2) };
const OFFICE = { libraryId: "lib:a", useId: "office", name: "Office", revision: 1, occupantsPerM2: 5 / (1000 * FT2) };
const LOCKER = { libraryId: "lib:a", useId: "locker", name: "Locker room", revision: 1 };

function room(id: string, w: number, d: number, extra: Partial<Space> = {}): Space {
  return {
    id: asElementId(id), kind: "space", version: 1, authoredRev: {}, number: id, name: "Room", levelId: L1,
    bounds: { kind: "outline", outline: [{ x: 0, y: 0 }, { x: w * FT, y: 0 }, { x: w * FT, y: d * FT }, { x: 0, y: d * FT }] },
    origin: { kind: "drawn" }, ...extra,
  };
}

function model(...els: readonly BimElement[]): ModelState {
  const elements: Record<string, BimElement> = { [L1]: { id: L1, kind: "level", version: 1, authoredRev: {}, name: "Level 1", elevationMm: 0 } };
  for (const el of els) elements[el.id] = el;
  return { modelId: "occupancy", revision: 0 as ModelState["revision"], elements, connections: [], settings: DEFAULT_SETTINGS };
}

const TABLE: OccupantDensitySource = {
  id: "zz.tables",
  libraryId: "lib:a",
  row: (useId) => ({ gym: { name: "Gym floor", revision: 1, per1000Ft2: 7, cite: { text: "Example table, gym row", verified: false } }, office: { name: "Office", revision: 2, per1000Ft2: 6, cite: { text: "Example table, office row", verified: false } }, locker: { name: "Locker room", per1000Ft2: null, cite: null } })[useId] ?? null,
  minimum: { text: "Example code, minimum", verified: false },
  exception: { text: "Example code, exception", verified: false },
};
const tables = PackSet.create([definePack({ id: "zz", name: "Tables", version: "1.0.0", kernel: "^1.0.0" }, [contribute(OCCUPANT_DENSITY_SOURCE_POINT, [TABLE])])]);
const withTables = <T>(fn: () => T): T => withPackSet(tables, fn);

const newPeer = <T>(fn: () => T): T => withUpgradePolicy((f) => f === SPACES_OCCUPANTS_BASIS_FEATURE, fn);
function run(m: ModelState, command: SpaceDesignCommand) {
  const r = newPeer(() => executeSpaceDesignCommand(m, command));
  if (!r.ok) throw new Error(r.error.message);
  return r;
}
const why = (m: ModelState, command: SpaceDesignCommand): string => {
  const r = newPeer(() => executeSpaceDesignCommand(m, command));
  return r.ok ? "accepted" : r.error.message;
};
const spaceIn = (m: ModelState, id: string): Space => {
  const s = m.elements[asElementId(id)];
  if (s?.kind !== "space") throw new Error(`no space ${id}`);
  return s;
};
const read = (m: ModelState, id: string) => {
  const o = withTables(() => occupancyOf(m.elements, id));
  if (!o) throw new Error(`no space ${id}`);
  return o;
};

const OWNER = { source: "owner_count", justification: "The owner limits classes to 12 people" } as const;

describe("the table's count beside the design count", () => {
  // 100 ft × 50 ft = 5,000 ft²; 7 people per 1,000 ft² × 5 = 35 people.
  it("reads the table's count when nobody typed one, with its citation", () => {
    const o = read(model(room("g", 100, 50, { use: GYM })), "g");
    expect(o).toMatchObject({ tablePeople: 35, designPeople: 35, typed: false, relation: "table", needsApproval: false, approval: "not_required", approvalClause: null, statement: "35 people by the table." });
    expect(o.density).toMatchObject({ per1000Ft2: 7, cite: { text: "Example table, gym row", verified: false }, note: null });
  });

  it("below: needs approval under the exception, and says when no reason is recorded", () => {
    const o = read(model(room("g", 100, 50, { use: GYM, occupants: 12 })), "g");
    expect(o).toMatchObject({ tablePeople: 35, designPeople: 12, relation: "below", justification: null, approval: "required", needsApproval: true, approvalClause: { text: "Example code, exception" } });
    expect(o.statement).toBe("12 people entered, 23 fewer than the table's 35. No justification recorded. Needs approval (Example code, exception).");
  });

  it("below with a reason still needs approval, and marking it not required doesn't clear it", () => {
    for (const approval of [undefined, { status: "not_required" as const }, { status: "required" as const }]) {
      const o = read(model(room("g", 100, 50, { use: GYM, occupants: 12, occupantsBasis: { ...OWNER, ...(approval ? { approval } : {}) } })), "g");
      expect([o.approval, o.needsApproval]).toEqual(["required", true]);
    }
    const asked = read(model(room("g", 100, 50, { use: GYM, occupants: 12, occupantsBasis: { ...OWNER, approval: { status: "requested", by: "Code official" } } })), "g");
    expect([asked.approval, asked.needsApproval]).toEqual(["requested", true]);
    expect(asked.statement).toContain("Approval requested from Code official, not granted yet (Example code, exception).");
    const done = read(model(room("g", 100, 50, { use: GYM, occupants: 12, occupantsBasis: { ...OWNER, reference: "Letter 4", approval: { status: "approved", by: "Code official", date: "2026-12-01" } } })), "g");
    expect([done.approval, done.needsApproval]).toEqual(["approved", false]);
    expect(done.statement).toBe("12 people entered, 23 fewer than the table's 35. Owner's count: The owner limits classes to 12 people. Reference: Letter 4. Approval recorded by Code official 2026-12-01 (Example code, exception).");
  });

  it("above and equal are notes that ask for nothing", () => {
    expect(read(model(room("g", 100, 50, { use: GYM, occupants: 60 })), "g")).toMatchObject({ relation: "above", needsApproval: false, approval: "not_required", approvalClause: null, statement: "60 people entered, 25 more than the table's 35. No justification recorded." });
    expect(read(model(room("g", 100, 50, { use: GYM, occupants: 35 })), "g")).toMatchObject({ relation: "equal", needsApproval: false });
  });

  it("a use with no density, no use, and an undrawn space are unknown, in words", () => {
    const m = model(room("k", 20, 20, { use: LOCKER, occupants: 8 }), room("n", 20, 20, { occupants: 8 }), room("u", 20, 20, { use: GYM, occupants: 8, bounds: { kind: "none" } }), room("e", 20, 20, { use: LOCKER }));
    expect(read(m, "k")).toMatchObject({ relation: "unknown", tablePeople: null, designPeople: 8, needsApproval: false, density: null, unknownReason: 'The table gives no occupant density for "Locker room", so there is no table count to compare with.' });
    expect(read(m, "n").unknownReason).toMatch(/No use is set/);
    expect(read(m, "u").unknownReason).toMatch(/isn't drawn yet/);
    expect(read(m, "e")).toMatchObject({ relation: "unknown", designPeople: null, statement: expect.stringMatching(/^No count\. The table gives no occupant density/) });
    expect(occupancyOf(m.elements, "L1")).toBeNull();
  });

  it("a zero density is a table count of 0, so any typed count is above it", () => {
    const zero = { ...GYM, occupantsPerM2: 0 };
    const m = model(room("z", 20, 20, { use: zero }), room("y", 20, 20, { use: zero, occupants: 2 }));
    expect(read(m, "z")).toMatchObject({ tablePeople: 0, relation: "table" });
    expect(read(m, "y")).toMatchObject({ tablePeople: 0, relation: "above", needsApproval: false });
  });

  it("doesn't round up past an exact multiple, and does round up past a fraction", () => {
    // 1,000 ft² × 7 = exactly 7; 1,001 ft² × 7 / 1,000 = 7.007 → 8.
    expect(read(model(room("a", 40, 25, { use: GYM })), "a").tablePeople).toBe(7);
    expect(read(model(room("b", 77, 13, { use: GYM })), "b").tablePeople).toBe(8);
    expect(read(model(room("a", 40, 25, { use: GYM, occupants: 7 })), "a").relation).toBe("equal");
  });

  it("keeps the density the space was given when the library changed, and says so", () => {
    const o = read(model(room("o", 40, 25, { use: OFFICE })), "o");
    expect(o.tablePeople).toBe(5);
    expect(o.density).toMatchObject({ per1000Ft2: 5, cite: null, note: expect.stringMatching(/now gives 6 per 1,000 ft².*keeps the 5/) });
  });

  it("compares against another library's pinned density, and says its citation isn't on file", () => {
    const o = read(model(room("x", 100, 50, { use: { ...GYM, libraryId: "lib:other" }, occupants: 12 })), "x");
    expect(o).toMatchObject({ tablePeople: 35, relation: "below", needsApproval: true, approvalClause: { text: "Example code, exception" } });
    expect(o.density).toMatchObject({ cite: null, note: expect.stringMatching(/library "lib:other", which isn't on file here/) });
    const bare = occupancyOf(model(room("x", 100, 50, { use: GYM, occupants: 12 })).elements, "x");
    expect(bare).toMatchObject({ needsApproval: true, approvalClause: null });
  });

  it("a use or area change moves the table's count and keeps the typed one with its reason", () => {
    const m = model(room("g", 100, 50, { use: GYM, occupants: 12, occupantsBasis: OWNER }));
    const office = run(m, { type: "edit_space", spaceId: "g", use: OFFICE }).model;
    expect(read(office, "g")).toMatchObject({ tablePeople: 25, designPeople: 12, relation: "below", justification: OWNER.justification });
    const small = run(m, { type: "edit_space", spaceId: "g", outline: [{ x: 0, y: 0 }, { x: 50 * FT, y: 0 }, { x: 50 * FT, y: 20 * FT }, { x: 0, y: 20 * FT }] }).model;
    expect(read(small, "g")).toMatchObject({ tablePeople: 7, designPeople: 12, relation: "above", needsApproval: false });
  });
});

describe("recording the reason", () => {
  const m = model(room("g", 100, 50, { use: GYM }));

  it("a count alone is still accepted, and reads as unjustified", () => {
    const bare = withUpgradePolicy(() => false, () => executeSpaceDesignCommand(m, { type: "edit_space", spaceId: "g", occupants: 12 }));
    if (!bare.ok) throw new Error(bare.error.message);
    expect(spaceIn(bare.model, "g")).not.toHaveProperty("occupantsBasis");
    expect(read(bare.model, "g").statement).toMatch(/No justification recorded/);
  });

  it("is sent only to a model server that stores it", () => {
    for (const command of [
      { type: "edit_space", spaceId: "g", occupants: 12, occupantsBasis: OWNER },
      { type: "create_space", spaces: [{ spaceId: "n", number: "9", name: "New", occupants: 12, occupantsBasis: OWNER }] },
    ] as SpaceDesignCommand[]) {
      const old = withUpgradePolicy((f) => f !== SPACES_OCCUPANTS_BASIS_FEATURE, () => executeSpaceDesignCommand(m, command));
      expect(!old.ok && old.error.message).toMatch(/can't store yet why/);
      expect(run(m, command).ok).toBe(true);
    }
  });

  it("needs a count, and goes when the count does or changes", () => {
    expect(why(m, { type: "edit_space", spaceId: "g", occupantsBasis: OWNER })).toMatch(/goes with a number of people/);
    expect(why(m, { type: "edit_space", spaceId: "g", occupants: null, occupantsBasis: OWNER })).toMatch(/goes with a number of people/);
    expect(why(m, { type: "create_space", spaces: [{ spaceId: "n", number: "9", name: "New", occupantsBasis: OWNER }] })).toMatch(/goes with a number of people/);
    const set = run(m, { type: "edit_space", spaceId: "g", occupants: 12, occupantsBasis: { ...OWNER, approval: { status: "approved", by: "Code official" } } }).model;
    expect(spaceIn(set, "g").occupantsBasis?.approval?.status).toBe("approved");
    // The same count again, or an edit to something else, keeps the reason.
    expect(spaceIn(run(set, { type: "edit_space", spaceId: "g", occupants: 12, name: "Main gym" }).model, "g").occupantsBasis?.justification).toBe(OWNER.justification);
    // Another count was never approved.
    const other = run(set, { type: "edit_space", spaceId: "g", occupants: 9 });
    expect(spaceIn(other.model, "g").occupantsBasis).toBeUndefined();
    expect(read(other.model, "g").needsApproval).toBe(true);
    expect(other.summary?.join()).toMatch(/reason for the last count cleared/);
    const cleared = spaceIn(run(set, { type: "edit_space", spaceId: "g", occupants: null }).model, "g");
    expect(cleared).not.toHaveProperty("occupants");
    expect(cleared).not.toHaveProperty("occupantsBasis");
    expect(spaceIn(run(set, { type: "edit_space", spaceId: "g", occupantsBasis: null }).model, "g")).toMatchObject({ occupants: 12 });
  });

  it("refuses a blank reason, an approval nobody gave and a date that isn't one", () => {
    const bad = (v: unknown) => occupantsBasisSchema.safeParse(v).success;
    expect(bad({ ...OWNER, justification: "  " })).toBe(false);
    expect(bad({ ...OWNER, source: "guess" })).toBe(false);
    expect(bad({ ...OWNER, approval: { status: "approved" } })).toBe(false);
    expect(bad({ ...OWNER, approval: { status: "approved", by: "Code official", date: "2026-02-30" } })).toBe(false);
    expect(bad({ ...OWNER, approval: { status: "approved", by: "Code official", date: "2026-02-28" } })).toBe(true);
  });

  it("commits, undoes and redoes as one step through the path every client uses", () => {
    let head = m;
    const log: Changeset[] = [];
    const submit = (command: Command): Changeset => {
      expect(commandSchema.safeParse(command).success).toBe(true);
      const d = newPeer(() => planCommit(head, [], { idempotencyKey: `k-${log.length}`, baseRevision: head.revision, actor: { id: "a", name: "A", kind: "human" }, command }, () => "2026-12-23T00:00:00.000Z", log));
      if (!d.ok) throw new Error(d.error.message);
      head = d.model;
      log.push(d.changeset);
      return d.changeset;
    };
    const design = () => { const { occupants, occupantsBasis } = spaceIn(head, "g"); return canonicalJson({ occupants, occupantsBasis }); };
    const before = design();
    const set = submit({ type: "edit_space", spaceId: "g", occupants: 12, occupantsBasis: OWNER });
    const after = design();
    expect(after).toContain(OWNER.justification);
    const undo = submit({ type: "undo", revision: set.revision });
    expect(design()).toBe(before);
    submit({ type: "undo", revision: undo.revision });
    expect(design()).toBe(after);
  });
});

describe("records without a reason", () => {
  it("read as before: same people, same load fingerprint, and a stored value this version can't read is ignored", () => {
    const old = room("g", 100, 50, { use: GYM, occupants: 12 });
    const withReason = { ...old, occupantsBasis: OWNER };
    expect(spaceBasis(model(withReason).elements, withReason)).toEqual(spaceBasis(model(old).elements, old));
    expect(densityFingerprint(withReason, 464)).toBe(densityFingerprint(old, 464));
    expect(JSON.parse(JSON.stringify(old))).toEqual(old);
    const later = { ...old, occupantsBasis: { source: "a later source", justification: "x" } } as unknown as Space;
    expect(read(model(later), "g")).toMatchObject({ relation: "below", basis: null, needsApproval: true });
  });
});

describe("schedule and tag fields", () => {
  it("a schedule column reads the same values, and totals the people", () => {
    const m = model(room("g", 100, 50, { use: GYM, occupants: 12, occupantsBasis: OWNER }));
    const el = spaceIn(m, "g");
    const value = (path: string) => withTables(() => fieldProviderRegistry().field("gen.space", path)?.read?.(el, { elements: m.elements }));
    expect([value("occupancy.table_people"), value("occupancy.design_people"), value("occupancy.basis"), value("occupancy.approval")]).toEqual([35, 12, "Owner's count", "Required, not requested"]);
    expect(fieldProviderRegistry().field("gen.space", "occupancy.table_people")?.aggregation).toBe("sum");
    expect(tagFieldValue(m, el, "occupancy.comparison")).toBe("Below the table by 23");
  });

  it("print the category, density, both counts, the reason and the approval", () => {
    const m = model(room("g", 100, 50, { use: GYM, occupants: 12, occupantsBasis: { ...OWNER, reference: "Letter 4", approval: { status: "requested" } } }), room("t", 40, 25, { use: GYM }));
    const text = (id: string, path: string) => withTables(() => fieldText(m.elements, asElementId(id), path));
    expect(["category", "density", "density_source", "table_people", "design_people", "comparison", "basis", "justification", "approval"].map((f) => text("g", `occupancy.${f}`))).toEqual([
      "Gym floor", "7 per 1,000 ft²", "Example table, gym row", "35", "12", "Below the table by 23", "Owner's count", "The owner limits classes to 12 people (Letter 4)", "Requested, not granted",
    ]);
    expect([text("t", "occupancy.table_people"), text("t", "occupancy.basis"), text("t", "occupancy.justification"), text("t", "occupancy.approval")]).toEqual(["7", "Table density", "", "Not required"]);
  });
});
