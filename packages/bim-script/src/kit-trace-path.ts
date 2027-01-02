// SPDX-License-Identifier: Apache-2.0
import { traceRunPath, type ModelState, type RunPathPiece, type RunPathTrace } from "@permitzip/bim-kernel";
import type { ScriptContext } from "./context";

export type PathPiece = RunPathPiece;
export type PathTrace = RunPathTrace;

/** An explicit series, in traversal order. The kernel measures it; records are looked up within the script's reads. */
export function tracePath(ctx: ScriptContext, model: ModelState, ids: readonly string[]): PathTrace {
  return traceRunPath(model.elements, ids, (id) => ctx.model.find(id));
}
