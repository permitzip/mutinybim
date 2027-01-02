// Which production files no strict TypeScript project holds. typed-lint.mjs
// refuses to count findings while any are left out.
import { dirname, resolve } from "node:path";
import ts from "typescript";

// What `strict` turns on. packages/tsconfig.json says why alwaysStrict is left out.
const strictFlags = ts.optionDeclarations.filter(({ name, strictFlag }) => strictFlag && name !== "alwaysStrict").map(({ name }) => name);

/**
 * A path as TypeScript lists it: forward slashes on every platform. On Windows
 * `resolve` gives `D:\...`, which matched none of a project's `D:/...` files.
 */
export const tsPath = (path) => path.replaceAll("\\", "/");

/**
 * Files whose nearest tsconfig.json leaves them out or isn't strict. The root one only sets JSX for tsx.
 * `resolveFile` is for tests: it stands in for `resolve`, to give the paths another platform gives.
 */
export function filesWithoutProject(files, resolveFile = resolve) {
  const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} };
  const members = new Map();
  return files.filter((file) => {
    const absolute = tsPath(resolveFile(file));
    const path = ts.findConfigFile(dirname(absolute), ts.sys.fileExists);
    if (!path) return true;
    if (!members.has(path)) {
      const { options = {}, fileNames = [] } = ts.getParsedCommandLineOfConfigFile(path, {}, host) ?? {};
      const strict = strictFlags.length > 0 && strictFlags.every((flag) => options[flag] ?? options.strict);
      members.set(path, new Set(strict ? fileNames.map(tsPath) : []));
    }
    return !members.get(path).has(absolute);
  });
}
