// SPDX-License-Identifier: Apache-2.0
import { partDefinition, type PartModel3, type PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * A crawler crane with a steel beam on its hook, to drive and work while walking. Sizes are made up, no maker's.
 *
 * Every solid is a straight extrusion of a four-sided outline or a circle. That is all `openDrive` reads exactly, so Moves
 * can name the piece that meets something. One loft or one cut anywhere, and it would name nothing for the whole machine.
 *
 * Its front is toward +y and it stands on z = 0, slewing about its own origin. The boom is drawn lying level and the load
 * hangs under its tip from there, so the drawn pose is only where the joints count from.
 */

type Quad = readonly [Uv, Uv, Uv, Uv];
type Uv = readonly [number, number];
type Span = readonly [from: number, to: number];
type Plane = "plan" | "side" | "front";
type Joint = PartModel3["joints"][number];

const PAINT = "#e8a317", CREAM = "#f1ede2", CHARCOAL = "#2f343a", BLACK = "#1a1c1f", STEEL = "#8d959c", ROPE = "#4a4f55", PRIMER = "#9a4032", RED = "#c8322b", LAMP = "#fdf6da", SEAT = "#23262b";
const GLASS = "architecture.curtain_wall_glass";

const DEG = 180 / Math.PI;
const SIDES = [["left", -1], ["right", 1]] as const;
const tenth = (v: number) => Math.round(v * 10) / 10;
/** The same span on the left and on the right. */
const both = (from: number, to: number): readonly Span[] => [[-to, -from], [from, to]];

/** Solids, and the bodies they hang on. An outline drawn twice is one profile: a part may have 200. */
function workshop() {
  const sketches: PartModel3["sketches"] = [], profiles: PartModel3["profiles"] = [], features: PartModel3["features"] = [];
  const bodies: PartModel3["bodies"] = [], joints: Joint[] = [], closures: PartModel3["closures"] = [];
  const known = new Map<string, string>();
  const PLANES = { plan: "base", side: "center_lr", front: "center_fb" } as const;

  const extrude = (plane: Plane, profile: string, spans: readonly Span[], material: string): string[] => spans.map(([from, to]) => {
    const id = `s${features.length + 1}`;
    // The front plane looks along -y.
    const [start, end] = plane === "front" ? [-to, -from] : [from, to];
    features.push({ kind: "extrude", id, name: id, operation: "join", profile, start, end, material });
    return id;
  });
  const drawn = (key: string, make: (id: string) => Pick<PartModel3["sketches"][number], "points" | "entities"> & { readonly holes: number }, plane: Plane): string => {
    let id = known.get(key);
    if (id) return id;
    id = `o${known.size + 1}`;
    known.set(key, id);
    const { points, entities, holes } = make(id);
    sketches.push({ id, name: id, plane: PLANES[plane], points, entities, constraints: points.map(({ id: point, u, v }) => ({ kind: "fix" as const, point, u, v })) });
    const outer = entities.slice(0, entities.length - holes).map((e) => e.id);
    profiles.push({ id: `${id}_p`, name: id, sketch: id, outer: { edges: outer }, ...(holes ? { holes: entities.slice(-holes).map((e) => ({ edges: [e.id] })) } : {}) });
    return id;
  };

  const kit = {
    /** Four corners in a view, from one depth to another. Plan is x, y. Side is y, z. Front is x, z. */
    quad(plane: Plane, corners: Quad, spans: readonly Span[], material: string): string[] {
      const at = corners.map(([u, v]) => [tenth(u), tenth(v)] as const);
      const id = drawn(`${plane}${JSON.stringify(at)}`, (o) => ({
        holes: 0, points: at.map(([u, v], i) => ({ id: `${o}_${i}`, u, v })),
        entities: at.map((_, i) => ({ kind: "line" as const, id: `${o}_l${i}`, a: `${o}_${i}`, b: `${o}_${(i + 1) % 4}` })),
      }), plane);
      return extrude(plane, `${id}_p`, spans, material);
    },
    rect(plane: Plane, [u0, v0, u1, v1]: readonly [number, number, number, number], spans: readonly Span[], material: string): string[] {
      return kit.quad(plane, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], spans, material);
    },
    /** A straight bar between two points of a view, this thick across it. */
    bar(plane: Plane, [u0, v0]: Uv, [u1, v1]: Uv, thick: number, spans: readonly Span[], material: string): string[] {
      const long = Math.hypot(u1 - u0, v1 - v0), a = (-(v1 - v0) / long) * thick / 2, b = ((u1 - u0) / long) * thick / 2;
      return kit.quad(plane, [[u0 - a, v0 - b], [u1 - a, v1 - b], [u1 + a, v1 + b], [u0 + a, v0 + b]], spans, material);
    },
    /** A disc square to the view, with a ring of `holes` round holes in it. Moves reads it as filled. */
    disc(plane: Plane, [u, v]: Uv, radius: number, spans: readonly Span[], material: string, holes?: { readonly count: number; readonly at: number; readonly radius: number }): string[] {
      const round = holes ? Array.from({ length: holes.count }, (_, i) => [u + holes.at * Math.cos((i * 2 * Math.PI) / holes.count), v + holes.at * Math.sin((i * 2 * Math.PI) / holes.count)] as const) : [];
      const id = drawn(`${plane}${JSON.stringify([tenth(u), tenth(v), radius, holes])}`, (o) => ({
        holes: round.length, points: [[u, v] as const, ...round].map(([cu, cv], i) => ({ id: `${o}_c${i}`, u: tenth(cu), v: tenth(cv) })),
        entities: [radius, ...round.map(() => holes?.radius ?? 0)].map((r, i) => ({ kind: "circle" as const, id: `${o}_e${i}`, center: `${o}_c${i}`, radius: r })),
      }), plane);
      return extrude(plane, `${id}_p`, spans, material);
    },
    /** A body on another, turning about or sliding along an axis through a point by a formula of the part's parameters. */
    hang(id: string, name: string, parent: string, own: readonly string[], kind: "revolute" | "prismatic", along: "x" | "y" | "z", [x, y, z]: readonly [number, number, number], formula: string): void {
      bodies.push({ id, name, features: [...own] });
      joints.push({ kind, id: `${id}_joint`, name, parent, child: id, axis: { at: { x, y, z }, along }, value: { formula } });
    },
    /** A body that goes wherever another does. A long thing in short bodies keeps the walk's boxes round it small. */
    fix(id: string, name: string, parent: string, own: readonly string[]): void {
      bodies.push({ id, name, features: [...own] });
      joints.push({ kind: "fixed", id: `${id}_joint`, name, parent, child: id });
    },
    /** What people call solids that no body lists. */
    call(name: string, own: readonly string[]): void {
      for (const f of features) if (own.includes(f.id)) f.name = name;
    },
    /** Two bodies that share a pin, which the kernel checks in every pose. */
    pinned(id: string, name: string, body: string, [x, y, z]: readonly [number, number, number], other: string, [u, v, w]: readonly [number, number, number]): void {
      closures.push({ kind: "coincident", id, name, a: { body, at: { x, y, z } }, b: { body: other, at: { x: u, y: v, z: w } } });
    },
    model: (id: string): PartModel3 => ({ schema: 3, id, referencePlanes: [], symbols: [], planDisplay: "model", types: [], sketches, profiles, features, bodies, joints, closures }),
  };
  return kit;
}

/** The track: ten shoes would go once round a drum of this radius, so half of one carries five. */
const DRUM = { radius: 450, z: 480 } as const;
const PITCH = (2 * Math.PI * DRUM.radius) / 10;
/** Shoes along the floor, and along the top. */
const FLAT = 14;
const RUN = FLAT * PITCH;
const TRACK = { x: 1650, half: 380, out: 350 } as const;

/** Where the boom turns, and its own points measured from there with it lying level: along it and up from its middle. */
const PIN = { y: 1150, z: 1650 } as const;
export const CRANE_BOOM = { min: 25, max: 74, start: 60 } as const;
const TIP = { along: 18_300, up: -520 } as const;
const STAY = { along: 17_500, up: 330 } as const;
/** The top of the gantry, from the boom's pin. */
const GANTRY = { back: 3500, up: 3300 } as const;
/** Sheave to block with the hook all the way up, and from there to the underside of the load. */
const HANG = { block: 2600, load: 3330 } as const;
const HOIST = 13_500;
/** The falls and the boom's lines are drawn in lengths that slide past each other, since no solid may stretch. */
const LENGTHS = 6;
const PENDANT = 12_800, LINE = 2800;

/** Tracks, frames and rollers, on what slides out sideways. */
function tracks({ rect, disc, quad, hang }: ReturnType<typeof workshop>) {
  const shoe = (turn: number, y: number, z: number, side: -1 | 1, crown = 474): string[] => {
    const t = turn / DEG;
    // `along` the ground and `out` from the drum's axle, turned about it.
    const at = (along: number, out: number): Uv => [y + along * Math.cos(t) + out * Math.sin(t), z - out * Math.cos(t) + along * Math.sin(t)];
    return quad("side", [at(-134, 420), at(-72, crown), at(72, crown), at(134, 420)], [[side * TRACK.x - TRACK.half, side * TRACK.x + TRACK.half]], CHARCOAL);
  };
  // Shoes are all alike, so going one pitch and starting again looks like going on for ever.
  const roll = `-rolled / ${DRUM.radius} * ${DEG}`;
  for (const [k, side] of SIDES) {
    const name = `${k === "left" ? "Left" : "Right"} track`, x = side * TRACK.x;
    const span = (half: number): Span[] => [[x - half, x + half]];
    const outer = (from: number, to: number): Span[] => [side < 0 ? [x - to, x - from] : [x + from, x + to]];
    const holes = { count: 5, at: 235, radius: 62 };
    hang(`track_${k}`, name, "ground", [
      ...rect("side", [-1580, 250, 1580, 690], span(210), PAINT),
      ...rect("side", [-1380, 690, 1380, 730], span(150), CHARCOAL),
      ...[-2, -1, 0, 1, 2].flatMap((i) => disc("side", [i * 660, 155], 95, span(250), STEEL)),
      // The drive at the back, and the idler's yoke at the front. Nothing round may stick out past the shoes: Moves lets a round thing stop nothing.
      ...disc("side", [-RUN / 2, DRUM.z], 215, outer(200, 340), PAINT),
      ...disc("side", [-RUN / 2, DRUM.z], 120, outer(340, 372), CHARCOAL),
      ...rect("side", [1580, 410, RUN / 2 + 90, 550], [...outer(215, 290), ...outer(-290, -215)], PAINT),
      ...disc("side", [RUN / 2, DRUM.z], 90, outer(290, 372), STEEL),
      ...rect("side", [-420, 730, 420, 760], outer(150, 400), STEEL),
    ], "prismatic", "x", [0, 0, 0], `${side} * spread`);
    // Under the frame a shoe lies still on the floor while the crane goes over it. On top one goes ahead twice as fast.
    hang(`shoes_low_${k}`, name, `track_${k}`, Array.from({ length: FLAT }, (_, i) => shoe(0, RUN / 2 - i * PITCH, DRUM.z, side, 480)).flat(), "prismatic", "y", [0, 0, 0], "-rolled");
    hang(`shoes_high_${k}`, name, `track_${k}`, Array.from({ length: FLAT }, (_, i) => shoe(180, -RUN / 2 + i * PITCH, DRUM.z, side)).flat(), "prismatic", "y", [0, 0, 0], "rolled");
    hang(`shoes_back_${k}`, name, `track_${k}`, [...[0, 1, 2, 3, 4].flatMap((i) => shoe(-36 * i, -RUN / 2, DRUM.z, side)), ...disc("side", [-RUN / 2, DRUM.z], 405, span(200), STEEL, { ...holes, count: 10 })], "revolute", "x", [0, -RUN / 2, DRUM.z], roll);
    hang(`shoes_front_${k}`, name, `track_${k}`, [...[0, 1, 2, 3, 4].flatMap((i) => shoe(180 - 36 * i, RUN / 2, DRUM.z, side)), ...disc("side", [RUN / 2, DRUM.z], 405, span(200), STEEL, { ...holes, count: 10 })], "revolute", "x", [0, RUN / 2, DRUM.z], roll);
  }
}

/** The driver's place on the right, all glass from the waist up. */
export const CRANE_SEAT = { x: 1205, y: 950, z: 1790 } as const;
const LEVER = { y: 1610, z: 1330 } as const;

function cab({ rect, quad, disc, hang, fix }: ReturnType<typeof workshop>): void {
  const [IN, OUT] = [760, 1650], walls: Span[] = [[IN, IN + 30], [OUT - 30, OUT]], { x, y, z } = CRANE_SEAT;
  for (const [k, side] of SIDES) {
    // A lever for each track. To go left the left one comes back and the right one goes forward.
    hang(`lever_${k}`, "Travel lever", "house", [...rect("side", [LEVER.y - 14, LEVER.z, LEVER.y + 14, 2060], [[x + side * 95 - 14, x + side * 95 + 14]], STEEL), ...rect("side", [LEVER.y - 20, 1960, LEVER.y + 20, 2090], [[x + side * 95 - 20, x + side * 95 + 20]], BLACK)],
      "revolute", "x", [0, LEVER.y, LEVER.z], `${side} * -14 * steer`);
  }
  fix("cab", "Cab", "house", [
    ...rect("side", [330, 1190, 2110, 1300], [[IN - 40, OUT + 20]], CHARCOAL),
    ...quad("side", [[350, 1300], [2060, 1300], [2160, 1860], [350, 1860]], walls, PAINT),
    ...rect("side", [350, 1300, 400, 2900], [[IN + 30, OUT - 30]], PAINT),
    ...quad("side", [[2030, 1300], [2060, 1300], [2160, 1860], [2130, 1860]], [[IN + 30, OUT - 30]], PAINT),
    // Posts, a door post and the glass between them.
    ...rect("side", [350, 1860, 420, 2900], walls, PAINT),
    ...quad("side", [[2100, 1860], [2160, 1860], [2010, 2900], [1950, 2900]], walls, PAINT),
    ...rect("side", [1190, 1860, 1240, 2900], walls, PAINT),
    ...quad("side", [[420, 1860], [2100, 1860], [1950, 2900], [420, 2900]], [[IN + 10, IN + 18], [OUT - 18, OUT - 10]], GLASS),
    ...quad("side", [[2142, 1860], [2150, 1860], [2000, 2900], [1992, 2900]], [[IN + 30, OUT - 30]], GLASS),
    ...rect("side", [310, 2900, 2130, 2980], [[IN - 25, OUT + 25]], CREAM),
    ...rect("side", [900, 1980, 1080, 2010], [[OUT, OUT + 28]], BLACK),
    ...disc("front", [IN + 90, 3050], 65, [[2010, 2110]], LAMP), ...disc("front", [OUT - 90, 3050], 65, [[2010, 2110]], LAMP),
    // A grab rail by the door.
    ...rect("side", [445, 1500, 470, 2300], [[OUT + 40, OUT + 65]], STEEL),
    // Inside: a seat on its base, an armrest each side with a stick on it, and a screen.
    ...rect("side", [y - 200, 1300, y + 200, 1640], [[x - 190, x + 190]], CHARCOAL),
    ...rect("side", [y - 250, 1640, y + 250, z], [[x - 250, x + 250]], SEAT),
    ...quad("side", [[y - 250, z], [y - 130, z], [y - 210, 2430], [y - 330, 2430]], [[x - 235, x + 235]], SEAT),
    ...rect("side", [y - 160, 1930, y + 300, 1990], [[x - 355, x - 265], [x + 265, x + 355]], BLACK),
    ...rect("side", [y + 230, 1990, y + 262, 2130], [[x - 326, x - 294], [x + 294, x + 326]], CHARCOAL),
    ...rect("side", [1880, 1300, 1910, 2010], [[IN + 50, IN + 190]], BLACK),
  ]);
}

/** What turns on the tracks: the deck, the engine house, the counterweight, the drums, the gantry and the cab. */
function house(shop: ReturnType<typeof workshop>) {
  const { rect, quad, bar, disc, hang, fix } = shop;
  const backY = -4350;
  hang("house", "Crane house", "ground", [
    ...disc("plan", [0, 0], 760, [[1120, 1190]], STEEL),
    ...rect("side", [-3330, 1190, 1450, 1400], [[-1400, 1400]], CHARCOAL),
    ...rect("side", [-3050, 1400, -950, 2700], [[-1300, 1300]], PAINT),
    ...rect("side", [-3090, 2700, -910, 2760], [[-1330, 1330]], CHARCOAL),
    ...rect("side", [-3050, 2430, -950, 2570], both(1300, 1306), CREAM),
    // Doors and the grilles in them.
    ...[-2970, -1960].flatMap((y) => rect("side", [y, 1470, y + 930, 2380], both(1300, 1312), "#d99512")),
    ...SIDES.flatMap(([, s]) => rect("plan", s < 0 ? [-1322, -2880, -1312, -2180] : [1312, -2880, 1322, -2180], Array.from({ length: 5 }, (_, i): Span => [1560 + i * 150, 1640 + i * 150]), BLACK)),
    // The silencer and its pipe, and rails round the roof.
    ...disc("side", [-2350, 2900], 130, [[350, 1050]], CHARCOAL), ...disc("plan", [930, -2350], 55, [[3000, 3480]], STEEL),
    ...[-3040, -2010, -980].flatMap((y) => rect("side", [y - 16, 2760, y + 16, 3760], both(1270, 1302), CREAM)),
    ...rect("side", [-3056, 3728, -964, 3760], both(1270, 1302), CREAM),
    ...rect("front", [-1270, 3728, 1270, 3760], [[-3056, -3024]], CREAM),
    // The gantry the boom hangs from, its legs forward and its ties back.
    ...bar("side", [250, 1400], [PIN.y - GANTRY.back, PIN.z + GANTRY.up], 150, both(960, 1060), PAINT),
    ...bar("side", [-3180, 1400], [PIN.y - GANTRY.back, PIN.z + GANTRY.up], 110, both(1065, 1125), PAINT),
    ...disc("side", [PIN.y - GANTRY.back, PIN.z + GANTRY.up], 70, [[-1125, 1125]], STEEL),
    ...disc("side", [PIN.y - GANTRY.back, PIN.z + GANTRY.up], 230, [[-330, -290], [-270, -230], [230, 270], [290, 330]], CHARCOAL),
    // Stands for the drums, and the ears the boom's pin goes through.
    ...quad("side", [[-820, 1400], [40, 1400], [-250, 2030], [-560, 2030]], both(640, 690), CHARCOAL),
    ...quad("side", [[130, 1400], [830, 1400], [610, 1900], [350, 1900]], both(560, 610), CHARCOAL),
    ...quad("side", [[PIN.y - 260, 1400], [PIN.y + 260, 1400], [PIN.y + 110, PIN.z + 130], [PIN.y - 110, PIN.z + 130]], [...both(470, 520), ...both(610, 660)], PAINT),
    ...disc("side", [PIN.y, PIN.z], 62, both(450, 690), STEEL),
    // The boom can't go over backward past these.
    ...bar("side", [420, 1400], [170, 3080], 100, both(700, 760), CHARCOAL), ...rect("side", [95, 3060, 245, 3110], both(690, 770), BLACK),
  ], "revolute", "z", [0, 0, 0], "slew");
  // These go round with it. Each is a body, so that the walk's box round it is no wider than it is and people read which one met something.
  fix("walkway", "Walkway", "house", [
    ...rect("side", [-3050, 1340, 1300, 1380], [[-1900, -1400]], STEEL),
    ...rect("front", [-1890, 1060, -1855, 1340], [[-250, -215], [215, 250]], STEEL),
    ...rect("plan", [-1890, -215, -1855, 215], [[1060, 1090]], STEEL),
  ]);
  fix("weight", "Counterweight", "house", [
    // Six slabs, and their stripes.
    ...rect("plan", [-1500, backY, 1500, -3330], Array.from({ length: 6 }, (_, i): Span => [1190 + i * 290, 1470 + i * 290]), CHARCOAL),
    ...[-900, 0, 900].flatMap((x) => quad("front", [[x - 330, 1490], [x + 30, 1490], [x + 330, 1750], [x - 30, 1750]], [[backY - 8, backY]], PAINT)),
  ]);
  cab(shop);
  const drum = (id: string, name: string, y: number, z: number, radius: number, flange: number, half: number, formula: string) => hang(id, name, "house", [
    ...disc("side", [y, z], radius, [[-half, half]], ROPE),
    ...disc("side", [y, z], flange, both(half, half + 35), STEEL, { count: 6, at: (radius + flange) / 2 - 20, radius: 38 }),
  ], "revolute", "x", [0, y, z], formula);
  // Four falls, so the drum takes in four times what the hook goes up.
  drum("hoist_drum", "Hoist drum", -405, 1870, 300, 440, 560, `-4 * lowered / 300 * ${DEG}`);
  drum("boom_drum", "Boom drum", 480, 1770, 210, 330, 480, `-6 * paid_out / 210 * ${DEG}`);
}

/** Five sections of lattice, their chords in four corners, laced on all sides, and the head with its sheaves. */
function boom({ rect, quad, bar, disc, hang, fix }: ReturnType<typeof workshop>) {
  const WIDE = 480, CHORD = 90, LACE = 50;
  const joints = [0, 3300, 6800, 10_300, 13_800, 17_900];
  /** Half its depth, to the middle of a chord. */
  const deep = (s: number) => (s < 3300 ? 130 + (s / 3300) * 370 : s > 13_800 ? 500 - ((s - 13_800) / 4100) * 220 : 500);
  const at = (s: number, h: number): Uv => [PIN.y + s, PIN.z + h];
  /** The hoist line, over the top of it to the head. */
  const line = (s: number) => (s < 13_800 ? 600 + ((13_800 - s) / 13_800) * 60 : 600 - ((s - 13_800) / 4100) * 210);
  const chords = both(WIDE - CHORD / 2, WIDE + CHORD / 2), faces = both(WIDE - LACE / 2, WIDE + LACE / 2);
  for (let n = 0; n < 5; n++) {
    const from = joints[n] ?? 0, to = joints[n + 1] ?? 0, even = n > 0 && n < 4, bays = n === 4 ? 4 : 3;
    const node = (i: number) => from + ((to - from) * i) / bays;
    const own = [
      ...[1, -1].flatMap((h) => bar("side", at(from, h * deep(from)), at(to, h * deep(to)), CHORD, chords, PAINT)),
      // Up one bay and down the next.
      ...Array.from({ length: bays }, (_, i) => bar("side", at(node(i), (i % 2 ? 1 : -1) * deep(node(i))), at(node(i + 1), (i % 2 ? -1 : 1) * deep(node(i + 1))), LACE, faces, PAINT)).flat(),
      ...bar("side", at(from, line(from)), at(to, line(to)), 28, [[-14, 14]], ROPE),
    ];
    if (even) {
      own.push(
        ...Array.from({ length: bays }, (_, i) => bar("plan", [i % 2 ? WIDE : -WIDE, PIN.y + node(i)], [i % 2 ? -WIDE : WIDE, PIN.y + node(i + 1)], LACE, [1, -1].map((h): Span => [PIN.z + h * 500 - LACE / 2, PIN.z + h * 500 + LACE / 2]), PAINT)).flat(),
      );
    } else for (const i of n === 0 ? [1, 2] : [0, 2, 3]) {
      for (const h of [1, -1]) own.push(...rect("side", [PIN.y + node(i) - LACE / 2, PIN.z + h * deep(node(i)) - LACE / 2, PIN.y + node(i) + LACE / 2, PIN.z + h * deep(node(i)) + LACE / 2], [[-WIDE, WIDE]], PAINT));
    }
    if (n === 0) own.push(...quad("side", [at(-100, -90), at(420, -190), at(420, 190), at(-100, 90)], both(530, 600), PAINT));
    if (n === 4) {
      own.push(
        ...quad("side", [at(17_250, 300), at(17_250, -330), at(TIP.along + 130, TIP.up - 130), at(TIP.along + 130, TIP.up + 170)], both(430, 470), PAINT),
        ...disc("side", at(TIP.along, TIP.up), 280, [[-130, -90], [-20, 20], [90, 130]], CHARCOAL), ...disc("side", at(TIP.along, TIP.up), 60, [[-470, 470]], STEEL),
        ...disc("side", at(17_900, 200), 190, [[-20, 20]], CHARCOAL), ...disc("side", at(STAY.along, STAY.up), 50, [[-544, 544]], STEEL),
        ...rect("side", [PIN.y + 17_980, PIN.z + 330, PIN.y + 18_060, PIN.z + 450], [[-40, 40]], RED),
      );
    }
    if (n === 0) hang("boom", "Boom", "house", own, "revolute", "x", [0, PIN.y, PIN.z], "boom_angle");
    else fix(`boom_${n + 1}`, "Boom", "boom", own);
  }
}

/** The lines that hold the boom up: a pendant each side from its head, and the ropes that pull them to the gantry. */
function stays({ bar, disc, rect, hang, pinned }: ReturnType<typeof workshop>) {
  const [headY, headZ] = [PIN.y + STAY.along, PIN.z + STAY.up], [topY, topZ] = [PIN.y - GANTRY.back, PIN.z + GANTRY.up];
  // In three bodies each, end to end: the walk looks round a body by its box, and a long slanting line has a big one.
  for (let i = 0; i < 3; i++) {
    const own = bar("side", [headY - (PENDANT * i) / 3, headZ], [headY - (PENDANT * (i + 1)) / 3, headZ], 44, both(500, 544), STEEL);
    hang(i === 0 ? "pendant" : `pendant_${i + 1}`, "Pendant line", "boom", own, "revolute", "x", [0, headY, headZ], "stay_angle - boom_angle");
  }
  const falls: Span[] = [[-318, -302], [-258, -242], [242, 258], [302, 318]];
  const reach = (id: string, own: readonly string[], share: number) => share === 0 ? hang(id, "Boom line", "house", own, "revolute", "x", [0, topY, topZ], "stay_angle")
    : hang(id, "Boom line", "stay_lines", own, "prismatic", "y", [0, topY, topZ], `${share} * paid_out`);
  const lines = () => bar("side", [topY, topZ], [topY + LINE, topZ], 20, falls, ROPE);
  reach("stay_lines", lines(), 0);
  reach("stay_lines_2", lines(), 0.5);
  reach("bridle", [...lines(), ...disc("side", [topY + LINE, topZ], 170, falls.map(([a, b]): Span => [a - 8, b + 8]), CHARCOAL), ...rect("side", [topY + LINE - 45, topZ - 45, topY + LINE + 45, topZ + 45], [[-580, 580]], PAINT)], 1);
  pinned("bridle_pin", "Bridle to pendants", "bridle", [0, topY + LINE, topZ], "pendant", [0, headY - PENDANT, headZ]);
}

/** Four falls of rope that always hang plumb, the block, the hook and a beam in two slings. */
function hook({ rect, quad, bar, disc, hang }: ReturnType<typeof workshop>) {
  const y = PIN.y + TIP.along, top = PIN.z + TIP.up, block = top - HANG.block;
  const falls = () => [-1, 1].flatMap((s) => rect("side", [y + s * 272 - 12, block, y + s * 272 + 12, top], both(98, 122), ROPE));
  hang("falls", "Hoist rope", "boom", falls(), "revolute", "x", [0, y, top], "-boom_angle");
  for (let i = 1; i <= LENGTHS; i++) hang(`falls_${i + 1}`, "Hoist rope", "falls", falls(), "prismatic", "z", [0, y, top], `-${i} / ${LENGTHS} * lowered`);
  hang("block", "Hook block", "falls", [
    ...disc("side", [y, block], 280, [[-130, -90], [90, 130]], CHARCOAL), ...disc("side", [y, block], 55, [[-180, 180]], STEEL),
    ...quad("side", [[y - 120, block + 190], [y + 120, block + 190], [y + 300, block - 60], [y - 300, block - 60]], [[-180, -140], [-20, 20], [140, 180]], PAINT),
    ...quad("side", [[y - 300, block - 60], [y + 300, block - 60], [y + 170, block - 430], [y - 170, block - 430]], [[-180, -140], [-20, 20], [140, 180]], PAINT),
    ...rect("side", [y - 120, block - 560, y + 120, block - 420], [[-150, 150]], CHARCOAL),
  ], "prismatic", "z", [0, y, top], "-lowered");
  const down = block - 560, eye = down - 330;
  hang("hook", "Hook", "block", [
    ...disc("plan", [0, y], 55, [[down - 130, down]], STEEL),
    ...bar("front", [0, down - 110], [-125, down - 230], 95, [[y - 45, y + 45]], RED), ...bar("front", [-125, down - 200], [-105, down - 380], 95, [[y - 45, y + 45]], RED),
    ...bar("front", [-120, down - 360], [35, down - 430], 100, [[y - 45, y + 45]], RED), ...bar("front", [15, down - 435], [135, down - 300], 80, [[y - 40, y + 40]], RED),
  ], "revolute", "z", [0, y, 0], "load_turned");
  // A 6 m beam, 610 deep: flanges, web, stiffeners at the picks and a plate on each end.
  const under = block - HANG.load, over = under + 610;
  hang("load", "Beam on the hook", "block", [
    ...[-1, 1].flatMap((s) => bar("front", [s * 20, eye - 20], [s * 1500, over + 60], 34, [[y - 17, y + 17]], ROPE)),
    ...rect("side", [y - 60, over - 20, y + 60, over + 90], [[-1545, -1455], [1455, 1545]], STEEL),
    ...rect("side", [y - 115, over - 20, y + 115, over], [[-3000, 3000]], PRIMER), ...rect("side", [y - 115, under, y + 115, under + 20], [[-3000, 3000]], PRIMER),
    ...rect("side", [y - 7, under + 20, y + 7, over - 20], [[-3000, 3000]], PRIMER),
    ...rect("side", [y - 105, under + 20, y + 105, over - 20], [[-1508, -1492], [1492, 1508], [-3000, -2984], [2984, 3000]], PRIMER),
  ], "revolute", "z", [0, y, 0], "load_turned");
}

/** How high the head's sheave is above the floor, millimetres. */
export const craneTipMm = (boomDeg: number): number => PIN.z + TIP.along * Math.sin(boomDeg / DEG) + TIP.up * Math.cos(boomDeg / DEG);
/** How far the hook is out from the middle the crane slews about, millimetres. */
export const craneRadiusMm = (boomDeg: number): number => PIN.y + TIP.along * Math.cos(boomDeg / DEG) - TIP.up * Math.sin(boomDeg / DEG);
/** The underside of the load above the floor. Lowered onto the floor, it stays there and the rope goes slack. */
export const craneLoadMm = (boomDeg: number, hookMm: number): number => Math.max(0, craneTipMm(boomDeg) - HANG.block - HANG.load - (HOIST - hookMm));

export function crawlerCrane(): PartTypeDefinition {
  const shop = workshop();
  const { rect, disc, call, model } = shop;
  tracks(shop);
  // What the tracks slide on, under the slewing ring. No body lists these, so they stay put.
  call("Crane base", [
    ...rect("side", [-1250, 430, 1250, 1000], [[-900, 900]], CHARCOAL), ...disc("plan", [0, 0], 840, [[1000, 1120]], CHARCOAL),
    ...[-900, 900].flatMap((y) => rect("side", [y - 170, 330, y + 170, 610], [[-2000, 2000]], STEEL)),
  ]);
  house(shop);
  boom(shop);
  stays(shop);
  hook(shop);
  const head = { y: `(${STAY.along} * cos(boom_angle) - ${STAY.up} * sin(boom_angle) + ${GANTRY.back})`, z: `(${STAY.along} * sin(boom_angle) + ${STAY.up} * cos(boom_angle) - ${GANTRY.up})` };
  const grip = (side: -1 | 1) => ({ kind: "bar" as const, body: side < 0 ? "lever_left" : "lever_right", at: [CRANE_SEAT.x + side * 95, LEVER.y, 2030] as [number, number, number], out: [0, -1, 0] as [number, number, number], along: [0, 0, 1] as [number, number, number], thicknessMm: 40 });
  return partDefinition("Site machines", {
    typeName: "Crawler crane", category: "generic", typeParams: [], typeValues: {}, connectors: [], geometry: [], symbol: [], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "crawler-crane-1" },
    instanceParams: [
      { name: "hook_up", label: "Hook raised", kind: "length", unit: "mm", min: 0, max: HOIST, default: 6500 },
      { name: "boom_angle", label: "Boom from level", kind: "angle", ...{ min: CRANE_BOOM.min, max: CRANE_BOOM.max, default: CRANE_BOOM.start } },
      { name: "slew", label: "Slewed left", kind: "angle", min: -180, max: 180, default: 0 },
      { name: "load_turned", label: "Load turned left", kind: "angle", min: -90, max: 90, default: 0 },
      { name: "spread", label: "Tracks out, each side", kind: "length", unit: "mm", min: 0, max: TRACK.out, default: 0 },
      { name: "rolled", label: "Distance rolled, within one shoe", kind: "length", unit: "mm", min: 0, max: PITCH, default: 0 },
      { name: "steer", label: "Travel levers, left", kind: "angle", min: -1, max: 1, default: 0 },
      // What follows from the two that hold the load: how far the hook is down, and where the boom's lines lie.
      { name: "lowered", label: "Hook below its highest", kind: "length", unit: "mm", formula: `max(0, min(${HOIST} - hook_up, ${PIN.z - HANG.block - HANG.load} + ${TIP.along} * sin(boom_angle) + ${TIP.up} * cos(boom_angle)))` },
      { name: "stay_angle", label: "Boom lines from level", kind: "angle", formula: `atan2(${head.z}, ${head.y})` },
      { name: "paid_out", label: "Boom line paid out", kind: "length", unit: "mm", formula: `sqrt(${head.z} ^ 2 + ${head.y} ^ 2) - ${PENDANT + LINE}` },
    ],
    model: model("crawler_crane"),
    behaviors: [{
      kind: "drive", name: "Crawler crane", seat: CRANE_SEAT, seatBody: "house", topSpeedMmPerSec: 900, accelerationMmPerSec2: 700, turnDegPerSec: 14, turnsInPlace: true, clearOfItself: true, rolled: "rolled", steered: "steer",
      controls: [
        { name: "Hook", param: "hook_up", perSecond: 900 }, { name: "Boom", param: "boom_angle", perSecond: 4 }, { name: "Slew", param: "slew", perSecond: 12 },
        { name: "Load", param: "load_turned", perSecond: 25 }, { name: "Tracks", param: "spread", perSecond: 90 },
      ],
      grips: { left: grip(-1), right: grip(1) },
    }],
  });
}
