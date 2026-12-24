/** @jest-environment node */
import { builtinPartType, withUpgradePolicy, type Command, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { lintEdit, activeLintRules, ruleNotChecked } from "../src";
import { config, engineFor, Model } from "./fixtures";

const rectangle = (x: number, y: number, width: number, depth: number) => [
  { x, y }, { x: x + width, y }, { x: x + width, y: y + depth }, { x, y: y + depth },
];
const SENSOR = builtinPartType("builtin:occupancy-sensor-ceiling@1")!.definition;
const { hosting: _says, ...SAYS_NOTHING } = SENSOR;
const options = { config: config() };

/**
 * One storey, 4 m to the deck. x 0 to 6 m: a room with a ceiling at 2.6 m. x 6 to 12 m: open to the deck, with a
 * cloud at 2.6 m from 9 m on. Past 12 m: nothing overhead.
 */
class Rooms extends Model {
  private readonly types = new Set<string>();
  constructor() {
    super();
    this.edit({ type: "create_ceiling", ceilings: [
      { ceilingId: "board", levelId: "lvl-1", heightMm: 2600, outline: rectangle(0, 0, 6000, 4000) },
      { ceilingId: "cloud", levelId: "lvl-1", heightMm: 2600, form: "cloud", outline: rectangle(9000, 0, 3000, 4000) },
    ] });
    this.edit({ type: "create_level", levelId: "lvl-deck", name: "Deck", elevationMm: 4200 });
    this.edit({ type: "create_element", elementId: "deck", kind: "slab", levelId: "lvl-deck", size: { thicknessMm: 200 }, placement: { kind: "area", outline: rectangle(0, 0, 12000, 4000) } });
  }
  edit(command: Command): string[] {
    return withUpgradePolicy(() => true, () => this.ok(command));
  }
  device(id: string, x: number, offsetMm: number, definition: PartTypeDefinition = SENSOR): string[] {
    const typeId = `test:${definition.category}-${definition.hosting ?? "blank"}`;
    const first = !this.types.has(typeId);
    this.types.add(typeId);
    return this.edit({ type: "place_part", partId: id, typeId, ...(first ? { partType: definition } : {}), levelId: "lvl-1", position: { x, y: 2000 }, offsetMm, mark: id });
  }
  found(): Record<string, string> {
    return Object.fromEntries(engineFor(this.head).check(options).filter((f) => f.rule === "no-host").map((f) => [f.elementIds[0], f.message]));
  }
}

it("finds a ceiling device with nothing at its height, and one above its room's ceiling", () => {
  const m = new Rooms();
  m.device("on-ceiling", 1000, 2560);
  m.device("mid-air", 2000, 1500);
  m.device("on-the-floor", 3000, 0);
  m.device("in-plenum", 4000, 3300);
  m.device("on-deck-over-ceiling", 5000, 3960);
  m.device("on-open-deck", 7000, 3960);
  m.device("on-deck-over-cloud", 10000, 3960);
  m.device("on-cloud", 11000, 2560);
  m.device("outside", 14000, 2560);
  expect(m.found()).toEqual({
    "mid-air": expect.stringMatching(/no ceiling, slab or roof within/),
    "on-the-floor": expect.stringMatching(/no ceiling, slab or roof within/),
    "in-plenum": expect.stringMatching(/above its ceiling/),
    "on-deck-over-ceiling": expect.stringMatching(/above its ceiling/),
    outside: expect.stringMatching(/no ceiling, slab or roof within/),
  });
});

it("says a mounting plane is only a height, and goes quiet once the ceiling is drawn at it", () => {
  const m = new Rooms();
  m.edit({ type: "create_mounting_plane", planeId: "plane", levelId: "lvl-1", name: "Cloud backing", heightMm: 2600, corner1: { x: 13000, y: 0 }, corner2: { x: 16000, y: 4000 } });
  m.device("os", 14000, 0);
  m.edit({ type: "place_part", partId: "hung", typeId: "test:electrical_device-ceiling", levelId: "lvl-1", position: { x: 14500, y: 2000 }, planeId: "plane", mark: "hung" });
  expect(m.found()["hung"]).toBe('hung hangs at mounting plane "Cloud backing", but no ceiling, slab or roof is drawn there. Draw what it hangs from');
  m.edit({ type: "create_ceiling", ceilings: [{ ceilingId: "backing", levelId: "lvl-1", heightMm: 2600, form: "cloud", outline: rectangle(13000, 0, 3000, 4000) }] });
  expect(Object.keys(m.found())).toEqual(["os"]);
});

it("leaves alone a device whose type says something else, and counts one whose type says nothing", () => {
  const m = new Rooms();
  m.device("wall-box", 2000, 1500, { ...SENSOR, hosting: "wall_face" });
  m.device("pendant", 2500, 1500, { ...SENSOR, category: "lighting_fixture", hosting: "free" });
  m.device("vav", 3000, 3300, { ...SAYS_NOTHING, category: "mechanical_equipment" });
  m.device("light", 4000, 3300, { ...SAYS_NOTHING, category: "lighting_fixture" });
  m.device("horn", 5000, 3300, SAYS_NOTHING);
  expect(m.found()).toEqual({});

  const rule = activeLintRules().find((r) => r.id === "no-host")!;
  const skipped = ruleNotChecked(rule, m.head);
  expect(skipped).toMatchObject({ rule: "no-host", count: 2, message: expect.stringMatching(/^not checked for a ceiling: 2 lights or electrical devices, .*hosting to "ceiling"/) });
  expect([...(skipped?.elementIds ?? [])].sort()).toEqual(["horn", "light"]);
  expect(ruleNotChecked(rule, m.head, (el) => el.id === "vav")).toBeNull();
  expect(engineFor(m.head).availability(config()).find((r) => r.rule === "no-host")?.notChecked?.count).toBe(2);
});

it("checks a device again when only the ceiling or the deck changes", () => {
  const m = new Rooms();
  m.device("on-ceiling", 1000, 2560);
  m.device("on-open-deck", 7000, 3960);
  expect(m.found()).toEqual({});
  const after = (command: Command) => {
    const before = m.head;
    const engine = engineFor(before);
    const changedIds = m.edit(command);
    return lintEdit(engine, { before, after: m.head, changedIds, options, budgetMs: Infinity }).new.filter((f) => f.rule === "no-host").flatMap((f) => f.ids);
  };
  expect(after({ type: "edit_ceiling", ceilingId: "board", heightMm: 2200 })).toEqual(["on-ceiling"]);
  expect(after({ type: "delete_elements", ids: ["deck"], policy: "disconnect" })).toEqual(["on-open-deck"]);
});
