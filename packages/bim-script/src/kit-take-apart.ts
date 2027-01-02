// SPDX-License-Identifier: Apache-2.0
import { copyPlainData, isReadonlyArray, type ModelState } from "@permitzip/bim-kernel";
import type { ApartDirection, FitOrderAnswer, TakeApartAnswer } from "@permitzip/bim-moves";
import { measureIn, type Measure } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { onCompleteWorking, onUneditedInput, ScriptBuildError } from "./working";

export interface TakeApartSpec {
  /** Ids of 1 to 40 placed parts. Everything else stays where it is, and in the way. */
  readonly pieces: readonly string[];
  /** How far past the box round all the pieces one has to get to count as out. 100 mm when left out. Further than that isn't checked. */
  readonly past?: Measure;
}
export interface FitOrderSpec {
  /** First in first. Without a direction, up and both ways along x and y are tried. */
  readonly order: readonly { readonly partId: string; readonly direction?: ApartDirection }[];
  readonly past?: Measure;
}
const APART_OPTIONS = knownOptionKeys<TakeApartSpec>({ pieces: true, past: true });
const ORDER_OPTIONS = knownOptionKeys<FitOrderSpec>({ order: true, past: true });
const PIECE_OPTIONS = knownOptionKeys<FitOrderSpec["order"][number]>({ partId: true, direction: true });

function declared<T extends { readonly past?: Measure }>(spec: T, allowed: ReadonlySet<string>, helper: string, needs: string) {
  const invalid = (): never => { throw new ScriptBuildError(`${helper} takes ${needs}, and past as a length.`); };
  const plain = copyPlainData(spec, invalid, { depth: 6, entries: 1024, characters: 65_536 });
  if (!plain || typeof plain !== "object" || isReadonlyArray(plain)) return invalid();
  assertKnownOptions(plain, allowed, helper);
  if (plain.past === undefined) return { plain, pastMm: undefined };
  if (plain.past?.kind !== "length" || typeof plain.past.value !== "number") return invalid();
  return { plain, pastMm: measureIn(plain.past, "mm") };
}

/** The model as it stood when the question was asked, even if the script edits it while the answer is on its way. */
async function asked<T>(ctx: ScriptContext, helper: string, answer: (moves: typeof import("@permitzip/bim-moves"), model: ModelState, links: ReturnType<typeof import("@permitzip/bim-moves").linkedMoveBounds>) => T): Promise<T> {
  const model = onCompleteWorking(ctx, helper, now => now);
  const moves = await import("@permitzip/bim-moves");
  return answer(moves, model, onUneditedInput(ctx, helper, (_, slice) => moves.linkedMoveBounds(slice?.linkedSources ?? [], slice?.moveLinkInventoryComplete)));
}

/** Finds an order that takes placed parts apart along straight lines, for a person to review. Changes nothing. */
export async function takeApart(ctx: ScriptContext, spec: TakeApartSpec): Promise<TakeApartAnswer> {
  const { plain, pastMm } = declared(spec, APART_OPTIONS, "checks.takeApart", "pieces, a list of part ids");
  return asked(ctx, "checks.takeApart", (moves, model, links) => moves.takeApart(model, { pieces: plain.pieces, ...(pastMm === undefined ? {} : { pastMm }) }, links));
}

/** Whether placed parts could have gone in in this order, each along one straight line. Changes nothing. */
export async function fitOrder(ctx: ScriptContext, spec: FitOrderSpec): Promise<FitOrderAnswer> {
  const { plain, pastMm } = declared(spec, ORDER_OPTIONS, "checks.fitOrder", "order, a list of { partId, direction? }");
  if (isReadonlyArray(plain.order)) for (const step of plain.order) if (step && typeof step === "object") assertKnownOptions(step, PIECE_OPTIONS, "checks.fitOrder order");
  return asked(ctx, "checks.fitOrder", (moves, model, links) => moves.checkFitOrder(model, { order: plain.order, ...(pastMm === undefined ? {} : { pastMm }) }, links));
}
