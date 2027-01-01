import { ctxFirstKitCalls, KIT_ENTRIES } from "@permitzip/bim-script";

/** The entries the execution program needs after its reference text is removed. */
export function ctxEntriesJson(): string {
  const calls = ctxFirstKitCalls();
  return JSON.stringify(KIT_ENTRIES.filter((entry) => calls.has(entry.name)).map(({ name, signature }) => ({ name, signature })));
}
