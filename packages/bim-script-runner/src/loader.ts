/**
 * Load only the trusted build artifacts beside this entry point. Never cache a user's script.
 *
 * `.bundle` holds two programs from one build: the one that runs scripts
 * (child.ts) and the one that answers lookups (lookup-child.ts), with the
 * catalog of that same kit. One file, so a lookup can't answer for another kit.
 * Its first line is `//<length of the first program>`. `.cache` holds V8's
 * code for each, after a line with its key and length.
 */
import { isAscii } from "node:buffer";
import { hash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { cachedDataVersionTag } from "node:v8";
import { Script } from "node:vm";

const [mode, warmed] = process.argv.slice(2);
const warming = mode === "--warm-cache";
const lookup = (warming ? warmed : mode) === "--discovery";

/** The bytes from `start` up to `end`, or up to the end of the file if that comes first. */
function readPart(file: number, start: number, end: number): Buffer {
  const part = Buffer.allocUnsafeSlow(Math.max(0, Math.min(end, fstatSync(file).size) - start));
  let length = 0;
  for (let n = -1; n !== 0 && length < part.length; length += n) n = readSync(file, part, length, part.length - length, start + length);
  return part.subarray(0, length);
}

// Read only the program this process runs. Each run is its own process, so bytes it doesn't need cost memory in every one.
function readProgram(): Buffer {
  const file = openSync(__filename + ".bundle", "r");
  try {
    const head = readPart(file, 0, 32);
    const start = head.indexOf(10) + 1;
    const length = Number(head.toString("latin1", 2, start));
    const split = start + length;
    const [from, to] = lookup ? [split, fstatSync(file).size] : [start, split];
    const program = Number.isSafeInteger(length) && length > 0 && to > from ? readPart(file, from, to) : undefined;
    if (!program || program.length !== to - from) throw new Error("The script machine's program is incomplete. Build the script runner again.");
    return program;
  } finally {
    closeSync(file);
  }
}

function readCache(key: string): Buffer | undefined {
  let file: number | undefined;
  try {
    file = openSync(__filename + ".cache", "r");
    for (let skip = lookup ? 1 : 0, at = 0; ; skip--) {
      const head = readPart(file, at, at + 256);
      const line = head.indexOf(10);
      const [madeWith, length] = head.toString("latin1", 0, line).split(" ");
      const start = at + line + 1;
      at = start + Number(length);
      if (skip === 0) return madeWith === key ? readPart(file, start, at) : undefined;
    }
  } catch {
    // Missing or unreadable cache. The bundle alone is sufficient.
  } finally {
    if (file !== undefined) closeSync(file);
  }
  return undefined;
}

/** The program's text and the key its code is cached under. The bytes it is read from aren't kept. */
function loadProgram() {
  const program = readProgram();
  return {
    // V8 checks its flags and CPU features but only checks the source length.
    key: [process.version, process.arch, cachedDataVersionTag(), hash("sha256", program)].join(":"),
    // Node keeps a large Latin-1 string once, outside V8's heap, so the program's own text doesn't use up the script's memory cap. The build writes ASCII.
    source: program.toString(isAscii(program) ? "latin1" : "utf8"),
  };
}

const { key, source } = loadProgram();
const cachedData = warming ? undefined : readCache(key);
// On cachedDataRejected, Script has already compiled the source normally.
// The script's name carries no folder: V8 keeps it in the cache, which is made in another folder than the one it runs from.
const script = new Script(source, { filename: "script-child.cjs.bundle", ...(cachedData && { cachedData }) });
if (process.argv.includes("--cache-status")) process.stderr.write(!cachedData ? "miss" : script.cachedDataRejected ? "rejected" : "hit");
// The CommonJS wrapper emitted by buildScriptRunner, before reading stdin.
type Initialize = (exports: unknown, require: NodeRequire, module: NodeModule, filename: string, dirname: string) => void;
const initialize = script.runInThisContext() as Initialize;
initialize(exports, require, module, __filename, __dirname);
if (warming) {
  // Serialize after module initialization to include functions compiled lazily.
  const code = script.createCachedData();
  process.stdout.write(`${key} ${code.length}\n`);
  process.stdout.write(code);
}
