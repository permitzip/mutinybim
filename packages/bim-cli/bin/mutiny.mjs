#!/usr/bin/env node
// mutiny: work with a MutinyBIM model file without the editor (run `mutiny help`).
// Scripts run in a local process with your own permissions, as mutinybim-script
// and `npm run example` run them: run only scripts you trust. Nothing here is a
// sealed runner for other people's scripts.
import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const argv = process.argv.slice(2);
const doctor = argv[0] === "doctor";
const reportStartup = (message) => {
  const checks = [
    { id: "cli", status: "failed", message },
    { id: "model", status: "skipped", message: "The CLI could not start." },
  ];
  process.stdout.write(`${argv.includes("--json") ? JSON.stringify({ checks }, null, 2) : checks.map((c) => `${c.status}: ${c.message}`).join("\n")}\n`);
  process.exitCode = 1;
};
async function loadCli() {
  try {
    const [major, minor] = process.versions.node.split(".").map(Number);
    if (doctor && (major < 22 || (major === 22 && minor < 13))) {
      reportStartup("Use Node.js 22.13 or later for this MutinyBIM install.");
      return null;
    }
    const { register } = await import("tsx/esm/api");
    register();
    return await import(new URL("../src/cli.ts", import.meta.url).href);
  } catch (error) {
    if (!doctor) throw error;
    reportStartup("The local CLI or TypeScript loader failed to load. Reinstall matching MutinyBIM packages and the tsx loader.");
    return null;
  }
}
const cli = await loadCli();
if (!cli) await finish();

// The add-on tool families are on the `mutiny mcp` server but off unless --packs names them, as in mutinybim-mcp.
const packs = await import("@permitzip/bim-mcp-packs/local").catch(() => null);
const packsFor = packs?.localToolPacks ? (host, dir) => [packs.localToolPacks(host, dir)] : undefined;

const io = {
  repoRoot,
  packsFor,
  readFile: async (file) => new Uint8Array(await readFile(file)),
  readFileIfExists: async (file) => {
    try {
      return new Uint8Array(await readFile(file));
    } catch (err) {
      if (err && (err.code === "ENOENT" || err.code === "EISDIR")) return null;
      throw err;
    }
  },
  writeFile: async (file, bytes) => {
    const dir = path.dirname(path.resolve(file));
    await mkdir(dir, { recursive: true });
    const temp = path.join(dir, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, bytes, { flag: "wx", flush: true });
      await rename(temp, file);
    } finally {
      await rm(temp, { force: true });
    }
  },
  writeNewFile: async (file, bytes) => {
    const dest = path.resolve(file);
    const dir = path.dirname(dest);
    await mkdir(dir, { recursive: true });
    const temp = path.join(dir, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, bytes, { flag: "wx", flush: true });
      await link(temp, dest);
      return true;
    } catch (err) {
      if (err?.code === "EEXIST") return false;
      throw err;
    } finally {
      await rm(temp, { force: true });
    }
  },
  stdout: (text) => process.stdout.write(`${text}\n`),
  stderr: (text) => process.stderr.write(`${text}\n`),
  untilStopped: () =>
    new Promise((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    }),
};

process.exitCode = await cli.runMutiny(argv, io);
await finish();

async function finish() {
  // The tool server and the script runner leave handles open; flush both pipes before exiting.
  await Promise.all([process.stdout, process.stderr].map((stream) =>
    new Promise((resolve, reject) => stream.write("", (err) => err ? reject(err) : resolve())),
  ));
  process.exit(process.exitCode);
}
