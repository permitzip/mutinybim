/**
 * Bundles the script runner: `script-runner.cjs` (no dependencies) and
 * `script-child.cjs` (loader), its V8 cache and `.bundle` (the kit, kernel, library, units, zod and the add-ons it
 * carries, `addons.ts`, inside, with the opt-in add-ons in
 * `MUTINYBIM_OPT_IN_ADDONS`, `opt-in.ts`; then the small program that answers
 * reference lookups, `lookup-child.ts`, with the catalog of that same kit), plus `opt-in-addons.json`, the
 * inventory of those opt-in add-ons. A bad opt-in list fails the build, in
 * words. A sealed host bakes the output directory into its image,
 * root-owned; `LocalScriptRunner` builds it once into a cache directory.
 *
 *   node --import tsx packages/bim-script-runner/src/build.ts <out-dir>   (from the checkout root)
 */
import { build, type Plugin } from "esbuild";
import { z } from "zod";
import { execFile, execFileSync } from "node:child_process";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { dirname, join, posix, resolve, sep, win32 } from "node:path";
import { OPT_IN_INVENTORY_FILE, checkOptInProbe, optInAddOnNames, optInPacksModule, optInProbeModule, type OptInAddOn, type OptInProbe } from "./opt-in";
import { CATALOG_LINE, CTX_ENTRIES_LINE, KIT_EXPORTS_LINE, childEnv, childNodeArgs, LOOKUP_MEMORY_MB, SCRIPT_RUNNER_CAPS, SCRIPT_CHILD_FILE, SCRIPT_RUNNER_FILE } from "./protocol";

const HERE = "packages/bim-script-runner/src";

export interface BuildScriptRunnerOptions {
  /** LocalScriptRunner can read the catalog from its own already loaded kit. */
  readonly local?: boolean;
  /** A path map for the kit, kernel and add-ons; default: the checkout's tsconfig.json when it has one. */
  readonly tsconfig?: string | null;
  /** The opt-in add-on modules the child carries, each exporting `addOnPack`; default: the packages in `MUTINYBIM_OPT_IN_ADDONS`. */
  readonly optInAddOns?: readonly string[];
}

export interface BuiltScriptRunner {
  readonly runner: string;
  readonly child: string;
  /** The inventory file beside them (`opt-in-addons.json`). */
  readonly inventory: string;
  /** The opt-in add-ons the child carries, in list order. */
  readonly optInAddOns: readonly OptInAddOn[];
}

/**
 * What `import()` takes for a module file: a `file:` URL. Node's loader reads a
 * bare absolute path as a URL, so on Windows `D:\...` is a URL with the
 * scheme `d:` and the import is refused (ERR_UNSUPPORTED_ESM_URL_SCHEME).
 */
export function moduleSpecifier(file: string, windows = sep === "\\"): string {
  return pathToFileURL(file, { windows }).href;
}

/** Whether `argv1` is this file run as a program, with either kind of slash. */
export function isBuildEntry(argv1: string | undefined): boolean {
  return argv1 !== undefined && argv1.replaceAll("\\", "/").endsWith(`${HERE}/build.ts`);
}

/** Puts the carried opt-in add-ons into the bundle in place of the empty `opt-in-packs.ts`. */
function optInPlugin(carried: readonly OptInAddOn[], resolveDir: string): Plugin {
  return {
    name: "mutinybim-opt-in-addons",
    setup(b) {
      b.onLoad({ filter: /[\\/]bim-script-runner[\\/]src[\\/]opt-in-packs\.ts$/ }, () => ({ contents: optInPacksModule(carried), loader: "ts", resolveDir }));
    },
  };
}

/** The only packages a lookup's program may load: small, and free of commands, calculations and trades. */
const LOOKUP_IMPORTS: ReadonlySet<string> = new Set(["@permitzip/bim-kernel/lookup", "@permitzip/bim-kernel/packs", "@permitzip/bim-script/lookup"]);

/** Gives a lookup's program the catalog in place of the kernel, bim-calc and the library (`reference-source.ts`), and refuses any other way to load them. */
export function makePrebuiltReferencePlugin(catalogJson?: string): Plugin {
  return {
    name: "mutinybim-prebuilt-reference",
    setup(b) {
      b.onLoad({ filter: /[\\/]bim-script[\\/]src[\\/]reference-source\.ts$/ }, ({ path }) => ({
        contents: catalogJson === undefined
          ? 'export * from "./reference-source.prebuilt";'
          : `import { catalogSource, type LookupCatalog } from "./lookup-catalog";\nexport const PREBUILT_LOOKUP_CATALOG: LookupCatalog = JSON.parse(${JSON.stringify(catalogJson)});\nexport const REFERENCE_SOURCE = catalogSource(PREBUILT_LOOKUP_CATALOG);`,
        loader: "ts",
        resolveDir: dirname(path),
      }));
      b.onResolve({ filter: /^@permitzip\// }, ({ path, importer }) => (LOOKUP_IMPORTS.has(path) ? undefined : {
        errors: [{ text: `${importer} imports ${path}, which every script-reference lookup would then load. Read the value in packages/bim-script/src/reference-source.ts and carry it in lookup-catalog.ts.` }],
      }));
    },
  };
}

/** Gives a lookup's program the catalog in place of the kernel, bim-calc and the library (`reference-source.ts`), and refuses any other way to load them. */
export const prebuiltReferencePlugin: Plugin = makePrebuiltReferencePlugin();

type KitExportMap = Readonly<Record<string, readonly [specifier: string, sourceKey: string]>>;

const kitExportsSchema = z.object({ stars: z.record(z.string(), z.array(z.string())), names: z.array(z.string()) });

interface ParsedKitBarrel {
  readonly stars: readonly string[];
  readonly named: readonly (readonly [specifier: string, local: string, exported: string])[];
}

/** Parses `export * from "..."` and `export { ... } from "..."` in `@permitzip/bim-script/src/index.ts`, skipping type-only exports. */
function parseKitBarrel(source: string): ParsedKitBarrel {
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const re = /\bexport\s+(type\s+)?(\*|\{[^}]*\})\s+from\s+["']([^"']+)["']\s*;/g;
  const stars: string[] = [];
  const named: [string, string, string][] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(clean)) !== null) {
    if (match[1]) continue;
    const spec = match[3] ?? "";
    const clause = match[2] ?? "";
    if (clause === "*") {
      stars.push(spec);
      continue;
    }
    for (const raw of clause.slice(1, -1).split(",")) {
      const item = raw.trim();
      if (!item || /^type\s+/.test(item)) continue;
      const parts = item.split(/\s+as\s+/);
      const local = parts[0]?.trim();
      const exported = (parts[1] ?? parts[0])?.trim();
      if (local && exported) named.push([spec, local, exported]);
    }
  }
  return { stars, named };
}

/** Both catalog paths use the actual runtime star exports. The module loaders
 * enumerate keys differently, so normalize each star before generating code. */
function kitExportMap(parsed: ParsedKitBarrel, stars: Readonly<Record<string, readonly string[]>>, publicNames: readonly string[]): KitExportMap {
  const out: Record<string, [string, string]> = {};
  const names = new Set(publicNames);
  for (const spec of parsed.stars) {
    for (const key of [...(stars[spec] ?? [])].sort()) {
      if (names.has(key) && !Object.hasOwn(out, key)) out[key] = [spec, key];
    }
  }
  for (const [spec, local, exported] of parsed.named) if (names.has(exported)) out[exported] = [spec, local];
  const missing = publicNames.filter(key => !Object.hasOwn(out, key));
  if (missing.length) throw new Error("Missing runtime kit exports: " + missing.join(", "));
  return out;
}

/** A sealed, installed or opt-in build reads its runtime keys inside the
 * throwaway catalog program, never from the kit in the building process. */
function catalogExportMapPlugin(indexPath: string, parsed: ParsedKitBarrel): Plugin {
  return {
    name: "mutinybim-kit-export-map",
    setup(b) {
      const contents = [
        ...parsed.stars.map((spec, i) => 'import * as __m' + i + ' from ' + JSON.stringify(spec) + ';'),
        "export function starExports() { return {",
        ...parsed.stars.map((spec, i) => JSON.stringify(spec) + ': Object.keys(__m' + i + '),'),
        "}; }",
      ].join("\n");
      b.onLoad({ filter: /[\\/]bim-script-runner[\\/]src[\\/]kit-export-map\.ts$/ }, () => ({
        contents,
        loader: "ts",
        resolveDir: dirname(indexPath),
      }));
    },
  };
}

/**
 * Emits a lazy CommonJS barrel for `@permitzip/bim-script/src/index.ts` so the sealed
 * script child starts without initializing trade namespaces (structural, electrical,
 * mechanical, plumbing, civil, thermal, documents, ifc, etc.) or host-only `sliceModel`.
 * Each namespace is loaded on first property access, wrapped once via `guardKitNamespace`,
 * and memoized; `ifc` and `documents` also register the IFC/CAD export writers on demand.
 */
function lazyKitIndexModule(kitExports: KitExportMap): string {
  const entries = Object.entries(kitExports);
  const specs = [...new Set(entries.map(([, [spec]]) => spec))];
  const loaderLines = specs.map((spec) => `  ${JSON.stringify(spec)}: () => require(${JSON.stringify(spec)}),`);
  return [
    'const { guardKitNamespace } = require("./kit-ctx-guard");',
    "let __exportWritersLoaded = false;",
    "function __ensureExportWriters() {",
    "  if (__exportWritersLoaded) return;",
    "  __exportWritersLoaded = true;",
    '  require("@permitzip/bim-ifc");',
    '  require("@permitzip/bim-cad/export");',
    "}",
    "const __loaders = {",
    ...loaderLines,
    "};",
    "const __loaded = Object.create(null);",
    "function __load(spec) {",
    "  return __loaded[spec] ?? (__loaded[spec] = __loaders[spec]());",
    "}",
    "const __kit = {};",
    `const __entries = ${JSON.stringify(entries)};`,
    "for (const [name, [spec, key]] of __entries) {",
    // The catalog sees the full host API. Check only the two lightweight
    // lookup stubs here, leaving trade modules unloaded until first use.
    '  if ((spec === "./reference" || spec === "./discovery") && !Object.hasOwn(__load(spec), key)) continue;',
    "  Object.defineProperty(__kit, name, {",
    "    enumerable: true,",
    "    configurable: true,",
    "    get() {",
    '      if (name === "ifc" || name === "documents") __ensureExportWriters();',
    "      const value = __load(spec)[key];",
    "      guardKitNamespace(name, value);",
    "      Object.defineProperty(__kit, name, { value, enumerable: true, configurable: true, writable: false });",
    "      return value;",
    "    },",
    "  });",
    "}",
    "module.exports = __kit;",
  ].join("\n");
}

/**
 * Strips documentation, reference tables, and example script source strings out of the
 * shipped script-execution program (`child.ts`), and turns `@permitzip/bim-script/src/index.ts`
 * into a lazy-loading barrel. Reference lookups run in `lookup-child.ts` from the prebuilt
 * catalog; a running script only loads the namespaces it imports and the tiny list of
 * ctx-first signatures that `guardKitNamespace()` wraps on first access.
 */
function scriptRuntimeOnlyPlugin(ctxEntriesJson: string, kitExports: KitExportMap | null, indexPath: string): Plugin {
  return {
    name: "mutinybim-script-runtime-only",
    setup(b) {
      // The catalog already filtered ctx-first calls through the common registry.
      // Loading the trade objects to repeat that filter defeats the lazy barrel.
      b.onLoad({ filter: /[\\/]bim-script[\\/]src[\\/]kit-ctx-entries\.ts$/ }, () => ({
        contents: 'import { KIT_ENTRIES } from "./reference"; export const guardEntries = () => KIT_ENTRIES;',
        loader: "ts",
      }));
      if (kitExports !== null && existsSync(indexPath)) {
        const lazyBarrel = lazyKitIndexModule(kitExports);
        const resolveDir = dirname(indexPath);
        b.onResolve({ filter: /^@permitzip\/bim-script$/ }, () => ({
          path: "lazy-bim-script.cjs",
          namespace: "mutinybim-lazy-kit",
        }));
        b.onLoad({ filter: /.*/, namespace: "mutinybim-lazy-kit" }, () => ({
          contents: lazyBarrel,
          loader: "js",
          resolveDir,
        }));
      }
      b.onLoad({ filter: /[\\/]bim-script[\\/]src[\\/]examples\.generated\.ts$/ }, () => ({
        contents: "export const KIT_EXAMPLE_SOURCES = {};\nexport const OPT_IN_EXAMPLE_SOURCES = {};\n",
        loader: "ts",
      }));
      b.onLoad({ filter: /[\\/]bim-script[\\/]src[\\/]examples\.ts$/ }, () => ({
        contents: 'export const KIT_EXAMPLE_SOURCES = {};\nexport const KIT_EXAMPLES_PATH = "packages/bim-script/examples";\nexport const KIT_EXAMPLES = [];\nexport function kitExample() { return undefined; }\n',
        loader: "ts",
      }));
      b.onLoad({ filter: /[\\/]bim-script[\\/]src[\\/]reference-entries\.ts$/ }, () => ({
        contents: "export const KIT_ENTRIES = [];\nexport const KIT_RECIPES = [];\nexport const KIT_NAMESPACE_SEARCH_PREFIXES = {};\n",
        loader: "ts",
      }));
      b.onLoad({ filter: /[\\/]bim-script[\\/]src[\\/]reference\.ts$/ }, () => ({
        contents: [
          `export const KIT_ENTRIES = JSON.parse(${JSON.stringify(ctxEntriesJson)});`,
          "export const KIT_RECIPES = [];",
          "export const scriptCommands = () => [];",
          "export const searchCommands = () => [];",
          "export const allKitRecipes = () => [];",
          "export const kitDeclarationBlocks = () => [];",
          "export const kitFunctionIndex = () => new Map();",
          "export const prepareDiscoveryCatalog = () => {};",
          "export const searchReference = () => [];",
          "export const commandNamed = () => null;",
          "export const kitTypes = () => ({ blocks: new Map(), groups: new Map() });",
          "export const referenceTopic = () => null;",
          "export const scriptAddOnReadTopic = () => null;",
        ].join("\n"),
        loader: "ts",
      }));
      b.onLoad({ filter: /[\\/]bim-script[\\/]src[\\/]discovery\.ts$/ }, () => ({
        contents: "export const DISCOVERY_LIMIT = 6000;\nexport const discoveryTopic = () => null;\nexport const searchHits = () => ({ hits: [], total: 0, shown: 0 });\n",
        loader: "ts",
      }));
      b.onLoad({ filter: /[\\/]bim-script[\\/]src[\\/]recipe-catalog\.ts$/ }, () => ({
        contents: "export const RECIPE_STAGES = [];\nexport const RECIPE_PACKS = [];\nexport const recipesForStage = () => [];\n",
        loader: "ts",
      }));
      b.onLoad({ filter: /[\\/]bim-script[\\/]src[\\/]starters\.ts$/ }, () => ({
        contents: 'export const STARTER_AUTHOR = { provider: "mutinybim", subject: "starter-scripts", kind: "organization", displayName: "MutinyBIM starter scripts" };\nexport const starterScriptItems = () => [];\n',
        loader: "ts",
      }));
    },
  };
}

type Common = Parameters<typeof build>[0];

/**
 * The URL the child's bundled modules see as their own (`SCRIPT_CHILD_BUNDLE`):
 * `file:///script-child.cjs` on Linux and macOS. `createRequire` takes only an
 * absolute file URL, and on Windows that needs a drive, so there it is
 * `file:///D:/script-child.cjs` for the drive the build runs on. Without it the
 * geometry engine didn't load in the child on Windows.
 */
export function childModuleUrl(windows = sep === "\\", cwd = process.cwd()): string {
  const root = windows ? win32.parse(win32.resolve(cwd)).root : "/";
  return pathToFileURL((windows ? win32 : posix).join(root, SCRIPT_CHILD_FILE), { windows }).href;
}

/**
 * How the script child is bundled on top of the shared options. `keepNames`
 * keeps each class's `name`: the CAD reader (acad-ts) finds how to read a DXF
 * header value and entity by class name, and esbuild renames classes whose
 * names collide even without minifying, so a DXF read in the child lost its
 * `$INSUNITS` and misread entities. #804 fixed the same thing in the editor
 * bundle (`EDITOR_MINIFY`).
 *
 * `loader`, `define` and `supported` are for the geometry engine
 * (`part-geometry.ts`): its WebAssembly goes in the bundle, which the child may
 * read, and its module gets a URL, which a CommonJS bundle has none of, to look
 * up Node's built-in modules from. Nothing is read from that URL. `loader.ts`
 * runs the bundle as a `vm.Script`, where `import()` is refused, so it is
 * bundled as `require`.
 */
export const SCRIPT_CHILD_BUNDLE = {
  // Names stay as written, so most functions need nothing to keep theirs (`nameOnlyWhereNeeded`).
  keepNames: true,
  loader: { ".wasm": "binary" },
  define: { "import.meta.url": JSON.stringify(childModuleUrl()) },
  // Template text becomes ordinary strings, which esbuild escapes (`asciiProgram`).
  supported: { "dynamic-import": false, "template-literal": false },
} as const;

/**
 * The child's program as pure ASCII. V8 keeps a program's text in the heap the
 * caps limit, one byte a character, or two for every character once a single
 * one is outside Latin-1. One `″` doubled a 23 MB bundle, and lookups ran
 * within a few megabytes of their cap before they were asked anything.
 *
 * esbuild escapes strings, and `SCRIPT_CHILD_BUNDLE` has it write template
 * text as strings, so a tag still reads the raw text its author wrote. With
 * comments stripped, what is left are regular expressions and names, where
 * `\uXXXX` means the same character. A backslash before one in a regular
 * expression says nothing, and goes: kept, it would escape the escape.
 */
export function asciiProgram(source: string): string {
  return source.replace(/(\\*)([\u0080-\uffff])/g, (_, slashes: string, c: string) =>
    `${slashes.slice(slashes.length % 2)}\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** Functions Zod makes anew for each schema, tens of thousands in a run. No script can reach them, and nothing reads their names. */
const UNREAD_ZOD_NAMES = ["runChecks", "handleCanaryResult", "generateFastpass"];
const unreadName = (name: string) => `$zod_unread_${name}`;

/** Gives those functions names nothing else has, so `nameOnlyWhereNeeded` can't pass over an add-on's function that shares one. */
const unreadZodNamesPlugin: Plugin = {
  name: "mutinybim-unread-zod-names",
  setup(b) {
    b.onLoad({ filter: /[\\/]zod[\\/]v4[\\/]core[\\/]schemas\.c?js$/ }, ({ path }) => ({
      contents: readFileSync(path, "utf8").replace(new RegExp(`\\b(?:${UNREAD_ZOD_NAMES.join("|")})\\b`, "g"), unreadName),
      loader: "js",
    }));
  },
};

/**
 * Sets a name only on a function that lacks the right one. esbuild's
 * `keepNames` passes every function and class to one helper that defines its
 * `name`, and V8 then gives each its own 300-byte property table, even when the
 * name was already right. The name is looked at without running a class's own
 * `name` getter. It edits the first helper of that shape, which esbuild writes
 * ahead of all bundled code. Without one the text comes back unchanged: the
 * names are the same, for more memory.
 */
export function nameOnlyWhereNeeded(program: string): string {
  return program.replace(/\bvar [\w$]+\s*=\s*\(([\w$]+),\s*([\w$]+)\)\s*=>\s*(?=[\w$]+\(\1,\s*"name",)/, (start, target: string, name: string) =>
    `${start}Object.getOwnPropertyDescriptor(${target},"name")?.value===${name}||${UNREAD_ZOD_NAMES.map((unread) => `${name}===${JSON.stringify(unreadName(unread))}`).join("||")}?${target}:`);
}

/** What the probe writes to its file (`optInProbeModule`). */
const optInProbeSchema: z.ZodType<OptInProbe> = z.looseObject({
  firstPartyIds: z.array(z.string()),
  entries: z.array(z.looseObject({
    package: z.string(),
    loadError: z.string().exactOptional(),
    hasPack: z.boolean().exactOptional(),
    firstParty: z.boolean().exactOptional(),
  })),
});

/**
 * Loads each listed module once, in a throwaway process (never the script
 * child), and checks its `addOnPack`: an add-on, not first-party, its id not
 * a first-party one nor repeated. Throws, in words, when the list is wrong.
 */
async function probeOptInAddOns(specifiers: readonly string[], common: Common, resolveDir: string): Promise<readonly OptInAddOn[]> {
  if (specifiers.length === 0) return [];
  const dir = mkdtempSync(join(tmpdir(), "mutinybim-opt-in-probe-"));
  try {
    const probe = join(dir, "probe.cjs");
    try {
      await build({ ...common, stdin: { contents: optInProbeModule(specifiers), loader: "ts", resolveDir, sourcefile: "opt-in-probe.ts" }, outfile: probe });
    } catch (err: unknown) {
      throw new Error(`The script machine's opt-in add-on list is wrong: a listed module can't be bundled (${err instanceof Error ? err.message : String(err)}).`);
    }
    // The probe writes its result to a file: what a listed module prints at load goes to stdout and stays out of it.
    const result = join(dir, "probe.json");
    try {
      execFileSync(process.execPath, [probe, result], { encoding: "utf8", stdio: ["ignore", "ignore", "pipe"] });
    } catch (err: unknown) {
      const stderr = (err as { stderr?: unknown }).stderr;
      throw new Error(`The script machine's opt-in add-on list couldn't be checked: loading the listed modules stopped (${typeof stderr === "string" && stderr.trim() ? stderr.trim() : String(err)}).`);
    }
    const read = optInProbeSchema.safeParse(JSON.parse(readFileSync(result, "utf8")));
    if (!read.success) throw new Error(`The script machine's opt-in add-on list couldn't be checked: the listed modules' report can't be read (${z.prettifyError(read.error)}).`);
    return checkOptInProbe(read.data);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function entrypoints(repoRoot: string) {
  const runner = join(repoRoot, HERE, "supervisor.ts");
  const child = join(repoRoot, HERE, "child.ts");
  if (existsSync(runner) && existsSync(child)) return { runner, child };
  // A published install has the same source files under the runner package, not under a workspace's packages/.
  const installed = createRequire(resolve(repoRoot, "package.json"));
  return {
    runner: installed.resolve("@permitzip/bim-script-runner/supervisor"),
    child: installed.resolve("@permitzip/bim-script-runner/child"),
  };
}

const STAGING_PREFIX = ".script-runner-build-";
/** Written into each staging directory as soon as it is made. The caller chose the output folder, so a name and an age don't show that something in it is ours. */
const STAGING_MARKER = { file: ".mutinybim-script-runner-staging", text: "Made by a MutinyBIM script runner build. A later build deletes this folder if this one was killed.\n" };

function olderThan(path: string, ms: number): boolean {
  const made = lstatSync(path, { throwIfNoEntry: false })?.mtimeMs;
  return made !== undefined && Date.now() - made > ms;
}

/** Either time: a file moved or unpacked into place keeps its old modified time. False for what a build plugin made up. */
function changedSinceStart(path: string): boolean {
  const info = statSync(path, { throwIfNoEntry: false });
  return info !== undefined && Math.max(info.mtimeMs, info.ctimeMs) > performance.timeOrigin;
}

function isStaging(path: string): boolean {
  try {
    if (!lstatSync(path).isDirectory()) return false;
    const marker = join(path, STAGING_MARKER.file);
    const info = lstatSync(marker);
    return info.isFile() && info.size === Buffer.byteLength(STAGING_MARKER.text) && readFileSync(marker, "utf8") === STAGING_MARKER.text;
  } catch {
    return false; // Not a directory, or no marker.
  }
}

/**
 * Lets one build at a time move its files into `output`. The model server checks its opt-in list against
 * the inventory there, so that file must come from the same build as the bundle. `publish` takes
 * milliseconds and waits for nothing, so a lock 10 seconds old was left by a killed build.
 * The lock is an empty directory, only ever removed with rmdir, which can't delete anyone's files.
 */
async function withPublishLock(output: string, publish: () => void): Promise<void> {
  const lock = join(output, ".script-runner-publish");
  while (mkdirSync(lock, { recursive: true }) === undefined) {
    if (!olderThan(lock, 10_000)) {
      await delay(20);
      continue;
    }
    try {
      rmdirSync(lock);
    } catch (cause) {
      // Another waiting build may have removed it first.
      if (olderThan(lock, 10_000)) throw new Error(`The script runner's files can't be moved into ${output}: ${lock} isn't an empty folder. Move it elsewhere and build again.`, { cause });
    }
  }
  try {
    publish();
  } finally {
    try {
      rmdirSync(lock);
    } catch {
      // Something was put in it, or it is gone. Neither changes what was published.
    }
  }
}

/** Never follow a link into a backup, lose a dangling link, or try to read a pipe as a runner. */
function existingRunnerFiles(output: string, files: readonly string[]): string[] {
  return files.filter((file) => {
    const path = join(output, file);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (info && !info.isFile()) throw new Error(`The script runner needs a regular file at ${path}. Move it elsewhere and build again.`);
    return info !== undefined;
  });
}

/**
 * Moves a build's files from its staging directory into `output`. If one can't be moved, the ones already
 * moved are put back, so a failed build leaves a bundle and an add-on list that still belong together.
 */
function publishFiles(staging: string, output: string, files: readonly string[]): void {
  const previous = join(staging, "previous");
  mkdirSync(previous);
  // Copies, so the output is never without a file.
  for (const file of existingRunnerFiles(output, files)) {
    copyFileSync(join(output, file), join(previous, file), constants.COPYFILE_FICLONE);
  }
  const moved: string[] = [];
  try {
    for (const file of files) {
      renameSync(join(staging, file), join(output, file));
      moved.unshift(file);
    }
  } catch (cause) {
    try {
      for (const file of moved) {
        if (existsSync(join(previous, file))) renameSync(join(previous, file), join(output, file));
        else rmSync(join(output, file));
      }
    } catch (restoring) {
      throw new Error(`The script runner's new files couldn't be moved into ${output}, and its previous ones couldn't be put back. Build it again before you use that folder.`, { cause: new AggregateError([cause, restoring]) });
    }
    throw cause;
  }
}

/** `repoRoot`: a source checkout holding `packages/`, or an installed workspace/package root (the kit resolves through its path map, else its node_modules links). */
export async function buildScriptRunner(outDir: string, repoRoot = process.cwd(), options: BuildScriptRunnerOptions = {}): Promise<BuiltScriptRunner> {
  const entries = entrypoints(repoRoot);
  // A package install has no packages/ tree. Resolve its kit from the child
  // that imports it, using the same barrel for the catalog and the lazy child.
  const workspaceKit = join(repoRoot, "packages/bim-script/src/index.ts");
  const kitIndex = existsSync(workspaceKit) ? workspaceKit : createRequire(entries.child).resolve("@permitzip/bim-script");
  const listed = options.optInAddOns ?? optInAddOnNames();
  const common = { bundle: true, platform: "node", format: "cjs", target: "node22", logLevel: "error", legalComments: "none", absWorkingDir: repoRoot } as const;
  // The checkout's own path map, so the kit, kernel and add-ons bundled are this checkout's (a worktree's node_modules links can lead to another checkout's packages).
  const rootConfig = join(repoRoot, "tsconfig.json");
  const tsconfig = options.tsconfig === undefined ? (existsSync(rootConfig) ? rootConfig : null) : options.tsconfig;
  const childCommon = { ...common, ...SCRIPT_CHILD_BUNDLE, ...(tsconfig ? { tsconfig } : {}) };
  // Checked before anything is written: a bad list leaves no half-built runner.
  const optInAddOns = await probeOptInAddOns(listed, childCommon, repoRoot);
  mkdirSync(outDir, { recursive: true });
  const output = realpathSync(outDir);
  const files = [SCRIPT_CHILD_FILE, SCRIPT_CHILD_FILE + ".bundle", SCRIPT_CHILD_FILE + ".cache", OPT_IN_INVENTORY_FILE, SCRIPT_RUNNER_FILE];
  // Refuse before bundling, then recheck under the lock in case another writer changed an output.
  existingRunnerFiles(output, files);
  // What killed builds left behind. No build goes an hour without writing a file.
  for (const name of readdirSync(output)) if (name.startsWith(STAGING_PREFIX) && olderThan(join(output, name), 3_600_000) && isStaging(join(output, name))) rmSync(join(output, name), { recursive: true, force: true });
  // Each build has its own staging directory, so --catalog and --warm-cache never read another builder's intermediate program.
  const dir = mkdtempSync(join(output, STAGING_PREFIX));
  try {
    writeFileSync(join(dir, STAGING_MARKER.file), STAGING_MARKER.text);
    const runner = join(dir, SCRIPT_RUNNER_FILE);
    const child = join(dir, SCRIPT_CHILD_FILE);
    const inventory = join(dir, OPT_IN_INVENTORY_FILE);
    await build({ ...common, entryPoints: [entries.runner], outfile: runner });
    await build({ ...common, entryPoints: [join(dirname(entries.child), "loader.ts")], outfile: child });
    // Whitespace goes. Identifiers and property names stay: scripts and DXF readers read them.
    let sourceChanged = false;
    const program = async (entry: string, extra: Common): Promise<string> => {
      const bundled = await build({
        ...childCommon, ...extra, plugins: [unreadZodNamesPlugin, ...(extra.plugins ?? [])], entryPoints: [entry], outfile: child + ".bundle",
        minifyWhitespace: true, lineLimit: 500, write: false, metafile: true,
        banner: { js: "(function(exports, require, module, __filename, __dirname) {" },
        footer: { js: "})" },
      });
      const text = bundled.outputFiles[0]?.text;
      if (!text) throw new Error("The script machine's program wasn't built.");
      sourceChanged ||= Object.keys(bundled.metafile.inputs).some((file) => changedSinceStart(resolve(repoRoot, file)));
      return nameOnlyWhereNeeded(asciiProgram(text));
    };
    /** What the child prints when the build asks it for a file. Same flags and empty environment as a real run: only the builder writes files. */
    const ask = async (memoryMb: number, ...args: readonly string[]): Promise<Buffer> => {
      const { stdout } = await promisify(execFile)(process.execPath, [...childNodeArgs({ ...SCRIPT_RUNNER_CAPS, memoryMb }, child), ...args], {
        env: childEnv(), encoding: "buffer", maxBuffer: 64 * 1024 * 1024,
      });
      return stdout;
    };
    const barrel = parseKitBarrel(readFileSync(kitIndex, "utf8"));
    // A local host has loaded these modules already. Other checkouts, custom
    // resolution, non-local exports and opt-ins always probe their own bundle.
    const starPath = (spec: string) => resolve(dirname(kitIndex), spec + ".ts");
    const localKit = options.local && !optInAddOns.length && options.tsconfig === undefined
      && !process.env.TSX_TSCONFIG_PATH && import.meta.url === pathToFileURL(resolve(repoRoot, HERE, "build.ts")).href
      && kitIndex === workspaceKit && !changedSinceStart(kitIndex)
      && barrel.stars.every(spec => /^\.\/[a-z0-9-]+$/.test(spec) && existsSync(starPath(spec)) && !changedSinceStart(starPath(spec)));
    const loadedCatalog = async () => {
      const [{ ctxEntriesJson }, { lookupCatalog }, kit] = await Promise.all([import("./ctx-entries"), import("./addons"), import("@permitzip/bim-script")]);
      const stars = await Promise.all(barrel.stars.map(async spec => {
        const mod: unknown = await import(moduleSpecifier(starPath(spec)));
        if (mod === null || typeof mod !== "object") throw new Error(`The script kit module ${spec} has no export namespace.`);
        return [spec, Object.keys(mod)] as const;
      }));
      const exports = kitExportMap(barrel, Object.fromEntries(stars), Object.keys(kit));
      return { ctx: ctxEntriesJson(), rows: JSON.stringify(await lookupCatalog()), exports };
    };
    const bundledCatalog = async () => {
      const catalogBuilder = await program(entries.child, { plugins: [optInPlugin(optInAddOns, repoRoot), catalogExportMapPlugin(kitIndex, barrel)] });
      writeFileSync(child + ".bundle", `//${catalogBuilder.length}\n${catalogBuilder}`);
      const catalogLines = (await ask(SCRIPT_RUNNER_CAPS.memoryMb, "--catalog")).toString("utf8").split("\n");
      const ctxEntries = catalogLines.findLast((line) => line.startsWith(CTX_ENTRIES_LINE));
      const kitExportsLine = catalogLines.findLast((line) => line.startsWith(KIT_EXPORTS_LINE));
      const catalog = catalogLines.findLast((line) => line.startsWith(CATALOG_LINE));
      if (!ctxEntries || !catalog || !kitExportsLine) throw new Error("The script machine didn't write its lookup catalog.");
      const { stars, names } = kitExportsSchema.parse(JSON.parse(kitExportsLine.slice(KIT_EXPORTS_LINE.length)));
      return { ctx: ctxEntries.slice(CTX_ENTRIES_LINE.length), rows: catalog.slice(CATALOG_LINE.length), exports: kitExportMap(barrel, stars, names) };
    };
    const programs = ({ ctx, rows, exports }: Awaited<ReturnType<typeof bundledCatalog>>) => Promise.all([
      program(entries.child, { plugins: [optInPlugin(optInAddOns, repoRoot), scriptRuntimeOnlyPlugin(ctx, exports, kitIndex)] }),
      program(join(dirname(entries.child), "lookup-child.ts"), { plugins: [makePrebuiltReferencePlugin(rows)], define: childCommon.define }),
    ]);
    let built = localKit ? await programs(await loadedCatalog()) : null;
    // A pull or edit after this process started invalidates the loaded catalog.
    if (!built || sourceChanged) built = await programs(await bundledCatalog());
    const [scripts, lookups] = built;
    writeFileSync(child + ".bundle", `//${scripts.length}\n${scripts}${lookups}`);
    // Each with its own heap cap: on some Node versions the cap decides whether V8 takes the code.
    // Wait for both readers before removing the staging directory, even on failure.
    const caches = await Promise.allSettled([
      ask(SCRIPT_RUNNER_CAPS.memoryMb, "--warm-cache"),
      ask(LOOKUP_MEMORY_MB, "--warm-cache", "--discovery"),
    ]);
    writeFileSync(child + ".cache", Buffer.concat(caches.map((cache) => {
      if (cache.status === "rejected") throw cache.reason;
      return cache.value;
    })));
    writeFileSync(inventory, `${JSON.stringify(optInAddOns, null, 2)}\n`);
    // Publish only complete files. The scripts and catalog change in a single
    // rename. Readers ignore a cache whose key doesn't match that bundle. The loader
    // goes first: a new one refuses an old bundle, but an old one could misread a new bundle.
    await withPublishLock(output, () => publishFiles(dir, output, files));
    return { runner: join(output, SCRIPT_RUNNER_FILE), child: join(output, SCRIPT_CHILD_FILE), inventory: join(output, OPT_IN_INVENTORY_FILE), optInAddOns };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (isBuildEntry(process.argv[1])) {
  const out = process.argv[2];
  if (!out) {
    console.error("usage: build.ts <out-dir>");
    process.exitCode = 2;
  } else {
    buildScriptRunner(resolve(out))
      .then((files) => console.log(`[script-runner] built ${files.runner} and ${files.child}${files.optInAddOns.length > 0 ? `, carrying ${files.optInAddOns.map((a) => `${a.id} ${a.version} (${a.package})`).join(", ")}` : ""}`))
      .catch((err: unknown) => {
        console.error("[script-runner] build failed", err);
        process.exitCode = 1;
      });
  }
}
