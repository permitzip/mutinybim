/**
 * The opt-in add-on list a host reads at start-up (#447): package names in
 * `MUTINYBIM_OPT_IN_ADDONS`, separated by commas. Each package exports its
 * add-on as `addOnPack`. The script runner reads the list when it is bundled:
 * the build loads each listed module once, in a throwaway process, to read
 * and check its manifest (`optInProbeModule`, `checkOptInProbe`), then the
 * sealed child carries each one behind a loader (`optInPacksModule`). A run
 * loads only the add-ons its model pins, so an add-on nobody pinned never
 * runs its code.
 */
export const OPT_IN_ADDONS_ENV = "MUTINYBIM_OPT_IN_ADDONS";

/** The build's inventory of the opt-in add-ons it carries, beside the two bundle files; a host can compare it at start-up. */
export const OPT_IN_INVENTORY_FILE = "opt-in-addons.json";

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

/** One carried opt-in add-on: the module the build was given, and its add-on's id and version. */
export interface OptInAddOn {
  readonly package: string;
  readonly id: string;
  readonly version: string;
}

/** The package names the list holds, in order, without repeats; throws naming any entry that isn't a package name. */
export function optInAddOnNames(env: Readonly<Record<string, string | undefined>> = process.env): readonly string[] {
  const names = [
    ...new Set(
      (env[OPT_IN_ADDONS_ENV] ?? "")
        .split(",")
        .map((n) => n.trim())
        .filter((n) => n.length > 0),
    ),
  ];
  const bad = names.filter((n) => !PACKAGE_NAME.test(n));
  if (bad.length > 0) throw new Error(`${OPT_IN_ADDONS_ENV} lists add-on packages by name, separated by commas. Not a package name: ${bad.join(", ")}.`);
  return names;
}

/** What the probe reports for one listed module. */
export interface OptInProbeEntry {
  readonly package: string;
  /** The module threw while loading. */
  readonly loadError?: string;
  readonly hasPack?: boolean;
  readonly id?: unknown;
  readonly version?: unknown;
  readonly firstParty?: boolean;
}

/** What the probe prints: the first-party add-on ids, and each listed module's add-on. */
export interface OptInProbe {
  readonly firstPartyIds: readonly string[];
  readonly entries: readonly OptInProbeEntry[];
}

/**
 * The source of the build's throwaway probe: loads each listed module, one at
 * a time, and prints the first-party ids and each `addOnPack` manifest as
 * JSON. It runs once, at build time, never in the script child.
 */
export function optInProbeModule(specifiers: readonly string[]): string {
  const loaders = specifiers.map((s) => `  [${JSON.stringify(s)}, () => import(${JSON.stringify(s)})],`);
  return [
    'import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";',
    "const listed: [string, () => Promise<Record<string, unknown>>][] = [",
    ...loaders,
    "];",
    "async function probe() {",
    "  const entries: unknown[] = [];",
    "  for (const [name, load] of listed) {",
    "    try {",
    "      const pack = (await load()).addOnPack as { manifest?: { id?: unknown; version?: unknown; firstParty?: unknown }; contributions?: unknown } | undefined;",
    "      const manifest = pack?.manifest;",
    "      const hasPack = typeof manifest === 'object' && manifest !== null && Array.isArray(pack?.contributions);",
    "      entries.push(hasPack ? { package: name, hasPack, id: manifest.id, version: manifest.version, firstParty: manifest.firstParty === true } : { package: name, hasPack });",
    "    } catch (err) {",
    "      entries.push({ package: name, loadError: err instanceof Error ? err.message : String(err) });",
    "    }",
    "  }",
    "  process.stdout.write(JSON.stringify({ firstPartyIds: FIRST_PARTY_ADDONS.map((p) => p.manifest.id), entries }));",
    "}",
    "void probe();",
    "",
  ].join("\n");
}

/** The carried add-ons, in list order; throws, naming every problem, when a module won't load, has no add-on, is first-party, or repeats an id. */
export function checkOptInProbe(probe: OptInProbe): readonly OptInAddOn[] {
  const problems: string[] = [];
  const firstParty = new Set(probe.firstPartyIds);
  const seen = new Map<string, string>();
  const carried: OptInAddOn[] = [];
  for (const entry of probe.entries) {
    const name = entry.package;
    if (entry.loadError !== undefined) problems.push(`${name} threw while loading (${entry.loadError})`);
    else if (!entry.hasPack) problems.push(`${name} has no add-on (its package needs an addOnPack export)`);
    else if (typeof entry.id !== "string" || typeof entry.version !== "string") problems.push(`${name}'s addOnPack has no id or version`);
    else if (entry.firstParty) problems.push(`${name}'s add-on ${entry.id} is first-party, and the runner already carries it`);
    else if (firstParty.has(entry.id)) problems.push(`${name}'s add-on uses the id ${entry.id}, which a first-party add-on has`);
    else if (seen.has(entry.id)) problems.push(`${name}'s add-on uses the id ${entry.id}, as ${seen.get(entry.id)} does`);
    else {
      seen.set(entry.id, name);
      carried.push({ package: name, id: entry.id, version: entry.version });
    }
  }
  if (problems.length > 0) throw new Error(`The script machine's opt-in add-on list is wrong: ${problems.join("; ")}.`);
  return carried;
}

/**
 * The source that stands in for `opt-in-packs.ts` in the bundle: one entry per
 * carried add-on, with its id and version and a loader. The loader is a
 * dynamic import, so the bundle keeps the module's code behind it, not run
 * until a run that pins the add-on calls it.
 */
export function optInPacksModule(carried: readonly OptInAddOn[]): string {
  const entries = carried.map((a) => `  { package: ${JSON.stringify(a.package)}, id: ${JSON.stringify(a.id)}, version: ${JSON.stringify(a.version)}, load: () => import(${JSON.stringify(a.package)}).then((m) => m.addOnPack) },`);
  return `export const OPT_IN_ADDONS = [\n${entries.join("\n")}\n];\n`;
}
