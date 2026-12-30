import { asElementId, collectRunElements, ownLineCode, RUN_LINE_CODE_KEY, runLineCode, systemLineCode } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import type { RouteHandle } from "./kit-routes";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { onWorking } from "./working";

export interface LineCodeSpec {
  /** Straight pieces, by id. */
  readonly segments?: readonly string[];
  /** A run this script drew. */
  readonly handle?: RouteHandle;
  /** The connected run holding this piece; branches off it are left alone. */
  readonly run?: string;
  /** Up to 12 characters. `null`: the system's code again. `""`: print none. */
  readonly lineCode: string | null;
}

export interface LineCodeReadout {
  /** What drawings print, or null for no code. */
  readonly printed: string | null;
  /** The piece's own code: null when it has none, "" when it prints none. */
  readonly own: string | null;
  readonly systemCode: string | null;
  readonly systemId: string;
  readonly systemName: string;
  readonly systemKind: string;
}

const KEYS = knownOptionKeys<LineCodeSpec>({ segments: true, handle: true, run: true, lineCode: true });

export function setLineCode(ctx: ScriptContext, spec: LineCodeSpec): readonly string[] {
  assertKnownOptions(spec, KEYS, "routes.setLineCode");
  const { segments, handle, run } = spec;
  if ([segments, handle, run].filter((v) => v !== undefined).length !== 1) throw new ScriptRunError("routes.setLineCode takes one of `segments`, `handle` or `run`.");
  if (spec.lineCode === undefined) throw new ScriptRunError("Give `lineCode`: the text to print, null for the system's code, or \"\" to print none.");
  const ids = segments ?? onWorking(ctx, "routes.setLineCode", (m) => {
    const found = collectRunElements(m.elements, { ...(run !== undefined ? { segmentId: asElementId(run) } : { prefix: handle?.prefix ?? "" }), includeSubBranches: false }).segmentIds;
    if (run === undefined) return found;
    // A vent that goes on from a drain is joined to it but isn't the same run.
    const from = ctx.model.get(run);
    if (from.kind !== "run_segment") throw new ScriptRunError(`${run} isn't a straight piece of a run.`);
    return found.filter((id) => { const s = m.elements[id]; return s?.kind === "run_segment" && s.systemId === from.systemId; });
  });
  if (ids.length === 0) throw new ScriptRunError("routes.setLineCode found no straight pieces. Make sure `run_segment` and `run_fitting` are in `reads.kinds`.");
  ctx.edit({ type: "set_element_values", elementIds: [...ids], values: { [RUN_LINE_CODE_KEY]: spec.lineCode } });
  return ids;
}

export function readLineCode(ctx: ScriptContext, segmentId: string): LineCodeReadout {
  return onWorking(ctx, "routes.lineCode", (m) => {
    const el = ctx.model.get(segmentId);
    if (el.kind !== "run_segment") throw new ScriptRunError(`${segmentId} isn't a straight piece of a run.`);
    const system = m.elements[el.systemId];
    if (system?.kind !== "mep_system") throw new ScriptRunError(`Read mep_system to see what ${segmentId} prints.`);
    return {
      printed: runLineCode(m.elements, el) ?? null,
      own: ownLineCode(el) ?? null,
      systemCode: systemLineCode(m.elements, el.systemId) ?? null,
      systemId: system.id,
      systemName: system.name,
      systemKind: system.systemKind,
    };
  });
}
