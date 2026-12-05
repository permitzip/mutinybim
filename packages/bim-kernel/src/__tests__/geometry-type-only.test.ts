/** @jest-environment node */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const SRC = path.resolve(__dirname, "..");
const GEOMETRY = /^@permitzip\/bim-geometry(?:\/|$)/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(file);
    }
    return /\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name) ? [file] : [];
  });
}

function runtimeSpecifier(node: ts.Node): ts.Node | undefined {
  // Use declaration-level type imports so the module edge is erased as well as its bindings.
  if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) return node.moduleSpecifier;
  if (ts.isExportDeclaration(node) && !node.isTypeOnly) return node.moduleSpecifier;
  if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) {
    return node.moduleReference.expression;
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require")) {
      return node.arguments[0];
    }
  }
  return undefined;
}

it("keeps non-test kernel imports of @permitzip/bim-geometry type-only", () => {
  const offenders: string[] = [];
  for (const file of sourceFiles(SRC).sort()) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      const specifier = runtimeSpecifier(node);
      if (specifier && ts.isStringLiteralLike(specifier) && GEOMETRY.test(specifier.text)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        offenders.push(`${path.relative(SRC, file)}:${line + 1} imports ${specifier.text} at runtime`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  expect(offenders).toEqual([]);
});
