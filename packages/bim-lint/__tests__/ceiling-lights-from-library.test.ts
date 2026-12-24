// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A recessed light saved before the library said it goes in a ceiling is checked like a new one, and its message says what
 * to do. A light whose type says nothing, or says something only a newer version knows, is counted instead of guessed at.
 */
import { builtinPartType, withUpgradePolicy, type Command, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { activeLintRules, ruleNotChecked } from "../src";
import { config, engineFor, Model } from "./fixtures";

installFirstPartyAddOns();

const TROFFER = builtinPartType("builtin:troffer-2x4-led@1")!;
const PENDANT = builtinPartType("builtin:linear-pendant-led@1")!;
const old = ({ hosting: _said, ...definition }: PartTypeDefinition): PartTypeDefinition => definition;
const rectangle = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

/** One storey with a ceiling at 2.6 m over x 0 to 6 m, and nothing overhead past it. */
class Rooms extends Model {
  constructor() {
    super();
    this.edit({ type: "create_ceiling", ceilings: [{ ceilingId: "board", levelId: "lvl-1", heightMm: 2600, outline: rectangle(0, 0, 6000, 4000) }] });
  }
  edit(command: Command): void {
    withUpgradePolicy(() => true, () => this.ok(command));
  }
  light(id: string, x: number, typeId: string, definition: PartTypeDefinition): void {
    const first = this.head.elements[typeId] === undefined;
    this.edit({ type: "place_part", partId: id, typeId, ...(first ? { partType: definition } : {}), levelId: "lvl-1", position: { x, y: 2000 }, offsetMm: 2600, mark: id });
  }
  found(): Record<string, string> {
    return Object.fromEntries(engineFor(this.head).check({ config: config(), onlyRules: ["no-host"] }).map((f) => [f.elementIds[0], f.message]));
  }
  notChecked(): readonly string[] {
    return ruleNotChecked(activeLintRules().find((r) => r.id === "no-host")!, this.head)?.elementIds ?? [];
  }
}

it.each([["as the library makes it now", TROFFER.definition], ["saved before the library said ceiling", old(TROFFER.definition)]])("checks a recessed light %s, and says what to do", (_, definition) => {
  const m = new Rooms();
  m.light("in-ceiling", 2000, TROFFER.id, definition);
  m.light("no-ceiling", 9000, TROFFER.id, definition);
  expect(m.found()).toEqual({ "no-ceiling": expect.stringMatching(/^no-ceiling has no ceiling, slab or roof within .+ of it\. Draw the ceiling it goes in, or change its height to meet one$/) });
  expect(m.notChecked()).toEqual([]);
});

it("counts a light whose type doesn't say, a firm's own blank type, and a mounting only a newer version knows", () => {
  const m = new Rooms();
  m.light("pendant", 9000, PENDANT.id, PENDANT.definition);
  m.light("firm-light", 9500, "firm:troffer", old(TROFFER.definition));
  m.light("newer", 10000, "firm:cable-hung", JSON.parse(JSON.stringify({ ...PENDANT.definition, hosting: "suspended" })));
  expect(m.found()).toEqual({});
  expect([...m.notChecked()].sort()).toEqual(["firm-light", "newer", "pendant"]);
});

it("names no trade in the reason it can't run", () => {
  const m = new Model();
  const reason = engineFor(m.head).availability(config()).find((r) => r.rule === "no-host")?.reason;
  expect(reason).toBe("No ceilings in this model or its linked models to check against");
});
