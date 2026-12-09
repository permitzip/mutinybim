/**
 * Batch 15: the opening-library rules, one per library gate. They run only on a door that fills a field of the
 * opening library (a code or a requirement), so a model that doesn't use the library sees none of them.
 *
 * A gate's level maps onto lint's: hold is an error, unknown is info (the check couldn't decide, a "not checked"),
 * review is a warning a person can accept. Acceptances work as for every other rule: one claim per rule.
 */
import type { BimElement } from "@permitzip/bim-kernel";
import type { RuleContext, RuleDef } from "@permitzip/bim-pack/runtime";
import { doorName, doorOf, type Door } from "../door-facts";
import { LIBRARY_KEYS, LIBRARY_RULE_IDS, PACK_ID } from "../ids";
import { checkOpening, GATE_KEYS, GATES, libraryCode, type GateKey, type Level, type OpeningCheck, type OpeningInput } from "../library/opening";
import { clip } from "../text";
import { feetOf } from "../units";

const SEVERITY: Readonly<Record<Level, RuleDef["severity"]>> = { hold: "error", unknown: "info", review: "warning" };

const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

/** Whether a door uses the opening library: any of its library fields is filled. */
export function usesLibrary(door: BimElement): boolean {
  const values = door.kind === "opening" ? door.values : undefined;
  return !!values && Object.values(LIBRARY_KEYS).some((k) => !blank(values[k]));
}

/** The door's library selection, read from its instance values. Text fields that aren't text read as blank. */
export function openingInputOf(door: BimElement): OpeningInput {
  const v = (door.kind === "opening" ? door.values : undefined) ?? {};
  const text = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
  return {
    doorType: text(LIBRARY_KEYS.doorType),
    frameType: text(LIBRARY_KEYS.frameType),
    hardwareSet: text(LIBRARY_KEYS.hardwareSet),
    securityType: text(LIBRARY_KEYS.securityType),
    weatheringSet: text(LIBRARY_KEYS.weatheringSet),
    finishSet: text(LIBRARY_KEYS.finishSet),
    fire: v[LIBRARY_KEYS.fire],
    fireRating: text(LIBRARY_KEYS.fireRating),
    egress: v[LIBRARY_KEYS.egress],
    accessible: v[LIBRARY_KEYS.accessible],
    electrified: v[LIBRARY_KEYS.electrified],
    securityDevices: v[LIBRARY_KEYS.securityDevices],
    weathering: v[LIBRARY_KEYS.weathering],
  };
}

// One check per door state, shared by every library rule (a changed door is a new object).
const checks = new WeakMap<BimElement, OpeningCheck>();

function checkOf(door: Door): OpeningCheck {
  let c = checks.get(door);
  if (!c) {
    c = checkOpening(openingInputOf(door));
    checks.set(door, c);
  }
  return c;
}

/**
 * Gates whose decision changed after they first shipped. A host keys an accepted finding by its id and rule version,
 * so a new reason to fire needs a new version. Batch 19: not_assignable also holds a SUSPENDED weathering lifecycle.
 */
const VERSIONS: Partial<Record<GateKey, number>> = { not_assignable: 2 };

/**
 * What a library finding reviewed: the door's library selection, read as the library reads codes (ends trimmed, inner
 * spaces one, upper case), and the rating it needs. It goes into the finding's id, so accepting a finding covers that
 * selection only: moving the door to another hardware set, or another type or rating, asks for review again.
 */
function reviewedSelection(door: BimElement): string {
  const i = openingInputOf(door);
  return [
    `door=${libraryCode(i.doorType ?? "")}`,
    `frame=${libraryCode(i.frameType ?? "")}`,
    `hardware=${libraryCode(i.hardwareSet ?? "")}`,
    `security=${libraryCode(i.securityType ?? "")}`,
    `weathering=${libraryCode(i.weatheringSet ?? "")}`,
    `finish=${libraryCode(i.finishSet ?? "")}`,
    `rating=${(i.fireRating ?? "").trim()}`,
  ].join(";");
}

function libraryRule(key: GateKey): RuleDef {
  const gate = GATES[key];
  const id = LIBRARY_RULE_IDS[key];
  return {
    id,
    version: VERSIONS[key] ?? 1,
    pack: PACK_ID,
    severity: SEVERITY[gate.level],
    title: `${gate.title} (opening library)`,
    scope: "element",
    kinds: ["opening"],
    run(ctx: RuleContext, el: BimElement) {
      const door = doorOf(el);
      if (!door || !usesLibrary(door)) return;
      const found = checkOf(door).results.find((r) => r.gate === key);
      if (!found) return;
      ctx.emit({ rule: id, severity: SEVERITY[gate.level], elementIds: [door.id], subject: reviewedSelection(door), at: { level: ctx.levelNameOf(door), x_ft: feetOf(door.position.x), y_ft: feetOf(door.position.y), z_ft: 0 }, message: clip(`${doorName(ctx, door)}: ${found.text}.`) });
    },
  };
}

export const LIBRARY_RULES: readonly RuleDef[] = GATE_KEYS.map(libraryRule);
