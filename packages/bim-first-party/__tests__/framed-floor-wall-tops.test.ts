/**
 * @jest-environment node
 *
 * `wall-top-structure-gap` under a floor framed by a steel or wood framing set: a 16 ft x 12 ft floor whose thin deck is
 * the only slab, so its bearing walls stop one joist depth short of it. The joists run east at 16 in and rest on both walls.
 */
import type { ModelState } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { structural, units, type ScriptContext } from "@permitzip/bim-script";
import { edit, floor, wall, WALL_TOP } from "../../bim-pack-structural/__tests__/fixtures/steel-deck";

const { in: inch } = units;
const short = (model: ModelState, minGapIn?: number) => withModelStatePacks(model, () => {
  const engine = new LintEngine();
  engine.build(model, []);
  const config = minGapIn === undefined ? DEFAULT_LINT_CONFIG : {
    ...DEFAULT_LINT_CONFIG, rule_overrides: { "wall-top-structure-gap": { params: { min_gap_in: minGapIn } } },
  };
  return engine.check({ config }).filter((f) => f.rule === "wall-top-structure-gap").map((f) => f.elementIds.find((id) => id !== "FL2")).sort();
});
const bearing = (top = WALL_TOP) => (ctx: ScriptContext) => { wall(ctx, "wW", [2.75, 0], [2.75, 144], top); wall(ctx, "wE", [189.25, 0], [189.25, 144], top); };
/** 2x10 joists are 9-1/4 in deep. */
const WOOD_TOP = 120 - 0.75 - 9.25;
const wood = async (walls: (ctx: ScriptContext) => void) => edit(await floor({ holes: [], walls, skipFrame: true }), (ctx) => {
  structural.frameFloor(ctx, { floor: "FL2", id: "WF", joistSize: "2x10", spacing: inch(16), direction: 0, supports: ["wW-1", "wE-1"], headerPlies: 2, trimmerPlies: 2 });
});

describe("wall tops under a framed floor", () => {
  it("leaves walls that carry steel joists alone, and reports them once the framing is gone", async () => {
    expect(short(await floor({ holes: [] }))).toEqual([]);
    expect(short(await floor({ holes: [], skipFrame: true }))).toEqual(["wE-1", "wW-1"]);
  });

  it("does the same for wood joists", async () => {
    expect(short(await wood(bearing(WOOD_TOP)))).toEqual([]);
    expect(short(await floor({ holes: [], walls: bearing(WOOD_TOP), skipFrame: true }))).toEqual(["wE-1", "wW-1"]);
  });

  it("still reports a partition between two joists that nothing rests on", async () => {
    // Joists stand at 32 and 48 in; the partition runs the same way at 40.
    const partition = (ctx: ScriptContext) => { bearing()(ctx); wall(ctx, "wP", [36, 40], [156, 40]); };
    expect(short(await floor({ holes: [], walls: partition }))).toEqual(["wP-1"]);
  });

  it("still reports bearing walls that stop an inch below their joists", async () => {
    expect(short(await floor({ holes: [], walls: bearing(WALL_TOP - 1) }))).toEqual(["wE-1", "wW-1"]);
  });

  it("honors a fit allowance smaller than a millimeter where joists meet a wall", async () => {
    const below = await floor({ holes: [], walls: bearing(WALL_TOP - 0.02) });
    expect(short(below, 0.01)).toEqual(["wE-1", "wW-1"]);
    expect(short(below, 0.02)).toEqual([]);
    expect(short(await floor({ holes: [] }), 0)).toEqual([]);
  });
});
