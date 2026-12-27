/**
 * @jest-environment node
 *
 * A steel end held by a clip, or ending in a frame drawn as parts, was reported as connected to nothing, and a girt
 * along its own wall was measured to that wall's end. Each case that is now quiet has a control beside it that is
 * really unsupported and must still be reported.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, checks, defineScript, equipment, parts, runScript, sliceModel, units, type ClashReport, type ScriptContext } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";

installFirstPartyAddOns();

const { ft, in: inch } = units;
type Pt = readonly [number, number];
type Size = readonly [length: number, thickness: number, height: number];
const RULES = ["struct.steel_connectivity", "struct.beam_end_unsupported"];

/** Everything below is in inches on one level. Findings on the member marked `about`. */
async function ends(about: string, build: (s: ReturnType<typeof stage>) => void): Promise<string[]> {
  const script = defineScript({
    kind: "layout", parameters: {}, reads: { levels: true, all: true },
    run(ctx) {
      build(stage(ctx));
      ctx.report("ends", checks.clashReport(ctx, { scope: "all", onlyRules: RULES, detail: "full", maxFindings: 100 }));
    },
  });
  const model: ModelState = { modelId: "steel-ends", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:steel-ends" }));
  const found = output.report?.find((r) => r.label === "ends")?.value as ClashReport;
  return (found.findings ?? []).filter((f) => f.message.startsWith(`${about}'`) || f.message.startsWith(`${about} `)).map((f) => `${f.severity}: ${f.message}`).sort();
}

function stage(ctx: ScriptContext) {
  const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
  const at = ([x, y]: Pt) => ({ x: inch(x), y: inch(y) });
  const v = (x: number, y: number, z: number) => ({ x: inch(x), y: inch(y), z: inch(z) });
  return {
    ctx, level,
    /** A member whose top is `z` inches up (`z2` at its end), 2 x 8 in. unless said. */
    beam: (mark: string, from: Pt, to: Pt, z: number, { z2 = z, size = [2, 8] as Pt, values = {} as Record<string, string> } = {}) => building.beam(ctx, {
      id: mark, mark, level, from: at(from), to: at(to), startOffset: inch(z), endOffset: inch(z2), classId: "struct.beam_steel", values,
      outline: [[-size[0] / 2, 0], [size[0] / 2, 0], [size[0] / 2, -size[1]], [-size[0] / 2, -size[1]]].map(([x = 0, y = 0]) => ({ x: inch(x), y: inch(y) })),
    }),
    column: (mark: string, x: number, y: number) => building.column(ctx, { id: mark, mark, level, at: at([x, y]), width: inch(8), depth: inch(8), height: ft(20), columnMaterial: "steel" }),
    wall: (id: string, from: Pt, to: Pt, height = 240) => building.wall(ctx, { id, level, from: at(from), to: at(to), thickness: inch(7), height: inch(height) }),
    /** A plate as a framing part, its middle at `x`, `y` and its foot `z` inches up. */
    plate: (id: string, [length, thickness, height]: Size, [x, y]: Pt, z: number, classed = true) => {
      const section: [number, number][] = [[-length / 2, -thickness / 2], [length / 2, -thickness / 2], [length / 2, thickness / 2], [-length / 2, thickness / 2]].map(([a = 0, b = 0]) => [a * 25.4, b * 25.4]);
      ctx.edit({
        type: "save_part_types", label: id, types: [{
          typeId: `test.${id}`,
          definition: {
            familyName: "Plate", typeName: id, category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
            geometry: [parts.pieceAlong(v(0, 0, 0), v(0, 0, height), section)], symbol: [{ kind: "line", from: [-25, 0], to: [25, 0] }], source: { kind: "script", key: "steel-ends" },
          },
        }],
      });
      const placed = equipment.place(ctx, { id, level, type: `test.${id}`, at: at([x, y]), height: inch(z), mark: id });
      if (classed) equipment.setClass(ctx, { parts: [placed.id], classId: "struct.framing_part" });
      return placed.id;
    },
  };
}

const NOTHING = /connects to nothing|no verified support/;

describe("a girt, strut or rod along its own wall", () => {
  /** A 40 ft wall whose line stops 3.5 in. short of each corner. */
  const wall = (s: ReturnType<typeof stage>) => s.wall("W", [3.5, 0], [476.5, 0]);

  it("is measured to the corner column, not to the end of the wall", async () => {
    expect(await ends("GIRT", (s) => {
      wall(s); s.column("C-1", -5, 0); s.column("C-2", 485, 0);
      s.beam("GIRT", [1, 0], [479, 0], 120);
    })).toEqual([]);
  });

  it("names the column it stops short of, past the wall's end and inside the wall", async () => {
    expect(await ends("GIRT", (s) => {
      wall(s); s.column("C-1", -5, 0); s.column("C-2", 489, 0);
      s.beam("GIRT", [1, 0], [479, 0], 120);
    })).toEqual([`error: GIRT's end stops 6" from the face of C-2: its centerline connects to nothing`]);
    // The wall's solid is all round this end. Before, that hid the gap.
    expect(await ends("GIRT", (s) => {
      wall(s); s.column("C-1", -5, 0); s.column("C-2", 485, 0);
      s.beam("GIRT", [1, 0], [460, 0], 120);
    })).toEqual([`error: GIRT's end stops 1'-9" from the face of C-2: its centerline connects to nothing`]);
  });

  it("connects to a column it passes just outside of, by the gap between their solids", async () => {
    // The girt's back is flush with the wall's line, 1 in. outside a column whose centerline is 6 in. in.
    const past = (gap: number) => (s: ReturnType<typeof stage>) => {
      wall(s); s.column("C-1", 5, 5 + gap); s.column("C-2", 475, 5 + gap);
      s.beam("GIRT", [1, 0], [479, 0], 120);
    };
    expect(await ends("GIRT", past(1))).toEqual([]);
    expect(await ends("GIRT", past(3))).toEqual(["end", "start"].map((end) => `error: GIRT's ${end} passes 4" beside C-${end === "end" ? 2 : 1}: its centerline connects to nothing`));
  });

  it("is judged alike beside a column a link names and one it finds, and reports two as rivals in either order", async () => {
    // A 2 in. girt that passes 1.5 in. clear of the side of each 8 in. column.
    const beside = (columns: readonly (readonly [string, number])[], values: Record<string, string> = {}, gap = 1.5) => (s: ReturnType<typeof stage>) => {
      for (const [mark, side] of columns) s.column(mark, 240, side * (5 + gap));
      s.beam("GIRT", [0, 0], [240, 0], 120, { values: { "struct.end_condition_start": "free", ...values } });
    };
    expect(await ends("GIRT", beside([["C-1", 1]]))).toEqual([]);
    expect(await ends("GIRT", beside([["C-1", 1]], { "struct.end_support": "C-1" }))).toEqual([]);
    expect(await ends("GIRT", beside([["C-1", 1]], { "struct.end_support": "C-1" }, 3))).toEqual([expect.stringMatching(/^error: GIRT's end passes 4" beside C-1: /)]);
    for (const columns of [[["C-1", 1], ["C-2", -1]], [["C-2", -1], ["C-1", 1]]] as const) {
      expect(await ends("GIRT", beside(columns))).toEqual([expect.stringMatching(/^warning: GIRT's end .*C-1.*C-2/)]);
      expect(await ends("GIRT", beside(columns, { "struct.end_support": "C-2" }))).toEqual([]);
    }
  });

  it("is an unsupported end, and no error about the wall, where nothing else is near", async () => {
    const both = (mark: string) => ["end", "start"].map((end) => `warning: ${mark} has no verified support at its ${end}. Check for a missing seat, connection or cantilever.`);
    expect(await ends("GIRT", (s) => { wall(s); s.beam("GIRT", [1, 0], [479, 0], 120); })).toEqual(both("GIRT"));
    expect(await ends("ROD", (s) => { wall(s); s.beam("ROD", [60, 10], [300, 10], 12, { z2: 192, size: [1, 1] }); })).toEqual(both("ROD"));
  });

  it("still accepts the wall when a link names it", async () => {
    const linked = (s: ReturnType<typeof stage>) => {
      const w = wall(s);
      s.beam("GIRT", [3.5, 0], [476.5, 0], 120, { values: { "struct.start_support": w, "struct.end_support": w } });
    };
    expect(await ends("GIRT", linked)).toEqual([]);
  });

  it("still takes a wall that carries on from the member's end, that it lies on, or that bears a lintel", async () => {
    // Framed to the end of the next wall, 1 in. clear of it.
    expect(await ends("B", (s) => { s.wall("W-1", [-120, 0], [0, 0]); s.wall("W-2", [240, 0], [360, 0]); s.beam("B", [1, 0], [239, 0], 120); })).toEqual([]);
    // In pockets 8 in. deep.
    expect(await ends("B", (s) => { s.wall("W-1", [-120, 0], [8, 0]); s.wall("W-2", [232, 0], [360, 0]); s.beam("B", [0, 0], [240, 0], 120); })).toEqual([]);
    expect(await ends("B", (s) => { s.wall("W", [0, 0], [240, 0], 112); s.beam("B", [0, 0], [240, 0], 120); })).toEqual([]);
    const lintel = (z: number, to = 248) => (s: ReturnType<typeof stage>) => {
      const w = s.wall("W", [0, 0], [360, 0]);
      building.opening(s.ctx, { wall: w, along: inch(180), width: inch(120), height: inch(84), sill: inch(0) });
      s.beam("B", [112, 0], [to, 0], z);
    };
    expect(await ends("B", lintel(92))).toEqual([]);
    // Too high to be the lintel, and a lintel that ends inside the opening.
    expect(await ends("B", lintel(110))).toEqual(["end", "start"].map((end) => expect.stringContaining(`B has no verified support at its ${end}`)));
    expect(await ends("B", lintel(92, 200))).toEqual(["end", "start"].map((end) => expect.stringContaining(`B has no verified support at its ${end}`)));
    expect(await ends("B", (s) => { s.wall("W-1", [-120, 0], [0, 0]); s.wall("W-2", [246, 0], [360, 0]); s.beam("B", [1, 0], [239, 0], 120); }))
      .toEqual([`error: B's end stops 7" from the face of wall Wall: its centerline connects to nothing`]);
  });
});

describe("what never stands at the same time", () => {
  const existing = (s: ReturnType<typeof stage>, ids: readonly string[], demolished?: string) => building.setPhases(s.ctx, ids, { created: "phase-existing", ...(demolished ? { demolished } : {}) });

  it("carries no frame: a rafter taken down before the post under it goes up", async () => {
    const frame = (post: "phase-existing" | "phase-new") => (s: ReturnType<typeof stage>) => {
      const p = s.plate("POST", [0.5, 24, 91], [600, 0], 0);
      const shim = s.plate("SHIM", [12, 24, 0.5], [600, 0], 91);
      const rafter = s.plate("RAFTER", [0.5, 200, 20], [600, 0], 91.5);
      s.beam("ROD", [400, 0], [600, 0], 20, { z2: 110, size: [1, 1], values: { "struct.end_condition_start": "free" } });
      existing(s, ["ROD", shim]);
      existing(s, [rafter], "phase-new");
      building.setPhases(s.ctx, [p], { created: post });
    };
    expect(await ends("ROD", frame("phase-existing"))).toEqual([]);
    expect(await ends("ROD", frame("phase-new"))).toEqual([expect.stringMatching(NOTHING)]);
  });

  it("joins no members: a clip taken down before the beam it would reach goes up", async () => {
    const clipped = (jamb: "phase-existing" | "phase-new") => (s: ReturnType<typeof stage>) => {
      s.beam("JAMB", [240, -60], [240, 60], 120);
      s.beam("PURLIN", [0, 0], [236.5, 0], 120, { values: { "struct.end_condition_start": "free" } });
      const clip = s.plate("CLIP", [5.5, 0.25, 6], [236.25, 1.125], 113);
      existing(s, ["PURLIN"]);
      existing(s, [clip], "phase-new");
      building.setPhases(s.ctx, ["JAMB"], { created: jamb });
    };
    expect(await ends("PURLIN", clipped("phase-existing"))).toEqual([]);
    expect(await ends("PURLIN", clipped("phase-new"))).toEqual([expect.stringMatching(NOTHING)]);
  });

  it("makes no lintel: an opening filled in before the beam is placed", async () => {
    const lintel = (filled: boolean) => (s: ReturnType<typeof stage>) => {
      const w = s.wall("W", [0, 0], [360, 0]);
      const o = building.opening(s.ctx, { wall: w, along: inch(180), width: inch(120), height: inch(84), sill: inch(0) });
      s.beam("B", [112, 0], [248, 0], 92);
      existing(s, [w]);
      existing(s, [o], filled ? "phase-new" : undefined);
      building.setPhases(s.ctx, ["B"], { created: "phase-new" });
    };
    expect(await ends("B", lintel(false))).toEqual([]);
    expect(await ends("B", lintel(true))).toEqual(["end", "start"].map((end) => expect.stringContaining(`B has no verified support at its ${end}`)));
  });
});

describe("a member held by a clip", () => {
  /** A purlin that stops 2.5 in. from the face of the jamb it frames to, and the clip between them. */
  const cut = (s: ReturnType<typeof stage>, clip: { size?: Size; at?: Pt; classed?: boolean } = {}, values: Record<string, string> = {}) => {
    s.beam("JAMB", [240, -60], [240, 60], 120);
    s.beam("PURLIN", [0, 0], [236.5, 0], 120, { values: { "struct.end_condition_start": "free", ...values } });
    s.plate("CLIP", clip.size ?? [5.5, 0.25, 6], clip.at ?? [236.25, 1.125], 113, clip.classed);
  };
  const GAP = [`error: PURLIN's end stops 2.5" from the face of JAMB: its centerline connects to nothing`];

  it("is connected where the clip touches the member and the jamb", async () => {
    expect(await ends("PURLIN", (s) => cut(s))).toEqual([]);
  });

  it("is still an error where the clip touches nothing, only the purlin, or only the jamb", async () => {
    expect(await ends("PURLIN", (s) => cut(s, { at: [236.25, 1.625] }))).toEqual([expect.stringMatching(NOTHING)]);
    expect(await ends("PURLIN", (s) => cut(s, { size: [4.5, 0.25, 6], at: [235.75, 1.125] }))).toEqual(GAP);
    expect(await ends("PURLIN", (s) => cut(s, { at: [236.5, 1.25] }))).toEqual(GAP);
    expect(await ends("PURLIN", (s) => { s.beam("JAMB", [240, -60], [240, 60], 120); s.beam("PURLIN", [0, 0], [236.5, 0], 120, { values: { "struct.end_condition_start": "free" } }); })).toEqual(GAP);
  });

  it("does not take a near miss, a part nobody classed as framing, or a clip away from the end", async () => {
    // 0.05 in. clear of the purlin's side: a sheet's thickness is not contact.
    expect(await ends("PURLIN", (s) => cut(s, { at: [236.25, 1.175] }))).toEqual(GAP);
    expect(await ends("PURLIN", (s) => cut(s, { classed: false }))).toEqual(GAP);
    expect(await ends("PURLIN", (s) => cut(s, { size: [20, 0.25, 6], at: [218, 1.125] }))).toEqual(GAP);
  });

  it("holds nothing where the clip only joins two loose ends", async () => {
    const corner = (s: ReturnType<typeof stage>) => {
      s.beam("A", [0, 0], [96, 0], 120, { values: { "struct.end_condition_start": "free" } });
      s.beam("B", [100, 1.25], [100, 96], 120, { values: { "struct.end_condition_end": "free" } });
      s.plate("CLIP", [6, 0.25, 6], [97, 1.125], 113);
    };
    expect(await ends("A", corner)).toEqual([expect.stringMatching(NOTHING)]);
    expect(await ends("B", corner)).toEqual([expect.stringMatching(NOTHING)]);
  });

  it("accepts the clip for the support a link names, and no other", async () => {
    const linked = (to: string) => (s: ReturnType<typeof stage>) => {
      s.column("C-9", 260, 0);
      cut(s, {}, { "struct.end_support": to });
    };
    expect(await ends("PURLIN", linked("JAMB"))).toEqual([]);
    expect(await ends("PURLIN", linked("C-9"))).toEqual([expect.stringMatching(/from the face of C-9: its centerline connects to nothing/)]);
  });
});

describe("a member that ends in a frame drawn as parts", () => {
  const rod = (s: ReturnType<typeof stage>, to: number) => {
    s.beam("ROD", [400, 0], [to, 0], 20, { z2: 110, size: [1, 1], values: { "struct.end_condition_start": "free" } });
    // Over the rod's end, and nothing to do with it.
    s.beam("OVER", [602, -60], [602, 60], 124);
  };
  const MISS = [expect.stringMatching(/^error: ROD's end passes .* clear of OVER in height: its centerline connects to nothing/)];

  it("is connected in the web of a frame that stands on its level, a floor or a footing", async () => {
    expect(await ends("ROD", (s) => { s.plate("WEB", [0.5, 24, 240], [600, 0], 0); rod(s, 600); })).toEqual([]);
    // A rafter on a frame column, a base plate under it, 1 in. of grout and the floor.
    const frame = (floor: boolean) => (s: ReturnType<typeof stage>) => {
      if (floor) building.floor(s.ctx, { id: "SLAB", level: s.level, points: [[540, -60], [660, -60], [660, 60], [540, 60]].map(([x = 0, y = 0]) => ({ x: inch(x), y: inch(y) })), thickness: inch(6) });
      s.plate("BASE", [12, 24, 0.5], [600, 0], 1);
      s.plate("COLUMN", [0.5, 24, 90], [600, 0], 1.5);
      s.plate("RAFTER", [0.5, 200, 20], [600, 0], 91.5);
      rod(s, 600);
    };
    expect(await ends("ROD", frame(true))).toEqual([]);
    // The same frame, 3 in. off its level with nothing under it, stands on nothing.
    expect(await ends("ROD", (s) => { s.plate("COLUMN", [0.5, 24, 240], [600, 0], 3); rod(s, 600); })).toEqual(MISS);
  });

  it("is still an error where the rod ends in air, or in a plate that hangs there", async () => {
    expect(await ends("ROD", (s) => { s.plate("WEB", [0.5, 24, 240], [600, 0], 0); rod(s, 596); })).toEqual(MISS);
    expect(await ends("ROD", (s) => { s.plate("GUSSET", [0.5, 24, 24], [600, 0], 96); rod(s, 600); })).toEqual(MISS);
    expect(await ends("ROD", (s) => rod(s, 600))).toEqual(MISS);
  });

  it("is not held by a hanging rafter just because purlins cross it", async () => {
    expect(await ends("ROD", (s) => {
      s.plate("RAFTER", [0.5, 200, 20], [600, 0], 100);
      s.beam("PURLIN", [500, 40], [700, 40], 128);
      rod(s, 600);
    })).toEqual(MISS);
  });
});
