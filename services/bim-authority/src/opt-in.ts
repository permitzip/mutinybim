import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";
import { OPT_IN_ADDONS_ENV, OPT_IN_INVENTORY_FILE, checkOptInList, optInAddOnNames, optInListDrift, optInProbeEntry, readOptInInventory, type OptInAddOn, type OptInProbeEntry, type Pack } from "@permitzip/bim-kernel/packs";

/**
 * The model server's opt-in add-ons (#447): the packages in
 * `MUTINYBIM_OPT_IN_ADDONS`, read and checked at start with the same reader
 * and check as the script runner's build (`@permitzip/bim-kernel/packs`).
 * A listed add-on is available, not on: a served model gets it only by
 * pinning it (`packs.ts`).
 *
 * `MUTINYBIM_OPT_IN_INVENTORY` names the script runner's build folder or its
 * `opt-in-addons.json`. When set, the server compares its list with the
 * runner's and refuses to start on any difference in package, id or version:
 * a script would otherwise run on a model with add-ons the server doesn't
 * have, or the reverse.
 */
export const OPT_IN_INVENTORY_ENV = "MUTINYBIM_OPT_IN_INVENTORY";

export interface OptInDeps {
  /** Loads one listed package (default: a dynamic import from this service). */
  readonly importModule?: (name: string) => Promise<unknown>;
  /** Reads the runner's inventory file (default: the file system). */
  readonly readText?: (path: string) => Promise<string>;
  readonly log?: (line: string) => void;
}

export interface LoadedOptInAddOns {
  /** The listed add-ons, in list order: this server's host list beyond the first-party trades. */
  readonly packs: readonly Pack[];
  readonly carried: readonly OptInAddOn[];
  /** The runner inventory the list was compared with, or null when none was named. */
  readonly comparedWith: string | null;
}

const errorWords = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The inventory file a `MUTINYBIM_OPT_IN_INVENTORY` value names: the file itself, or the runner folder holding it. */
export function inventoryPath(value: string): string {
  return value.endsWith(".json") ? value : join(value, OPT_IN_INVENTORY_FILE);
}

/**
 * Loads and checks the opt-in list, then compares it with the runner's
 * inventory when one is named. Throws a `[config]` error, as the server's
 * other start-up checks do, so a wrong list stops the server before it serves.
 */
export async function loadOptInAddOns(env: Readonly<Record<string, string | undefined>>, deps: OptInDeps = {}): Promise<LoadedOptInAddOns> {
  const importModule = deps.importModule ?? ((name: string) => import(name) as Promise<unknown>);
  const readText = deps.readText ?? ((path: string) => readFile(path, "utf8"));
  const log = deps.log ?? ((line: string) => console.log(line));
  let names: readonly string[];
  try {
    names = optInAddOnNames(env);
  } catch (err: unknown) {
    throw new Error(`[config] ${errorWords(err)}`);
  }
  const entries: OptInProbeEntry[] = [];
  const loaded = new Map<string, Pack>();
  for (const name of names) {
    try {
      const exports = await importModule(name);
      const entry = optInProbeEntry(name, exports);
      entries.push(entry);
      if (entry.hasPack) loaded.set(name, (exports as { addOnPack: Pack }).addOnPack);
    } catch (err: unknown) {
      entries.push({ package: name, loadError: errorWords(err) });
    }
  }
  const { carried, problems } = checkOptInList({ firstPartyIds: FIRST_PARTY_ADDONS.map((p) => p.manifest.id), entries });
  if (problems.length > 0) throw new Error(`[config] the model server's opt-in add-on list (${OPT_IN_ADDONS_ENV}) is wrong: ${problems.join("; ")}`);
  const packs = carried.map((a) => loaded.get(a.package) as Pack);

  const named = env[OPT_IN_INVENTORY_ENV]?.trim();
  if (!named) {
    if (carried.length > 0) log(`[bim-authority] opt-in add-ons not compared with a script runner: set ${OPT_IN_INVENTORY_ENV} to the runner's build folder to check them`);
    return { packs, carried, comparedWith: null };
  }
  const file = inventoryPath(named);
  let theirs: readonly OptInAddOn[];
  try {
    theirs = readOptInInventory(await readText(file));
  } catch (err: unknown) {
    throw new Error(`[config] ${OPT_IN_INVENTORY_ENV} names ${file}, which can't be read as the script runner's opt-in list (${errorWords(err)})`);
  }
  const drift = optInListDrift(carried, theirs, { mine: "the model server", theirs: "the script runner" });
  if (drift.length > 0) throw new Error(`[config] the model server's opt-in add-ons don't match the script runner's (${file}): ${drift.join("; ")}. Build both from the same ${OPT_IN_ADDONS_ENV}.`);
  return { packs, carried, comparedWith: file };
}
