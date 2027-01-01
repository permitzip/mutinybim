import { KIT_NAMESPACES } from "./kit-ctx-registry";
import { KIT_ENTRIES } from "./reference";

/** Eager hosts own the namespace objects. The sealed runner receives just their signatures. */
export function guardEntries() {
  return KIT_ENTRIES.filter(entry => Object.hasOwn(KIT_NAMESPACES, entry.name.split(".")[0] ?? ""));
}
