// SPDX-License-Identifier: Apache-2.0
import {
  OPENING_SILL_KEY, partDefinition, type Command, type PartInteraction, type PartTypeDefinition, type WalkDo, type WalkGame, type WalkGameObjective, type WalkIf, type WalkPlace, type WalkProfile, type WalkRule,
} from "@permitzip/bim-kernel";
import {
  AVATAR_PART_TYPE_ID, HOLLOW_METAL_CUT_LIST, HOLLOW_METAL_DEFAULT, hollowMetalApartType, hollowMetalDetail, hollowMetalOpeningType, hollowMetalPieceTypes, type HollowMetalDetail,
} from "@permitzip/bim-pack-architecture";
import { CRANE_FRAME } from "./showcase-crawler-crane";
import { CRANE_BOOM, craneRadiusMm, craneTipMm, crawlerCrane } from "./showcase-crawler-crane-part";
import { diggerType } from "./showcase-digger";
import { DOOR_HOLE, DOOR_MM } from "./showcase-door-hardware-parts";
import { showcaseTable } from "./showcase-table";

const sheetId = "sheet-g460-build-day";
/** Samples, so the building's own schedules leave them out. */
export const BUILD_DAY_GROUP = "group-g460-build-day";
/** The two holes cut their walls. Their own box and cross would show in the doorways. */
export const BUILD_DAY_HOLES_GROUP = "group-g460-build-day-holes";
const origin = { x: 60_000, y: 1_030_000 };
const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
interface Spot { readonly x: number; readonly y: number }
const spot = (x: number, y: number): Spot => ({ x, y });

/** Every place on the ground, millimeters from its southwest corner. */
const GROUND = spot(60_000, 44_000);
const CRANE = spot(26_000, 16_000), DIGGER = spot(46_500, 14_000), BENCH = spot(16_000, 24_000), LOCK = spot(8000, 27_000), RACK = spot(3000, 9000);
const [WEST, EAST] = CRANE_FRAME.x.map((x) => CRANE.x + x) as [number, number], [NEAR, FAR] = CRANE_FRAME.y.map((y) => CRANE.y + y) as [number, number];
/** The shop's walls stand this far inside the steel, so they clear its base plates at every thickness change-the-wall takes. */
const INSET = 360;
const SHOP = { x0: WEST + INSET, x1: EAST - INSET, y0: NEAR + INSET, y1: FAR - INSET, height: 3900 } as const;
const DOOR_X = (SHOP.x0 + SHOP.x1) / 2;
/** The door and its frame. `typeId` is what `building.hollowMetalFrame` would name them from, so change-the-wall works this very frame again. */
const DOOR = { partId: "showcase-build-day-door", typeId: "showcase-build-day-frame", mark: "HM-26" } as const;

/** The boom that puts the hook over a point this far from the slew ring, by halving: the radius only falls as the boom rises. */
function boomFor(radiusMm: number): number {
  let low: number = CRANE_BOOM.min, high: number = CRANE_BOOM.max;
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2;
    if (craneRadiusMm(middle) > radiusMm) low = middle;
    else high = middle;
  }
  return low;
}
/** The hook's whole travel, and how far the load's underside hangs below the boom's head with the hook right up. */
const HOIST = 13_500, HANG = 5930;
/** The bay the last beam goes in, as the crane sees it. */
const BAY = { x: (WEST + EAST) / 2 - CRANE.x, y: NEAR - CRANE.y } as const;
const boom = boomFor(Math.hypot(BAY.x, BAY.y)), slew = -Math.atan2(BAY.x, BAY.y) * 180 / Math.PI;
const hookFor = (underMm: number) => HOIST - (craneTipMm(boom) - HANG - underMm);
const over = { slew, boom_angle: boom, load_turned: -slew, hook_up: hookFor(CRANE_FRAME.topMm + 600) };
/** What the crane's controls do for this job, worked from the crane's own sizes. */
const BEAM = {
  start: { slew: 0, boom_angle: 68, load_turned: 0, hook_up: 9500 },
  over, seated: { ...over, hook_up: hookFor(CRANE_FRAME.seatMm) },
  /** Near enough that the crew takes hold of it: over the bay, above the columns. */
  near: {
    slew: [slew - 2, slew + 2], boom_angle: [boom - 1.5, boom + 1.5], load_turned: [-slew - 6, -slew + 6], hook_up: [hookFor(CRANE_FRAME.topMm + 500), hookFor(CRANE_FRAME.topMm + 2500)],
  },
  holdSeconds: 3,
} as const;
/** Held out here the weight is over the pad, with the stick nearly right out, so the arm works hard and shows it. */
const WEIGHT = {
  over: { slew: -80, boom: 30, stick: -42, bucket: -60 },
  near: { slew: [-88, -72], boom: [27, 42], stick: [-56, -40] },
  holdSeconds: 5, pad: { x: DIGGER.x + 9100, y: DIGGER.y + 1600, size: 4400 },
} as const;
type Range = readonly [atLeast: number, atMost: number];

/** The blanks and plates people carry: one of every mark long enough to see from across the yard. */
const CARRIED = ["HJ", "SJ", "HD", "P1", "P2", "P3"] as const;
export const SHOWCASE_BUILD_DAY = {
  origin, sheet: sheetId, view: "view-g460-build-day", ground: "showcase-build-day-ground", size: GROUND,
  crane: { partId: "showcase-build-day-crane", ...CRANE }, digger: { partId: "showcase-build-day-digger", ...DIGGER },
  door: DOOR, frontWall: "showcase-build-day-wall-1", columns: [1, 2, 3, 4].map((n) => `showcase-build-day-column-${n}`),
  beam: BEAM, weight: WEIGHT, carried: CARRIED, jobs: 4,
} as const;

/** Walking and looking. Nobody runs, flies or climbs over the wall. */
const ON_FOOT: WalkProfile = { abilities: { sprint: false, fly: false, changeSpeed: false, jump: false, climb: false } };

/** Not one of the kernel's own triggers, so nothing on a walk sets these off: only the game reads and sends them. */
const GAME_ONLY = "build_day.game";

/**
 * A machine from another sheet, parked: the same bodies and joints on a fixed base. The game reads its controls, and a
 * helper sends it to a pose, through interactions no hand sets off. A machine that rolls away would leave the game
 * guessing where its load is.
 */
function parked(machine: PartTypeDefinition, typeName: string, seat: { readonly name: string; readonly speeds: Readonly<Record<string, number>> }, reads: readonly string[], sent: Pick<PartInteraction, "id" | "name" | "states" | "seconds">): PartTypeDefinition {
  const drive = machine.behaviors?.find(({ kind }) => kind === "drive") as (Record<string, unknown> & { readonly controls?: readonly { readonly param: string }[] }) | undefined;
  if (!drive) throw new Error(`G-460 needs ${typeName} to drive`);
  const { rolled: _rolled, steered: _steered, turnsInPlace: _turns, reverses: _reverses, controls = [], ...rest } = drive;
  return {
    ...machine, typeName,
    behaviors: [
      { ...rest, kind: "stationary_drive", name: seat.name, topSpeedMmPerSec: 0, accelerationMmPerSec2: 0, turnDegPerSec: 0, controls: controls.flatMap((control) => (seat.speeds[control.param] === undefined ? [] : [{ ...control, perSecond: seat.speeds[control.param] }])) },
      ...(machine.behaviors ?? []).filter(({ kind }) => kind !== "drive"),
    ],
    interactions: [
      ...(machine.interactions ?? []),
      ...reads.map((param): PartInteraction => {
        const { label, min = 0, max = 0, default: start } = machine.instanceParams.find(({ name }) => name === param) ?? {};
        return { id: param.replace(/_/g, "-"), name: label ?? param, trigger: GAME_ONLY, level: { param, min, max, step: 1, start: Number(start) } };
      }),
      { ...sent, trigger: GAME_ONLY },
    ],
  };
}
const parkedCrane = () => parked(crawlerCrane(), "Crawler crane, parked", { name: "Crane", speeds: { hook_up: 900, boom_angle: 2.5, slew: 5, load_turned: 14 } }, ["slew", "boom_angle", "load_turned", "hook_up"], {
  id: "crew", name: "Crane crew", seconds: 8,
  states: [{ name: "Waiting", values: BEAM.start }, { name: "Over the seats", values: BEAM.over }, { name: "On its seats", values: BEAM.seated }],
});
const parkedDigger = () => parked(diggerType(), "Digger, parked", { name: "Digger", speeds: { boom: 8, stick: 16, bucket: 20, slew: 18 } }, ["slew", "boom", "stick"], {
  id: "crew", name: "Digger crew", seconds: 8,
  states: [{ name: "Waiting", values: { slew: 0, boom: 45, stick: -110, bucket: -60 } }, { name: "Over the pad", values: WEIGHT.over }],
});

const SOURCE = { kind: "builtin", libraryVersion: "showcase-build-day-1" } as const;
/** A board on two posts, read from both sides. */
function sign(n: number, words: string): PartTypeDefinition {
  return partDefinition("Build day", {
    typeName: `Sign ${n}, ${words.toLowerCase()}`, category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"], source: SOURCE,
    materials: [
      { id: "part.post", name: "Post", color: "#5b6168", roughness: 0.6 },
      { id: "part.board", name: "Board", color: "#17324d", roughness: 0.6, textures: { fit: "once", faces: ["left", "right"], paint: { color: { width: 1024, height: 512, marks: [
        { kind: "rect", x: 20, y: 20, width: 984, height: 472, radius: 24, stroke: "#f0ae1d", strokeWidth: 16 },
        { kind: "text", text: String(n), x: 512, y: 180, height: 250, bold: true, fill: "#f0ae1d" },
        { kind: "text", text: words, x: 512, y: 390, height: 120, bold: true, fill: "#ffffff" },
      ] } } } },
    ],
    geometry: [
      { kind: "box", center: [0, 0, 2800], size: [2400, 60, 1200], material: "part.board" },
      ...[-1000, 1000].map((x) => ({ kind: "box" as const, center: [x, 0, 1100] as [number, number, number], size: [80, 60, 2200] as [number, number, number], material: "part.post" })),
    ],
    symbol: [{ kind: "rect", center: [0, 0], size: [2400, 60] }],
  });
}
const pad = () => partDefinition("Build day", {
  typeName: "Load test pad", category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"], source: SOURCE,
  materials: [{ id: "part.yellow", name: "Yellow", color: "#f0ae1d", roughness: 0.7 }],
  geometry: [{ kind: "box", center: [0, 0, 10], size: [WEIGHT.pad.size, WEIGHT.pad.size, 20], material: "part.yellow" }],
  symbol: [{ kind: "rect", center: [0, 0], size: [WEIGHT.pad.size, WEIGHT.pad.size] }],
});

function theFrame(): HollowMetalDetail {
  const made = hollowMetalDetail({ ...HOLLOW_METAL_DEFAULT, mark: DOOR.mark });
  if (!made.ok) throw new Error(`The hollow metal opening on G-460: ${made.problems.join(" ")}`);
  return made.detail;
}
interface Laid { readonly id: string; readonly mark: string; readonly tail: string; readonly name: string; readonly x: number; readonly y: number }
/** Every piece of the cut list, lying in the yard. Rows keep room for the widest wall change-the-wall takes. */
function rack(detail: HollowMetalDetail): readonly Laid[] {
  let row = 0, x = RACK.x + 2700, y = RACK.y;
  return detail.pieces.flatMap(({ mark, name, qty, lengthMm, member }) => {
    const tail = mark.slice(detail.opening.mark.length + 1), id = (n: number) => `showcase-build-day-piece-${tail.toLowerCase()}-${n}`;
    if (member !== null) return [{ id: id(1), mark, tail, name, x: RACK.x, y: RACK.y + 700 * row++ }];
    const column = { x, y };
    x += Math.max(lengthMm, 200) + 250;
    if (x > RACK.x + 4600) { x = RACK.x + 2700; y += 950; }
    return Array.from({ length: qty }, (_, n) => ({ id: id(n + 1), mark, tail, name, x: column.x, y: column.y + 100 * n }));
  });
}

const ROLES = { crane: "crane-crew", digger: "digger-crew", carriers: "carriers", door: "door-crew" } as const;

/** Four crews, four jobs and one door that opens when all four are done. Data on the view: a play never edits the model. */
export function buildDay(): WalkGame {
  const place = (x: number, y: number, more: Partial<WalkPlace> = {}): WalkPlace => ({ ...at(x, y), ...more });
  const reads = (part: string, near: Readonly<Record<string, Range>>) => Object.entries(near).map(([param, [atLeast, atMost]]) => ({ kind: "reading" as const, part, interaction: param.replace(/_/g, "-"), atLeast, atMost }));
  const count = (counter: string, atLeast: number): WalkIf => ({ kind: "counter", counter, atLeast });
  const none = (counter: string): WalkIf => ({ kind: "counter", counter, atMost: 0 });
  const second = [{ kind: "timer" as const, seconds: 1, every: true }];
  /** Counts the seconds a machine's controls are all within reach of the mark, and starts again when one leaves it. */
  const held = (id: string, part: string, near: Readonly<Record<string, Range>>, unless: readonly WalkIf[]): WalkRule[] => [
    { id: `${id}-held`, when: second, if: [none(id), ...unless, ...reads(part, near)], do: [{ kind: "count", counter: `${id}-held`, by: 1 }] },
    ...reads(part, near).map((is): WalkRule => ({ id: `${id}-off-${is.interaction}`, when: second, if: [{ ...is, not: true }], do: [{ kind: "count", counter: `${id}-held`, to: 0 }] })),
    { id: `${id}-hold`, when: [{ kind: "counter", counter: `${id}-held`, atLeast: 1 }], do: [{ kind: "say", text: "That's it. Hold it there", seconds: 3 }, { kind: "sound", sound: "chime" }] },
  ];
  const crew = (state: string, not = false): WalkIf => ({ kind: "state", part: "crane", interaction: "crew", state, ...(not ? { not } : {}) });
  const job = (text: string): WalkDo[] => [{ kind: "count", counter: "jobs", by: 1 }, { kind: "sound", sound: "bell" }, { kind: "say", text, seconds: 6 }];
  const laid = rack(theFrame());
  const carried = CARRIED.map((tail) => {
    const piece = laid.find((one) => one.tail === tail);
    if (!piece) throw new Error(`No ${tail} to carry`);
    return piece;
  });
  const [start, seat] = [(x: number, y: number) => place(x, y, { radiusMm: 2500, turnDeg: 90 }), (x: number, y: number) => place(x, y, { radiusMm: 1500, turnDeg: 90 })];
  const objectives: WalkGameObjective[] = [
    { id: "set-beam", label: "Hold the last beam over its seats", role: ROLES.crane, kind: "event", points: 100, when: [{ kind: "counter", counter: "beam", atLeast: 1 }], at: "by-crane" },
    { id: "hold-weight", label: "Hold the 4 t weight out over the yellow pad", role: ROLES.digger, kind: "event", points: 100, when: [{ kind: "counter", counter: "weight", atLeast: 1 }], at: "by-digger" },
    ...carried.map(({ tail, mark, name }): WalkGameObjective => ({ id: `bring-${tail.toLowerCase()}`, label: `Carry ${mark}, the ${name.toLowerCase()}, to the bench`, role: ROLES.carriers, kind: "bring", points: 15, part: tail.toLowerCase(), at: "bench" })),
    { id: "throw-bolt", label: "Throw the bolt on the practice door", role: ROLES.door, kind: "use", points: 10, part: "lock", interaction: "thumbturn", state: "Thrown", at: "lock-inside" },
    { id: "try-lever", label: "Try the outside lever: the bolt holds the door", role: ROLES.door, kind: "use", points: 10, part: "lock", interaction: "outside_lever", state: "Turned", at: "lock-outside", after: ["throw-bolt"] },
    { id: "way-out", label: "Turn the inside lever: it draws the bolt and lets you out", role: ROLES.door, kind: "use", points: 10, part: "lock", interaction: "inside_lever", state: "Turned", at: "lock-inside", after: ["try-lever"] },
    { id: "together", label: `Put the ${DOOR.mark} frame together`, role: ROLES.door, kind: "use", points: 40, part: "frame", interaction: "apart", state: "Together", at: "by-frame", after: carried.map(({ tail }) => `bring-${tail.toLowerCase()}`) },
    // Only people count here, so a game that helpers finish still waits for someone to open the door.
    ...Object.values(ROLES).map((role): WalkGameObjective => ({ id: `go-in-${role}`, label: "Open the shop door and go in", role, kind: "event", points: 25, when: [{ kind: "enter", place: "shop", role }], if: [count("jobs", SHOWCASE_BUILD_DAY.jobs)], at: "shop", after: ["set-beam", "hold-weight", "way-out", "together"] })),
  ];
  return {
    version: 1, title: "Build day",
    intro: "Four crews finish a small shop. Set the last beam, hold a test weight, bring the cut list to the bench and prove the lock. The shop door opens when all four jobs are done. A helper works for any crew nobody joins.",
    bindings: {
      parts: {
        crane: SHOWCASE_BUILD_DAY.crane.partId, digger: SHOWCASE_BUILD_DAY.digger.partId, door: DOOR.partId, frame: "showcase-build-day-apart", lock: "showcase-build-day-lock",
        ...Object.fromEntries(carried.map(({ tail, id }) => [tail.toLowerCase(), id])),
      },
      places: {
        "crane-start": start(CRANE.x + 4500, CRANE.y - 7000), "digger-start": start(DIGGER.x - 3500, DIGGER.y - 6000), "carriers-start": start(RACK.x + 8000, RACK.y - 3500), "door-start": start(BENCH.x - 1500, BENCH.y - 6000),
        "by-crane": seat(CRANE.x + 3300, CRANE.y + 900), "by-digger": seat(DIGGER.x - 3000, DIGGER.y),
        bench: place(BENCH.x - 2300, BENCH.y - 1200, { radiusMm: 1500 }), "by-frame": place(BENCH.x, BENCH.y - 1500, { radiusMm: 1500, turnDeg: 90 }),
        "lock-inside": place(LOCK.x + 300, LOCK.y + 1000, { turnDeg: 270 }), "lock-outside": place(LOCK.x + 300, LOCK.y - 1300, { turnDeg: 90 }),
        ...Object.fromEntries(carried.map(({ tail, x, y }, i) => [`rack-${tail.toLowerCase()}`, place(i < 3 ? x + 1000 : x + 100, y - 350)])),
        "guide-1": place(CRANE.x - 5000, CRANE.y - 9000), "guide-2": place(DOOR_X, SHOP.y0 - 6500), "shop-front": place(DOOR_X, SHOP.y0 - 2500),
        shop: place(DOOR_X, (SHOP.y0 + SHOP.y1) / 2, { sizeMm: { x: SHOP.x1 - SHOP.x0 - 300, y: SHOP.y1 - SHOP.y0 - 1400 } }),
      },
      aisles: [
        // From the pieces to the bench, then round the end of the practice door's wall.
        [spot(RACK.x + 1000, RACK.y - 900), spot(RACK.x + 8000, RACK.y - 900), spot(BENCH.x - 2300, BENCH.y - 1800), spot(BENCH.x, BENCH.y - 1800)],
        [spot(BENCH.x - 2300, BENCH.y - 1800), spot(LOCK.x + 2800, LOCK.y - 1800), spot(LOCK.x + 2800, LOCK.y + 1500), spot(LOCK.x + 300, LOCK.y + 1500)],
        [spot(LOCK.x + 2800, LOCK.y - 1800), spot(LOCK.x + 300, LOCK.y - 1800)],
      ].map((points) => ({ points: points.map(({ x, y }) => at(x, y)) })),
    },
    counters: [
      { id: "jobs", label: "Jobs done, of 4" }, { id: "pieces", label: "Pieces at the bench, of 6" },
      { id: "beam-held", label: "Beam held over its seats, seconds" }, { id: "weight-held", label: "Weight held over the pad, seconds" },
      ...["beam", "weight", "crane-help", "digger-help"].map((id) => ({ id })),
    ],
    roles: [
      // The helper on a crew asks for its machine to be moved. The rules below move it, once, and only while the job is open.
      { id: ROLES.crane, name: "Crane crew", start: "crane-start", many: 8, does: [{ kind: "patrol", places: ["by-crane"] }, { kind: "wait", seconds: 90 }, { kind: "count", counter: "crane-help", to: 1 }, { kind: "count", counter: "crane-help", to: 0 }] },
      { id: ROLES.digger, name: "Digger crew", start: "digger-start", many: 8, does: [{ kind: "patrol", places: ["by-digger"] }, { kind: "wait", seconds: 60 }, { kind: "count", counter: "digger-help", to: 1 }, { kind: "count", counter: "digger-help", to: 0 }] },
      { id: ROLES.carriers, name: "Carriers", start: "carriers-start", many: 8 },
      { id: ROLES.door, name: "Door crew", start: "door-start", many: 8 },
      { id: "guide", name: "Guide", start: "guide-1", npc: true, avatar: AVATAR_PART_TYPE_ID.robot, does: [
        { kind: "patrol", places: ["guide-1"] }, { kind: "say", text: "Two machines, one bench, one lock. Follow the numbers", place: "guide-1" }, { kind: "wait", seconds: 20 },
        { kind: "patrol", places: ["guide-2"] }, { kind: "say", text: "This door opens when all four jobs are done", place: "guide-2" }, { kind: "wait", seconds: 20 },
      ] },
    ],
    items: carried.map(({ tail, mark, name }) => ({ part: tail.toLowerCase(), name: `${mark}, ${name.toLowerCase()}`, at: `rack-${tail.toLowerCase()}` })),
    objectives,
    locks: [
      { part: "door", if: [count("jobs", SHOWCASE_BUILD_DAY.jobs)], say: "Locked until all four jobs are done" },
      { part: "frame", if: [count("pieces", CARRIED.length)], say: `The bench needs all ${CARRIED.length} pieces first` },
    ],
    rules: [
      { id: "morning", when: [{ kind: "begin" }], do: [{ kind: "say", text: "Four jobs, one door. Find your number", seconds: 8 }, { kind: "sound", sound: "bell" }] },

      ...held("beam", "crane", BEAM.near, [crew("Over the seats", true), crew("On its seats", true)]),
      { id: "crane-helped", when: [{ kind: "counter", counter: "crane-help", atLeast: 1 }], if: [none("beam")], do: [{ kind: "set", part: "crane", interaction: "crew", state: "Over the seats" }] },
      { id: "take-hold", when: [{ kind: "counter", counter: "beam-held", atLeast: BEAM.holdSeconds }], do: [{ kind: "count", counter: "beam-held", to: 0 }, { kind: "say", text: "Hands off. The crew has the beam and guides it in", seconds: 8 }, { kind: "set", part: "crane", interaction: "crew", state: "Over the seats" }] },
      // Someone who works a control now takes the beam out of these poses, and holds it over the seats again.
      { id: "lower", when: [{ kind: "state", part: "crane", interaction: "crew", state: "Over the seats" }], afterSeconds: 9, if: [none("beam"), crew("Over the seats")], do: [{ kind: "set", part: "crane", interaction: "crew", state: "On its seats" }] },
      { id: "seated", when: [{ kind: "state", part: "crane", interaction: "crew", state: "On its seats" }], afterSeconds: 9, if: [none("beam"), crew("On its seats")], do: [{ kind: "count", counter: "beam", to: 1 }] },
      { id: "beam-done", when: [{ kind: "counter", counter: "beam", atLeast: 1 }], times: 1, do: job("The last beam is on its seats") },

      ...held("weight", "digger", WEIGHT.near, []),
      { id: "digger-helped", when: [{ kind: "counter", counter: "digger-help", atLeast: 1 }], if: [none("weight")], do: [{ kind: "set", part: "digger", interaction: "crew", state: "Over the pad" }] },
      { id: "weight-proved", when: [{ kind: "counter", counter: "weight-held", atLeast: WEIGHT.holdSeconds }], do: [{ kind: "count", counter: "weight", to: 1 }] },
      { id: "weight-done", when: [{ kind: "counter", counter: "weight", atLeast: 1 }], times: 1, do: job("Held. The colors on the arm are its stress") },

      ...carried.map(({ tail }): WalkRule => ({ id: `brought-${tail.toLowerCase()}`, when: [{ kind: "done", objective: `bring-${tail.toLowerCase()}` }], times: 1, do: [{ kind: "count", counter: "pieces", by: 1 }] })),
      { id: "all-brought", when: [{ kind: "counter", counter: "pieces", atLeast: CARRIED.length }], times: 1, do: [{ kind: "say", text: "All six are here. Door crew, put the frame together", place: "by-frame", seconds: 8 }, { kind: "sound", sound: "chime" }] },
      { id: "frame-done", when: [{ kind: "done", objective: "together" }], times: 1, do: job(`The ${DOOR.mark} frame is together`) },
      { id: "lock-done", when: [{ kind: "done", objective: "way-out" }], times: 1, do: job("The bolt holds, and the inside lever always lets you out") },

      { id: "unlocked", when: [{ kind: "counter", counter: "jobs", atLeast: SHOWCASE_BUILD_DAY.jobs }], times: 1, do: [{ kind: "say", text: "All four jobs are done. The shop door is unlocked. Go in", seconds: 12 }, { kind: "sound", sound: "cheer" }] },
      { id: "first-in", when: [{ kind: "enter", place: "shop" }], if: [count("jobs", SHOWCASE_BUILD_DAY.jobs)], times: 1, do: [{ kind: "say", text: "First one in! 20 seconds for everyone else", seconds: 8 }, { kind: "sound", sound: "chime" }] },
      { id: "finished", when: [{ kind: "enter", place: "shop" }], if: [count("jobs", SHOWCASE_BUILD_DAY.jobs)], afterSeconds: 20, times: 1, do: [{ kind: "sound", sound: "cheer" }, { kind: "end", won: true }] },
    ],
  };
}

/** Shop sizes are millimeters whatever this model's units are. */
const SHOP_MM = { units: "mm", roundTo: 0.01, fixedUnits: true } as const;
const WALK = SHOWCASE_BUILD_DAY.view, ABOVE = "view-g460-build-day-above", PLAN = "view-g460-build-day-plan", JAMB = "view-g460-build-day-jamb", CUT = "view-g460-build-day-cut-list";

/** G-460: a small shop to finish together while someone changes its wall. Away from the building and hidden everywhere but here. */
export function showcaseBuildDaySheet(): readonly Command[] {
  const detail = theFrame(), { size, opening: { wall } } = detail;
  const show = { discipline: "architecture", groupDisplay: { [BUILD_DAY_GROUP]: "show" } } as const;
  const { ground, crane, digger } = SHOWCASE_BUILD_DAY;
  const ids: string[] = [ground];
  const mine = (id: string) => { ids.push(id); return id; };
  const put = (id: string, typeId: string, { x, y }: Spot, mark: string, more: { readonly partType?: PartTypeDefinition; readonly rotationDeg?: number; readonly offsetMm?: number; readonly values?: Record<string, number> } = {}): Command =>
    ({ type: "place_part", partId: mine(`showcase-build-day-${id}`), typeId, levelId: "L1", position: at(x, y), mark, ...more });
  const line = (n: number, a: Spot, b: Spot, heightMm: number, thicknessMm: number, id = `showcase-build-day-wall-${n}`): Command =>
    ({ type: "create_element", elementId: mine(id), levelId: "L1", kind: "wall", placement: { kind: "line", start: at(a.x, a.y), end: at(b.x, b.y) }, size: { heightMm, thicknessMm } });
  const hole = (id: string, hostId: string, s: number, widthMm: number, heightMm: number): Command =>
    ({ type: "create_hosted", elementId: id, kind: "opening", openingType: "opening", hostId, s, side: 1, size: { widthMm, heightMm }, values: { [OPENING_SILL_KEY]: 0 } });
  const corners = [spot(SHOP.x0, SHOP.y0), spot(SHOP.x1, SHOP.y0), spot(SHOP.x1, SHOP.y1), spot(SHOP.x0, SHOP.y1)];
  const laid = rack(detail), pieces = hollowMetalPieceTypes(detail), typed = new Set<string>();
  const lockWall = "showcase-build-day-lock-wall", holes = ["showcase-build-day-door-hole", "showcase-build-day-lock-hole"] as const;
  const signs = ([["Crane crew", CRANE.x - 5200, CRANE.y - 5000], ["Digger crew", DIGGER.x - 5200, DIGGER.y - 4000], ["Carriers", RACK.x + 2000, RACK.y + 3200], ["Door crew", BENCH.x - 4400, BENCH.y + 1600]] as const);
  const doorAt = spot(DOOR_X, SHOP.y0 - size.wallY);
  const jambX = DOOR_X + size.holeWidth / 2, wallY = SHOP.y0;
  const box = (by: number, up: number) => ({ center: { ...at(GROUND.x / 2, GROUND.y / 2), z: up - 1000 }, halfSize: { x: GROUND.x / 2 + by, y: GROUND.y / 2 + by, z: up }, rotationDeg: 0 });
  const across = ([["WALL", wall.thicknessMm, 14], ["THROAT", size.throat, 38], ["DEPTH", size.depth, 62]] as const);
  const label = (n: number, text: string, x: number, y: number): Command => ({ type: "add_drawing_item", itemId: `g460-plan-${n}`, ownerId: PLAN, shape: "text", points: [at(x, y)], text, textSize: 3 });
  return [
    { type: "create_group", groupId: BUILD_DAY_GROUP, name: "G-460 Build day", description: "Synthetic shop and yard; show on its own views only.", defaultVisibility: "hide" },
    { type: "create_group", groupId: BUILD_DAY_HOLES_GROUP, name: "G-460 Holes in the walls", description: "Cut the walls for two doors. Leave it hidden: the walls stay cut.", defaultVisibility: "hide" },
    { type: "create_element", elementId: ground, levelId: "L1", kind: "slab", placement: { kind: "area", outline: [at(0, 0), at(GROUND.x, 0), at(GROUND.x, GROUND.y), at(0, GROUND.y)] }, size: { thicknessMm: 200 } },

    // The steel is on the crane's own sheet, G-459: the same types, placed again. The near beam is on the hook.
    ...[spot(WEST, NEAR), spot(EAST, NEAR), spot(EAST, FAR), spot(WEST, FAR)].map((to, i) => put(`column-${i + 1}`, "showcase-crane-column-type", to, `COLUMN-${i + 1}`)),
    put("beam-1", "showcase-crane-beam-type", spot((WEST + EAST) / 2, FAR), "BEAM-1", { offsetMm: CRANE_FRAME.seatMm }),
    ...[EAST, WEST].map((x, i) => put(`beam-${i + 2}`, "showcase-crane-tie-type", spot(x, (NEAR + FAR) / 2), `BEAM-${i + 2}`, { rotationDeg: 90, offsetMm: CRANE_FRAME.seatMm })),
    ...corners.map((from, i) => line(i + 1, from, corners[(i + 1) % 4] ?? from, SHOP.height, wall.thicknessMm)),
    hole(holes[0], SHOWCASE_BUILD_DAY.frontWall, DOOR_X - SHOP.x0, size.holeWidth, size.holeHeight),
    put("door", DOOR.typeId, doorAt, DOOR.mark, { partType: hollowMetalOpeningType(detail) }),

    put("crane", "showcase-build-day-crane-type", crane, "CRANE-1", { partType: parkedCrane(), values: BEAM.start }),
    put("digger", "showcase-build-day-digger-type", digger, "DIGGER-1", { partType: parkedDigger() }),
    put("pad", "showcase-build-day-pad-type", WEIGHT.pad, "PAD-1", { partType: pad() }),
    put("apart", `${DOOR.typeId}-apart`, BENCH, `${DOOR.mark} APART`, { partType: hollowMetalApartType(detail) }),
    ...laid.map(({ id, mark, tail, x, y }) => {
      const type = pieces.find((one) => one.mark === mark), first = !typed.has(mark);
      if (!type) throw new Error(`No piece type for ${mark}`);
      typed.add(mark);
      return put(id.replace("showcase-build-day-", ""), `${DOOR.typeId}-${tail.toLowerCase()}`, { x, y }, mark, { offsetMm: 12, ...(first ? { partType: type.definition } : {}) });
    }),
    line(5, spot(LOCK.x - 1500, LOCK.y + DOOR_MM.frameDepth / 2), spot(LOCK.x + 1500, LOCK.y + DOOR_MM.frameDepth / 2), 2700, 130, lockWall),
    hole(holes[1], lockWall, 1500, DOOR_HOLE.width, DOOR_HOLE.height),
    put("lock", "showcase-hardware-door-type", LOCK, "DOOR-2"),
    ...signs.map(([words, x, y], i) => put(`sign-${i + 1}`, `showcase-build-day-sign-${i + 1}-type`, spot(x, y), `SIGN-${i + 1}`, { partType: sign(i + 1, words.toUpperCase()) })),
    ...[14_000, 17_000].map((x, i) => put(`forklift-${i + 1}`, "showcase-drive-truck-type", spot(x, 4000), `FORKLIFT-${i + 1}`)),
    put("office", "showcase-crane-office-type", spot(8000, 39_000), "OFFICE-1"),
    { type: "assign_elements_to_group", groupId: BUILD_DAY_GROUP, ids },
    { type: "assign_elements_to_group", groupId: BUILD_DAY_HOLES_GROUP, ids: [...holes] },

    {
      type: "create_3d_view", viewId: WALK, name: "Build day", projection: "perspective", showCropBox: false, cropBox: box(8000, 13_000), walkProfile: ON_FOOT,
      camera: { eye: { ...at(27_500, 2500), z: 1700 }, target: { ...at(33_000, 20_000), z: 3000 }, up: { x: 0, y: 0, z: 1 }, fovDeg: 65, orthoHeightMm: 30_000 },
    },
    { type: "set_view_properties", viewId: WALK, props: { ...show, visualStyle: "shaded_edges", detailLevel: "fine", walkGame: buildDay() } },
    {
      type: "create_3d_view", viewId: ABOVE, name: "Build day from above", projection: "perspective", showCropBox: false, cropBox: box(400, 13_000),
      camera: { eye: { ...at(2000, -32_000), z: 30_000 }, target: { ...at(30_500, 19_500), z: 1500 }, up: { x: 0, y: 0, z: 1 }, fovDeg: 40, orthoHeightMm: 30_000 },
    },
    { type: "set_view_properties", viewId: ABOVE, props: { ...show, visualStyle: "shaded_edges", detailLevel: "fine" } },
    {
      type: "create_view", viewId: PLAN, name: "Build day, plan", viewType: "floor_plan", crop: { min: at(-500, -500), max: at(GROUND.x + 500, GROUND.y + 500) },
      props: { ...show, level: "Level 1", scale: 200, hiddenCategories: ["part_marks"], hiddenElementIds: laid.map(({ id }) => id) },
    },
    label(1, "1  CRANE CREW", CRANE.x - 7000, CRANE.y - 6800), label(2, "2  DIGGER CREW", DIGGER.x - 7000, DIGGER.y - 6000), label(3, "3  CARRIERS", RACK.x, RACK.y + 3700), label(4, "4  DOOR CREW", BENCH.x - 6000, BENCH.y + 2100),
    label(5, "THE SHOP", DOOR_X - 1900, (SHOP.y0 + SHOP.y1) / 2), label(6, "START", 27_000, 2200),
    // Neither machine draws anything on a plan, so its tracks are outlined here. So are the pieces, whose bend numbers run together at this scale.
    ...([[7, crane, 1700, 2300], [8, digger, 1500, 2000], [13, spot(RACK.x + 2500, RACK.y + 1000), 2700, 1300]] as const).map(([n, { x, y }, across, along]): Command => ({ type: "add_drawing_item", itemId: `g460-plan-${n}`, ownerId: PLAN, shape: "polyline", points: [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([u = 0, v = 0]) => at(x + u * across, y + v * along)), lineStyle: { weight: "medium" } })),
    label(9, "CRANE-1", CRANE.x - 1500, CRANE.y - 3200), label(10, "DIGGER-1", DIGGER.x - 1500, DIGGER.y - 2900), label(11, "PAD-1", WEIGHT.pad.x - 1100, WEIGHT.pad.y - 200), label(12, "BENCH", BENCH.x - 900, BENCH.y - 700),
    {
      type: "create_view", viewId: JAMB, name: "Strike jamb in the wall", viewType: "floor_plan", crop: { min: at(jambX - 85, wallY - size.depth / 2 - 8), max: at(jambX + 122, wallY + size.depth / 2 + 8) },
      props: { ...show, detailLevel: "fine", level: "Level 1", scale: 1, hiddenCategories: ["part_marks"] },
    },
    // change-the-wall finds these by their prefixes and draws them again.
    ...across.map(([name, thick, out], i): Command => ({
      type: "add_drawing_item", itemId: `dim-g460-jamb-${i + 1}`, ownerId: JAMB, shape: "dimension", points: [at(jambX + 30, wallY - thick / 2), at(jambX + 30, wallY + thick / 2)],
      dim: { kind: "linear", direction: "vertical", offsetMm: -out, prefix: `${name} `, style: SHOP_MM },
    })),
    { type: "create_view", viewId: CUT, name: "Build day cut list", viewType: "schedule", props: { discipline: "architecture", scheduleV2: { ...HOLLOW_METAL_CUT_LIST, name: `CUT LIST, ONE ${DOOR.mark} FRAME`, filters: [...HOLLOW_METAL_CUT_LIST.filters, { path: "type_mark", op: "contains", value: `${DOOR.mark}-` }] } } },

    { type: "create_sheet", sheetId, number: "G-460", name: "BUILD DAY", discipline: "general", group: "Coordination", sortOrder: 8460 },
    { type: "place_viewport", viewportId: "vp-g460-above", sheetId, viewId: ABOVE, center: { x: 200, y: 137 }, scale: 235 },
    { type: "place_viewport", viewportId: "vp-g460-plan", sheetId, viewId: PLAN, center: { x: 200, y: 395 }, scale: 200 },
    { type: "place_viewport", viewportId: "vp-g460-jamb", sheetId, viewId: JAMB, center: { x: 530, y: 125 }, scale: 1 },
    { type: "set_viewport_north_arrow", viewportId: "vp-g460-jamb", show: false },
    { type: "place_viewport", viewportId: "vp-g460-cut-list", sheetId, viewId: CUT, center: { x: 520, y: 290 } },
    showcaseTable(sheetId, "note-g460-jobs", 2.8, 420, 370, 360, "FOUR JOBS", [
      "Crew | What counts | A helper, when nobody joins",
      `1 Crane | The beam held ${BEAM.holdSeconds} s over its seats, above the columns. The game then guides it in | Swings and lowers it after 90 s`,
      `2 Digger | The 4 t weight held out over the pad for ${WEIGHT.holdSeconds} s | Holds it there after 60 s`,
      `3 Carriers | ${CARRIED.length} pieces of the cut list at the bench | Carries them one at a time`,
      `4 Door | The bolt thrown, tried and drawn, then the ${DOOR.mark} frame together | Does each in turn`,
    ]),
    {
      type: "create_text_note", itemId: "note-g460-build-day", ownerId: sheetId, at: { x: 420, y: 430 }, width: 360, textSize: 2.8,
      paragraphs: [
        { runs: [{ text: "PLAY IT. ", bold: true }, { text: "Open the 3D view Build day and you are walking in it. Each crew takes up to eight people. Come late and you are on the smallest crew: Sit out, then pick another. Finish all four jobs and the shop door unlocks. The first one in starts the last 20 seconds. The forklifts are there to drive and score nothing." }] },
        { runs: [{ text: "CHANGE IT. ", bold: true }, { text: `Run the change-the-wall script example. It makes the shop's walls 190 mm in place of ${wall.thicknessMm}, works the ${DOOR.mark} frame again, and draws the three dimensions above again. The flat pieces in the yard and the cut list use the same frame, so they change too. Nothing follows a wall by itself: one run does it, and Undo puts it back.` }] },
        { runs: [{ text: "WHAT IS REAL. ", bold: true }, { text: `The game reads the crane's and the digger's own controls. The ${DOOR.mark} frame at the bench is the frame in the wall, drawn apart. The flat pieces don't bend: the bent ones are a second copy. A game never edits the model. The colors on the digger's arm are worked from its pins and its weight, for a made-up machine, and are not a rating.` }] },
        { runs: [{ text: "WHAT ISN'T. ", bold: true }, { text: "Nothing here is designed: no loads on the steel and no code check. The shop has no roof. Both machines are parked, so they don't roll here. Drive them on G-453 and G-459. Sizes are made up or typical, no maker's. Check the frame with a shop." }] },
      ],
    },
  ];
}
