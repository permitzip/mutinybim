import { canonicalJson, resolveStraightSlider, round, savedSliderStatus, sha256HexOf, type ModelState, type PartInstance, type ResolvedSlider, type SavedSliderStatus, type SliderResolution, type StraightSlider } from "@permitzip/bim-kernel";
import { checkResolvedSliderTravel, isMoveAnswerCurrent, type MoveAnswer } from "@permitzip/bim-lint";
import type { ScriptContext } from "./context";
import { moveLinks } from "./move-input";
import { onCompleteWorking, ScriptBuildError } from "./working";

export type SliderCheck =
  | { readonly state: "unresolved"; readonly problem: Extract<SliderResolution, {state:"unresolved"}>["problem"]; readonly answer: null }
  | {
    readonly state: "checked";
    readonly resolution: Extract<SliderResolution, {state:"resolved"}>;
    /** Always a named-pose projection. The child may be parked elsewhere in the saved model. */
    readonly basis: "hypothetical-from-pose";
    readonly relationKey: string;
    readonly answer: MoveAnswer;
  };

export function isSliderCheckCurrent(previous: SliderCheck, next: SliderCheck): boolean {
  return previous.state === "checked" && next.state === "checked" &&
    previous.relationKey === next.relationKey && isMoveAnswerCurrent(previous.answer, next.answer);
}

export interface SavedSliderRead {
  readonly status: SavedSliderStatus;
  readonly basis: { readonly modelId: string; readonly revision: number };
  /** Never project motion from an unresolved or misaligned saved assembly. */
  readonly check: SliderCheck | null;
}

function checkResolved(ctx: ScriptContext, helper: string, model: ModelState, result: ResolvedSlider): SliderCheck {
  const child = model.elements[result.relation.child.partId] as PartInstance;
  const answer = checkResolvedSliderTravel(model, result, moveLinks(ctx, helper));
  // The input is a virtual pose projected from a real revision. Don't let
  // a new manifest, frame, or parked pose borrow an old check's receipt.
  const relationKey = sha256HexOf(canonicalJson([result, child.position, child.offsetMm, child.rotationDeg, child.straightSlider ?? null]));
  return { state: "checked", resolution: result, basis: "hypothetical-from-pose", relationKey, answer };
}

export const workcells = {
  /** Inspect the current recorded parking pose. Aligned describes placement,
   * not physical clearance. Any model revision can stale older evidence. */
  inspectSavedSlide(ctx: ScriptContext, childId: string): SavedSliderStatus {
    return onCompleteWorking(ctx,"workcells.inspectSavedSlide",model=>savedSliderStatus(model,childId));
  },
  /** Check a native persisted relation by child id, without its authoring script. */
  checkSavedSlide(ctx: ScriptContext, childId: string): SavedSliderRead {
    return onCompleteWorking(ctx,"workcells.checkSavedSlide",model=>{
      const status = savedSliderStatus(model,childId);
      return { status, basis:{modelId:model.modelId,revision:Number(model.revision)},
        check:status.state === "aligned" ? checkResolved(ctx,"workcells.checkSavedSlide",model,status.resolution) : null };
    });
  },
  /** Read the two named poses of a freely placed upright child. Frame names are literal. */
  resolveSlide(ctx: ScriptContext, relation: StraightSlider): SliderResolution {
    return onCompleteWorking(ctx, "workcells.resolveSlide", model => resolveStraightSlider(model, relation));
  },
  /** Check the whole projected path, not just the named endpoints.
   * No pose is committed and no authority is granted to move. The parent is
   * still checked as an obstacle; physical attachment contact also counts. */
  checkSlide(ctx: ScriptContext, relation: StraightSlider): SliderCheck {
    return onCompleteWorking(ctx, "workcells.checkSlide", model => {
      const result = resolveStraightSlider(model, relation);
      if (result.state === "unresolved") return { ...result, answer: null };
      return checkResolved(ctx, "workcells.checkSlide", model, result);
    });
  },
  /** Stage ordinary layout edits to park the child at a named pose. This
   * authoring operation does NOT check or perform physical motion. A missing
   * frame returns unresolved and stages no edits. No assembly is stored. */
  placeSlide(ctx: ScriptContext, relation: StraightSlider, at: string): SliderResolution {
    const plan = onCompleteWorking(ctx, "workcells.placeSlide", model => {
      const result = resolveStraightSlider(model, relation);
      if (result.state === "unresolved") return { result };
      const pose = at === result.from.name ? result.from : at === result.to.name ? result.to : null;
      if (!pose) throw new ScriptBuildError(`No named slider pose "${at}"; use "${result.from.name}" or "${result.to.name}".`);
      const child = model.elements[result.relation.child.partId] as PartInstance;
      const [x, y, z] = pose.childOriginMm;
      // The existing layout commands store mm to three decimals and degrees
      // to six. Compare those targets, so parking an already aligned member
      // does not create another model revision just for sub-micron roundoff.
      const delta = { x: round(x) - child.position.x, y: round(y) - child.position.y };
      const dzMm = round(z - result.childLevelElevationMm) - child.offsetMm;
      const rawTurn = ((pose.yawDeg - (child.rotationDeg % 360) + 540) % 360) - 180;
      const angleDeg = round(rawTurn, 6);
      if (![delta.x, delta.y, dzMm, angleDeg].every(Number.isFinite) || Math.abs(dzMm) > 100_000) {
        throw new ScriptBuildError("The named slider pose is outside normal layout command limits.");
      }
      return { result, id: child.id, delta, dzMm, angleDeg };
    });
    if ("id" in plan && plan.id !== undefined) {
      if (plan.angleDeg !== 0) ctx.edit({ type: "rotate_elements", ids: [plan.id], angleDeg: plan.angleDeg });
      if (plan.delta.x !== 0 || plan.delta.y !== 0 || plan.dzMm !== 0) {
        ctx.edit({ type: "move_elements", ids: [plan.id], delta: plan.delta, dzMm: plan.dzMm, disjoin: true });
      }
    }
    return plan.result;
  },
};
