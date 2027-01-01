import { units } from "./define";
import { acoustics } from "./kit-acoustics";
import { anchorage } from "./kit-anchorage";
import { pullRequests } from "./kit-pull-requests";
import { branches } from "./kit-branches";
import { barriers } from "./kit-barriers";
import { building, equipment } from "./kit-building";
import { checks } from "./kit-checks";
import { civil } from "./kit-civil";
import { controls } from "./kit-controls";
import { cost } from "./kit-cost";
import { documents } from "./kit-documents";
import { drafting } from "./kit-drafting";
import { electrical } from "./kit-electrical";
import { fireAlarm } from "./kit-fire-alarm";
import { ifc } from "./kit-ifc";
import { markups } from "./kit-markups";
import { mechanical } from "./kit-mechanical";
import { automation } from "./kit-automation";
import { parts } from "./kit-parts";
import { plumbing } from "./kit-plumbing";
import { rendering } from "./kit-rendering";
import { routes } from "./kit-routes";
import { schedule } from "./kit-schedule";
import { sequence } from "./kit-sequence";
import { effects } from "./kit-effects";
import { sightlines } from "./kit-sightlines";
import { charts } from "./kit-charts";
import { thermal } from "./kit-thermal";
import { use } from "./kit-use";
import { guardKitNamespace } from "./kit-ctx-guard";

export {
  KIT_NAMESPACE_NAMES,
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

/** The kit's namespaces, as a script imports them from `@permitzip/bim-script`. */
export const KIT_NAMESPACES: Readonly<Record<string, object>> = {
  units,
  routes,
  parts,
  acoustics,
  anchorage,
  barriers,
  building,
  equipment,
  documents,
  charts,
  markups,
  drafting,
  checks,
  cost,
  schedule,
  electrical,
  fireAlarm,
  plumbing,
  mechanical,
  automation,
  controls,
  sequence,
  thermal,
  civil,
  rendering,
  sightlines,
  effects,
  ifc,
  branches,
  pullRequests,
  use,
};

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
