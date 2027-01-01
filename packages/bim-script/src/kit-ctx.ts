import { KIT_NAMESPACES } from "./kit-ctx-registry";
import { guardKitNamespace } from "./kit-ctx-guard";

export { KIT_NAMESPACES };
export {
  ctxFirstCallWords,
  ctxFirstKitCalls,
  guardKitNamespace,
  missingCtxMessage,
  signatureParams,
  type CtxFirstKitCall,
} from "./kit-ctx-guard";

/**
 * The script context as a kit call's first argument, in one place for every
 * namespace. A namespace function the reference declares as
 * `name(ctx: ScriptContext, ...)` takes the running script's `ctx` first;
 * the bound forms (`rendering(ctx).setSiteContext(spec)`) don't. A call that
 * leaves `ctx` out hands its spec to the ctx slot and used to stop with words
 * about the spec ("spec must be an object") or, for a read, to run quietly.
 * `lint.ts` says it from the source before a run; `guardKitNamespaces` says it
 * in the run, with the call written out.
 */

/**
 * Wraps every ctx-first namespace function so a call without the script
 * context stops with words that say so (`missingCtxMessage`), before the
 * function reads its spec. In place, once; the kit's index calls it, so
 * every script gets it (the sealed runner wraps each namespace lazily on
 * first access via `guardKitNamespace`).
 */
export function guardKitNamespaces(): void {
  for (const [name, ns] of Object.entries(KIT_NAMESPACES)) {
    guardKitNamespace(name, ns);
  }
}
