import type { MoveAnswer, StraightMove, TurnMove, TurnMoveAnswer } from "@permitzip/bim-moves";
import { measureIn, type Measure } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { onCompleteWorking, onUneditedInput, ScriptBuildError } from "./working";

export type SlideCheckSpec = Omit<StraightMove, "fromMm" | "toMm"> & { from: Measure; to: Measure };
/** A hinged part: angles about an axis through a pivot, both in the part's own frame. Without a pivot it turns about its insertion point. */
export type TurnCheckSpec = Omit<TurnMove, "fromDeg" | "toDeg" | "localPivotMm"> & { from: Measure; to: Measure; localPivot?: readonly [Measure, Measure, Measure] };
export type MoveCheckSpec = SlideCheckSpec | TurnCheckSpec;

const TURN_OPTIONS = knownOptionKeys<TurnCheckSpec>({ partId: true, kind: true, localAxis: true, localPivot: true, from: true, to: true });

/** Left out, the pivot is the insertion point. One given but unreadable, even undefined, must stop the check: the wrong pivot could read clear. */
function pivotMm(spec: TurnCheckSpec): TurnMove["localPivotMm"] {
  if (!("localPivot" in spec)) return [0, 0, 0];
  const pivot = spec.localPivot;
  if (!Array.isArray(pivot) || pivot.length !== 3 || Array.from<Partial<Measure> | null | undefined>(pivot).some(v => v?.kind !== "length" || !Number.isFinite(v.value)))
    throw new ScriptBuildError("Give localPivot as three lengths in checks.move, such as [units.mm(-450), units.mm(0), units.mm(0)]. Leave it out to turn the part about its insertion point.");
  const [x, y, z] = pivot;
  return [measureIn(x, "mm"), measureIn(y, "mm"), measureIn(z, "mm")];
}

export async function move(ctx: ScriptContext, spec: SlideCheckSpec): Promise<MoveAnswer>;
export async function move(ctx: ScriptContext, spec: TurnCheckSpec): Promise<TurnMoveAnswer>;
export async function move(ctx: ScriptContext, spec: MoveCheckSpec): Promise<MoveAnswer | TurnMoveAnswer>;
export async function move(ctx: ScriptContext, spec: MoveCheckSpec): Promise<MoveAnswer | TurnMoveAnswer> {
  const { checkStraightMove, checkTurnMove, linkedMoveBounds } = await import("@permitzip/bim-moves");
  return onCompleteWorking(ctx, "checks.move", model => {
    const links = onUneditedInput(ctx, "checks.move", (_, slice) =>
      linkedMoveBounds(slice?.linkedSources ?? [], slice?.moveLinkInventoryComplete));
    const { partId, localAxis } = spec;
    if (spec.kind !== "turn") return checkStraightMove(model, { partId, kind: spec.kind, localAxis,
      fromMm: measureIn(spec.from, "mm"), toMm: measureIn(spec.to, "mm") }, links);
    assertKnownOptions(spec, TURN_OPTIONS, "checks.move turn");
    if (![spec.from, spec.to].every(v => v?.kind === "angle" && Number.isFinite(v.value))) throw new ScriptBuildError("Give finite from and to angles in checks.move turn.");
    return checkTurnMove(model, { partId, kind: "turn", localAxis, localPivotMm: pivotMm(spec),
      fromDeg: measureIn(spec.from, "deg"), toDeg: measureIn(spec.to, "deg") }, links);
  });
}
