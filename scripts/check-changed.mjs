// Local feedback only. CI still runs the complete checks.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

const { values: { base, "dry-run": dryRun } } = parseArgs({
  options: {
    base: { type: "string", default: "origin/main" },
    "dry-run": { type: "boolean" },
  },
});

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
}

function changedFiles() {
  let ancestor;
  try {
    ancestor = git("merge-base", "--", base, "HEAD").trim();
  } catch {
    throw new Error(`Cannot compare HEAD with ${base}. Fetch the base and its history or pass --base <ref>.`);
  }
  console.log(`Comparing working tree with ${base} at merge base ${ancestor}.`);
  // Compare the final on-disk contents. Expose the old side of renames as
  // a deletion because Jest can only trace imports in the current tree.
  const tracked = git("diff", "--name-only", "--no-renames", "-z", ancestor, "--");
  const added = git("ls-files", "--others", "--exclude-standard", "-z");
  return [...new Set((tracked + added).split("\0").filter(Boolean))].sort();
}

function run(...args) {
  const [tool, ...inputs] = args;
  console.log(tool === process.env.npm_execpath ? "npm" : tool, ...inputs.map(arg => JSON.stringify(arg)));
  if (dryRun) return;
  const result = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function canScope(file) {
  if (!/^(packages|services|apps|scripts|tools)\//.test(file)) return false;
  if (file.startsWith("tools/jest/") || file.includes("/__mocks__/")) return false;
  if (/\.config\.|\.d\.[cm]?ts$/.test(file)) return false;
  return /\.[cm]?[jt]sx?$/.test(file) && existsSync(file);
}

function main() {
  const files = changedFiles();
  const code = [];
  const broad = [];
  for (const file of files) {
    if (/\.md$/i.test(file)) continue;
    if (!canScope(file)) {
      broad.push(file);
    } else {
      code.push(`./${file}`);
    }
  }

  if (broad.length) {
    console.error("Cannot safely scope these changes:", ...broad);
    throw new Error("Run npm run check:quality, npm run typecheck:authority and npm test.");
  }
  if (!code.length) {
    console.log(files.length ? "Only Markdown changed. No code checks run." : "No changes.");
    return;
  }

  run("node_modules/eslint/bin/eslint.js", "--", ...code);
  run("node_modules/jest/bin/jest.js", "--runInBand", "--passWithNoTests", "--findRelatedTests", ...code);
  run(process.env.npm_execpath, "run", "typecheck:fast");
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
