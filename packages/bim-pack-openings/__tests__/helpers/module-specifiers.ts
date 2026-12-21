import { isCallExpression, isIdentifier, isStringLiteralLikeNode, type Node } from "@typescript/native/ast";
import { API } from "@typescript/native/sync";

/** Every module each file names: imports, re-exports, import types, `import()`, `require()` and `declare module` augmentations. */
export function moduleSpecifiers(files: Iterable<{ readonly path: string; readonly text: string }>): { path: string; spec: string }[] {
  const api = new API();
  try {
    return [...files].flatMap(({ path, text }) => {
      const source = api.createSourceFile(path, text).sourceFile;
      const named: Node[] = [...source.imports, ...source.moduleAugmentations];
      // In a TypeScript file the compiler doesn't count a plain require() call as an import.
      const visit = (node: Node): void => {
        if (isCallExpression(node) && isIdentifier(node.expression) && node.expression.text === "require" && node.arguments[0]) named.push(node.arguments[0]);
        node.forEachChild(visit);
      };
      visit(source);
      return [...new Set(named.filter(isStringLiteralLikeNode).map((node) => node.text))].map((spec) => ({ path, spec }));
    });
  } finally {
    api.close();
  }
}
