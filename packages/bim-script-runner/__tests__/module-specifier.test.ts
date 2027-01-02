/** @jest-environment node */
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { SCRIPT_CHILD_BUNDLE, childModuleUrl, isBuildEntry, moduleSpecifier } from "../src/build";

// The local build imports each kit module by its path. Node's loader reads a
// bare `D:\...` as a URL with the scheme `d:` and refuses it, so on Windows the
// build failed unless TSX_TSCONFIG_PATH sent it down the bundled path instead.
describe("the path the local build hands to import()", () => {
  const windowsFile = path.win32.join("D:\\", "work", "mutiny bim", "packages", "bim-script", "src", "kit-walls.ts");

  test("a Windows path becomes a file: URL, not a URL with the drive as its scheme", () => {
    const specifier = moduleSpecifier(windowsFile, true);
    expect(new URL(specifier).protocol).toBe("file:");
    expect(specifier).toBe("file:///D:/work/mutiny%20bim/packages/bim-script/src/kit-walls.ts");
    expect(fileURLToPath(specifier, { windows: true })).toBe(windowsFile);
  });

  test("a POSIX path becomes the same file's URL", () => {
    const posixFile = path.posix.join("/work", "mutiny #1", "packages", "bim-script", "src", "kit-walls.ts");
    const specifier = moduleSpecifier(posixFile, false);
    expect(specifier).toBe("file:///work/mutiny%20%231/packages/bim-script/src/kit-walls.ts");
    expect(fileURLToPath(specifier, { windows: false })).toBe(posixFile);
  });

  test("the default follows this machine's paths", () => {
    const here = path.resolve("packages/bim-script/src/index.ts");
    expect(fileURLToPath(moduleSpecifier(here))).toBe(here);
  });
});

describe("running build.ts as a program", () => {
  test("is recognised with either kind of slash", () => {
    expect(isBuildEntry("/work/mutinybim/packages/bim-script-runner/src/build.ts")).toBe(true);
    expect(isBuildEntry("D:\\work\\mutinybim\\packages\\bim-script-runner\\src\\build.ts")).toBe(true);
  });

  test("is not set off by another file or none", () => {
    expect(isBuildEntry("D:\\work\\mutinybim\\packages\\bim-script-runner\\src\\local.ts")).toBe(false);
    expect(isBuildEntry("/work/mutinybim/packages/other/src/build.ts")).toBe(false);
    expect(isBuildEntry(undefined)).toBe(false);
  });
});

// The geometry engine calls createRequire(import.meta.url) in the child. With
// `file:///script-child.cjs`, Windows refused that URL and the engine didn't load.
describe("the URL the child's modules see as their own", () => {
  test("stays file:///script-child.cjs on Linux and macOS", () => {
    expect(childModuleUrl(false)).toBe("file:///script-child.cjs");
  });

  test("names the build's drive on Windows, so it is an absolute path there", () => {
    expect(childModuleUrl(true, "D:\\work\\mutinybim")).toBe("file:///D:/script-child.cjs");
    expect(fileURLToPath(childModuleUrl(true, "D:\\work\\mutinybim"), { windows: true })).toBe("D:\\script-child.cjs");
  });

  test("is the one the bundle is given, and createRequire takes it on this machine", () => {
    expect(SCRIPT_CHILD_BUNDLE.define["import.meta.url"]).toBe(JSON.stringify(childModuleUrl()));
    expect(() => createRequire(childModuleUrl())).not.toThrow();
  });
});
