/** @jest-environment node */
// @mutinybim-bare-kernel — Git fixtures need no model or add-ons.
const { execFileSync, spawnSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

// Never inherit a caller's worktree, index or hooks in a disposable repo.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
env.GIT_CONFIG_GLOBAL = require("node:os").devNull;
env.GIT_CONFIG_NOSYSTEM = "1";
let cwd;
const git = (...args) => execFileSync("git", args, { cwd, env });
const write = name => writeFileSync(join(cwd, name), "export const value = 1;");
function check(...args) {
  return spawnSync(process.execPath, [require.resolve("../check-changed.mjs"), "--dry-run", ...args], {
    cwd, encoding: "utf8", env: { ...env, npm_execpath: "npm" },
  });
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "check-changed-"));
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  mkdirSync(join(cwd, "packages"));
  write("packages/old.ts");
  writeFileSync(join(cwd, ".gitignore"), "ignored.ts\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
});

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

test("lint and Jest get the same branch, staged, working and untracked paths", () => {
  // A direct diff against the newer target would also select its manifest.
  write("package.json");
  git("add", ".");
  git("commit", "-qm", "upstream");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("switch", "-qc", "topic", "HEAD^");
  write("packages/branch.ts");
  git("add", ".");
  git("commit", "-qm", "branch");
  write("packages/staged.tsx");
  git("add", ".");
  writeFileSync(join(cwd, "packages/old.ts"), "export {};");
  write("packages/new test.test.ts");
  write("packages/ignored.ts");
  const { status, stdout } = check();
  expect(status).toBe(0);
  const files = '"./packages/branch.ts" "./packages/new test.test.ts" "./packages/old.ts" "./packages/staged.tsx"';
  expect(stdout).toContain(`"--" ${files}\n`);
  expect(stdout).toContain(`"--findRelatedTests" ${files}\n`);
  expect(stdout).toContain('npm "run" "typecheck:fast"');
  expect(check("--base", "HEAD").stdout).not.toContain("branch.ts");
});

test("clean and Markdown-only trees skip work, missing history fails", () => {
  expect(check().stdout).toContain("No changes");
  write("README.md");
  expect(check().stdout).toContain("Only Markdown");
  const missing = check("--base", "unknown");
  expect(missing.status).toBe(1);
  expect(missing.stderr).toContain("Fetch the base");
});

test.each(["package.json", "tools/jest/setup.cjs", "packages/types.d.ts", "packages/tsconfig.json", "rename"])(
  "%s requires full checks even alongside a local edit", file => {
    mkdirSync(join(cwd, "tools/jest"), { recursive: true });
    write("packages/local.ts");
    if (file === "rename") renameSync(join(cwd, "packages/old.ts"), join(cwd, "packages/new.ts"));
    else write(file);
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("npm run check:quality");
    expect(result.stdout).not.toContain("--findRelatedTests");
  },
);
