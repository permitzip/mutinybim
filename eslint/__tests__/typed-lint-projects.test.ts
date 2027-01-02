/** @jest-environment node */
// @mutinybim-bare-kernel
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { filesWithoutProject, tsPath } from "../typed-lint-projects.mjs";

let cwd: string;
const write = (file: string, text: string) => {
  mkdirSync(join(cwd, file, ".."), { recursive: true });
  writeFileSync(join(cwd, file), text);
};
const at = (file: string) => join(cwd, file);
// What `resolve` gives on Windows: the same file, with backslashes.
const windowsResolve = (file: string) => resolve(file).replaceAll("/", "\\");

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), "typed-lint-projects-")));
  write("strict/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true }, include: ["src"] }));
  write("strict/src/index.ts", "export const size = 1;\n");
  write("strict/scripts/left-out.ts", "export const size = 1;\n");
  write("loose/tsconfig.json", JSON.stringify({ compilerOptions: { strict: false }, include: ["src"] }));
  write("loose/src/index.ts", "export const size = 1;\n");
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

it("finds a file in its strict project, and reports one left out or in a loose project", () => {
  const files = [at("strict/src/index.ts"), at("strict/scripts/left-out.ts"), at("loose/src/index.ts")];
  expect(filesWithoutProject(files)).toEqual([at("strict/scripts/left-out.ts"), at("loose/src/index.ts")]);
});

it("finds a file in its project from a Windows path with backslashes", () => {
  const files = [at("strict/src/index.ts"), at("strict/scripts/left-out.ts")];
  expect(filesWithoutProject(files, windowsResolve)).toEqual([at("strict/scripts/left-out.ts")]);
});

it("writes a path the way TypeScript lists it", () => {
  expect(tsPath("D:\\work\\mutinybim\\tools\\ui\\loop-guard.ts")).toBe("D:/work/mutinybim/tools/ui/loop-guard.ts");
  expect(tsPath("/work/mutinybim/tools/ui/loop-guard.ts")).toBe("/work/mutinybim/tools/ui/loop-guard.ts");
});
