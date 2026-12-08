// SPDX-License-Identifier: Apache-2.0
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const here = fileURLToPath(import.meta.url);
const stable = (value) => Array.isArray(value) ? `[${value.map(stable).join(",")}]` : value && typeof value === "object"
  ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}` : JSON.stringify(value);
const digest = (data) => `sha256:${createHash("sha256").update(data).digest("hex")}`;
const pin = /^sha256:[a-f0-9]{64}$/u;
const revision = /^[a-f0-9]{40}$/u;
const id = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}$/u;
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u;
const MAX = 48 * 1024 * 1024;
const sourceNames = ["generator.ts", "values.json", "base.model.json"];
const check = (fact, reason) => { if (!fact) throw new Error(reason); };
const object = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const shape = (value, names) => object(value) && Object.keys(value).every((key) => names.includes(key));
const plain = (value) => typeof value === "string" && id.test(value) && !value.includes("..");
const json = (bytes) => JSON.parse(bytes.toString("utf8"));
const document = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");

async function file(path, limit = MAX) {
  const stat = await lstat(path);
  check(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= limit, "Expected a bounded ordinary input or output file.");
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = await handle.stat();
    check(opened.isFile() && opened.nlink === 1 && opened.size === stat.size && (stat.ino === 0 || opened.ino === stat.ino), "A file changed before it could be read.");
    const bytes = Buffer.alloc(opened.size);
    for (let cursor = 0; cursor < bytes.length;) {
      const { bytesRead } = await handle.read(bytes, cursor, bytes.length - cursor, cursor);
      check(bytesRead > 0, "A source file was shortened while being read.");
      cursor += bytesRead;
    }
    const after = await handle.stat();
    check(after.size === opened.size && after.mtimeMs === opened.mtimeMs, "A source file changed while being read.");
    return bytes;
  } finally { await handle.close(); }
}

function config(value) {
  check(shape(value, ["runtime", "start", "model", "export", "checks"]) &&
    shape(value.runtime, ["revision", "node", "lock"]) && revision.test(value.runtime.revision ?? "") &&
    /^22\.\d+\.\d+$/u.test(value.runtime.node ?? "") && pin.test(value.runtime.lock ?? ""), "Pin a full Mutiny revision, Node 22 version and dependency lock digest.");
  check(["blank", "base"].includes(value.start) && plain(value.model) && value.model.endsWith(".model.json") && value.model !== "base.model.json",
    "Choose a blank or supplied base model, and a distinct native output name.");
  const e = value.export;
  check(shape(e, ["schema", "file", "project", "timestamp"]) && ["IFC4", "IFC4X3_ADD2"].includes(e.schema) &&
    plain(e.file) && e.file.endsWith(".ifc") && typeof e.project === "string" && e.project.length > 0 && e.project.length <= 160 &&
    e.project.isWellFormed() && !/[\r\n\0]/u.test(e.project) && iso.test(e.timestamp ?? "") &&
    Number.isFinite(Date.parse(e.timestamp)) && new Date(e.timestamp).toISOString() === e.timestamp.replace("Z", ".000Z"),
  "Name the exact IFC file, schema, project and UTC timestamp.");
  const c = value.checks;
  check(shape(c, ["native", "ifc"]) && Array.isArray(c.native) && c.native.length > 0 && c.native.length <= 64 &&
    c.native.every((row) => shape(row, ["id", "kind"]) && plain(row.id) && plain(row.kind)) &&
    new Set(c.native.map((row) => row.id)).size === c.native.length, "Declare distinct expected native records and kinds.");
  check(object(c.ifc) && Object.keys(c.ifc).length > 0 && Object.keys(c.ifc).length <= 64 &&
    Object.entries(c.ifc).every(([kind, count]) => /^IFC[A-Z0-9]{1,60}$/u.test(kind) && Number.isSafeInteger(count) && count >= 0 && count <= 100_000) &&
    Object.values(c.ifc).some((count) => count > 0), "Declare measurable IFC entity counts.");
  return value;
}

const selectedNames = (spec) => sourceNames.slice(0, spec.start === "base" ? 3 : 2);

function values(bytes) {
  const data = json(bytes);
  check(object(data) && Object.keys(data).length <= 64 && Object.entries(data).every(([key, value]) => /^[a-zA-Z][a-zA-Z0-9_]{0,54}$/u.test(key) &&
    (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)) ||
     (typeof value === "string" && value.length <= 400 && value.isWellFormed() && !value.includes("\0")))),
  "Generator values must be a small object of named primitive script parameters.");
  return data;
}

function descendant(parent, child) {
  const name = relative(parent, child);
  return name === "" || (!isAbsolute(name) && !name.startsWith(`..${sep}`) && name !== "..");
}

async function targetPath(ownedInputs, output) {
  const path = resolve(output), target = join(await realpath(dirname(path)), basename(path));
  check(!ownedInputs.some((parent) => descendant(parent, target)), "Use a fresh output directory outside the source and runtime trees.");
  return target;
}

async function newTree(path, entries) {
  await mkdir(path);
  for (const [name, bytes] of entries) await writeFile(join(path, name), bytes, { flag: "wx" });
}

/** Freeze exactly the declared source files and the portable replay script. */
export async function pack(source, output) {
  const from = await realpath(source), to = await targetPath([from], output);
  const spec = config(json(await file(join(from, "handoff.json"), 256 * 1024)));
  const entries = [];
  for (const name of selectedNames(spec)) entries.push([name, await file(join(from, name), name === "values.json" ? 64 * 1024 : MAX)]);
  values(entries.find(([name]) => name === "values.json")[1]);
  entries.push(["replay.mjs", await file(here, 256 * 1024)]);
  const manifest = { schema: "mutiny-model-handoff/v1", spec, files: Object.fromEntries(entries.map(([name, bytes]) => [name, digest(bytes)])) };
  await newTree(to, [...entries, ["manifest.json", document(manifest)]]);
  return manifest;
}

async function verifiedInputs(root) {
  const manifestBytes = await file(join(root, "manifest.json"), 256 * 1024);
  const bundle = json(manifestBytes);
  check(shape(bundle, ["schema", "spec", "files"]) && bundle.schema === "mutiny-model-handoff/v1", "Expected a Mutiny model handoff manifest.");
  const spec = config(bundle.spec), names = [...selectedNames(spec), "replay.mjs"];
  check(shape(bundle.files, names) && Object.keys(bundle.files).length === names.length &&
    stable((await readdir(root)).sort()) === stable([...names, "manifest.json"].sort()), "The bundle contains unlisted or missing source files.");
  const inputs = new Map();
  for (const name of names) {
    const bytes = await file(join(root, name));
    check(digest(bytes) === bundle.files[name], `The pinned source ${name} changed.`);
    inputs.set(name, bytes);
  }
  check(digest(await file(here)) === bundle.files["replay.mjs"], "Run the exact replay script from this handoff.");
  const scriptValues = values(inputs.get("values.json"));
  return { spec, scriptValues, inputs, manifest: digest(manifestBytes) };
}

async function runtimeFolder(path, expected) {
  const root = await realpath(path);
  check(process.versions.node === expected.node, "Use the Node version pinned by this handoff.");
  const lock = await file(join(root, "package-lock.json"), 8 * 1024 * 1024);
  check(digest(lock) === expected.lock, "The native workspace dependency lock does not match the handoff.");
  let sha;
  try { sha = (await file(join(root, ".ple-installed-revision"), 256)).toString("utf8").trim(); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    sha = (await exec("git", ["rev-parse", "HEAD"], { cwd: root, timeout: 20_000 })).stdout.trim();
    const { stdout } = await exec("git", ["status", "--short", "--untracked-files=normal", "--", "packages", "package.json", "package-lock.json"], { cwd: root, timeout: 20_000 });
    check(!stdout.trim(), "Use a clean native runtime checkout.");
  }
  check(sha === expected.revision, "The native Mutiny checkout is not the pinned runtime.");
  return { root, bin: join(root, "packages", "bim-cli", "bin", "mutiny.mjs") };
}

async function verifyIfc(runtime, data, expected, counts) {
  const header = data.subarray(0, 32768).toString("ascii");
  check(header.startsWith("ISO-10303-21;") && header.match(/FILE_SCHEMA\s*\(\(\s*'([^']+)'\s*\)\)/u)?.[1] === expected &&
    data.subarray(-512).toString("ascii").trimEnd().endsWith("END-ISO-10303-21;"), "The generated file does not use the requested IFC schema and complete STEP envelope.");
  const require = createRequire(join(runtime.root, "package.json"));
  const { IfcAPI } = require("web-ifc");
  const api = new IfcAPI();
  await api.Init();
  const handle = api.OpenModel(data);
  check(handle >= 0, "An independent IFC reader could not reopen this artifact.");
  try {
    const ofKind = Object.create(null);
    for (const [kind, count] of Object.entries(counts)) {
      const type = api.GetTypeCodeFromName(kind);
      check(type > 0, `IFC reader does not know ${kind}.`);
      const measured = api.GetLineIDsWithType(handle, type).size();
      check(measured === count, `Expected ${count} ${kind}, reopened ${measured}.`);
      ofKind[kind] = measured;
    }
    return ofKind;
  } finally { api.CloseModel(handle); }
}

async function generate(working, runtime, prepared) {
  const { spec, scriptValues, inputs } = prepared;
  const temp = join(working, "tmp");
  await mkdir(working);
  await mkdir(temp);
  // The trusted Mutiny runtime receives only its ordinary platform paths. Task
  // credentials and the caller's workspace do not enter the subprocess env.
  const env = {
    PATH: process.env.PATH ?? "", HOME: temp, TMPDIR: temp, TMP: temp, TEMP: temp, TZ: "UTC",
    ...(process.platform === "win32" && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
  };
  async function native(stage, args) {
    try {
      const result = await exec(process.execPath, [runtime.bin, ...args, "--json"], { cwd: working, env, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
      return JSON.parse(result.stdout);
    } catch { throw new Error(`The pinned native runtime failed during ${stage}.`); }
  }
  await writeFile(join(working, "generator.ts"), inputs.get("generator.ts"), { flag: "wx" });
  if (spec.start === "base") await writeFile(join(working, spec.model), inputs.get("base.model.json"), { flag: "wx" });
  else await native("new model", ["new", spec.model]);
  const modelPath = join(working, spec.model);
  const before = json(await file(modelPath));
  const saved = await native("script preview and apply", ["run", "generator.ts", "--model", spec.model, "--apply", "--values", JSON.stringify(scriptValues)]);
  const nativeData = await file(modelPath), current = json(nativeData);
  check(saved.status === "saved" && current.revision === before.revision + 1 && saved.revision === current.revision &&
    current.modelId === before.modelId, "The generator did not save exactly one native revision.");
  check(spec.checks.native.every(({ id, kind }) => Object.hasOwn(current.elements ?? {}, id) && current.elements[id].kind === kind),
    "The saved native model does not contain the declared expected records.");
  const lint = await native("saved model validation", ["check", spec.model]);
  check(lint.status === "pass", "The saved model did not pass its native checks.");
  const exported = await native("IFC exchange export", ["export", "ifc", spec.model, "--schema", spec.export.schema, "--out", spec.export.file,
    "--name", spec.export.project, "--time", spec.export.timestamp]);
  check(exported.status === "written" && Array.isArray(exported.report?.warnings) && !exported.report.warnings.length,
    "The IFC writer did not produce an artifact without export warnings.");
  const interchange = await file(join(working, spec.export.file)), actualCounts = await verifyIfc(runtime, interchange, spec.export.schema, spec.checks.ifc);
  return { nativeData, interchange, actualCounts, semantic: digest(stable(current)), revision: current.revision };
}

/** Regenerate twice with the exact source and runtime, then publish only verified bytes. */
export async function replay(bundle, runtimeRoot, output) {
  const root = await realpath(bundle), prepared = await verifiedInputs(root), { spec } = prepared;
  const runtime = await runtimeFolder(runtimeRoot, spec.runtime);
  const to = await targetPath([root, runtime.root], output);
  const scratch = await mkdtemp(join(tmpdir(), "mutiny-handoff-"));
  try {
    const first = await generate(join(scratch, "first"), runtime, prepared);
    const second = await generate(join(scratch, "second"), runtime, prepared);
    check(first.semantic === second.semantic, "The saved native model differs across clean runs.");
    check(first.interchange.equals(second.interchange), "The generated IFC bytes differ across clean runs.");
    const receipt = {
      schema: "mutiny-model-handoff-receipt/v1", manifest: prepared.manifest, runtime: spec.runtime, revision: first.revision,
      outputs: [
        { file: spec.model, sha256: digest(first.nativeData), bytes: first.nativeData.length, byteIdentical: first.nativeData.equals(second.nativeData), semanticSha256: first.semantic },
        { file: spec.export.file, format: "ifc", schema: spec.export.schema, sha256: digest(first.interchange), bytes: first.interchange.length, byteIdentical: true, check: "independent web-ifc entity readback", entities: first.actualCounts },
      ],
    };
    await newTree(to, [[spec.model, first.nativeData], [spec.export.file, first.interchange], ["receipt.json", document(receipt)]]);
    return receipt;
  } finally { await rm(scratch, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [, , name, ...args] = process.argv;
  const result = name === "pack" && args.length === 2 ? await pack(...args) :
    name === "replay" && args.length === 3 ? await replay(...args) : null;
  check(result, "Usage: handoff.mjs pack <trusted-source> <new-bundle> or replay <bundle> <pinned-native-runtime> <new-output>.");
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}
