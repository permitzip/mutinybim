/**
 * MutinyBIM: a model check that crashes says so (#1915).
 *
 * A lint rule that catches an error and carries on finds nothing, and finding
 * nothing reads as "nothing wrong here". So a `catch` in the code that checks
 * models ends, on every path, in `emitNotChecked(...)` or a `throw`. When it
 * is right to carry on, a comment in the `catch` says why:
 *
 *   } catch {
 *     // not skipped: the pair is kept and reported as unverified
 *   }
 *
 * It reads all of bim-lint, and an add-on's files that use bim-lint. It can't
 * see a crash swallowed by a helper elsewhere, or by a promise's `.catch()`.
 */

const REASON = /\bnot skipped:\s*\S/i;
const RULE_TYPES = new Set(["RuleContext", "RuleDef"]);

const isReport = (node) => node?.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "emitNotChecked";

/**
 * Every way a statement can end: "said" (reported or threw), "silent" (left
 * without a word), "break" or "continue" (still looking for its loop or
 * switch), and "open" (runs on to the next statement).
 */
function endings(node) {
  switch (node.type) {
    case "ThrowStatement":
      return ["said"];
    case "ExpressionStatement":
      return [isReport(node.expression) ? "said" : "open"];
    case "ReturnStatement":
      return [isReport(node.argument) ? "said" : "silent"];
    case "BreakStatement":
      return [node.label ? "silent" : "break"];
    case "ContinueStatement":
      return [node.label ? "silent" : "continue"];
    case "BlockStatement":
      return inOrder(node.body);
    case "LabeledStatement":
      return endings(node.body);
    case "IfStatement":
      return [...endings(node.consequent), ...(node.alternate ? endings(node.alternate) : ["open"])];
    case "SwitchStatement": {
      // A case without a break runs on into the next one.
      const ends = node.cases.flatMap((_, i) => inOrder(node.cases.slice(i).flatMap((c) => c.consequent)));
      if (!node.cases.some((c) => c.test === null)) ends.push("open");
      return ends.map((end) => (end === "break" ? "open" : end));
    }
    case "TryStatement":
      return [node.block, node.handler?.body].filter(Boolean).flatMap(endings).concat(node.finalizer ? endings(node.finalizer).filter((end) => end !== "open") : []);
    case "ForStatement":
    case "ForInStatement":
    case "ForOfStatement":
    case "WhileStatement":
    case "DoWhileStatement":
      return ["open", ...endings(node.body).filter((end) => end !== "break" && end !== "continue")];
    default:
      return ["open"];
  }
}

function inOrder(statements) {
  const ends = new Set();
  for (const statement of statements) {
    const next = endings(statement);
    for (const end of next) if (end !== "open") ends.add(end);
    if (!next.includes("open")) return [...ends];
  }
  return [...ends, "open"];
}

/** The innermost `catch` a comment is written in. */
function catchAround(sourceCode, comment) {
  let node = sourceCode.getNodeByRangeIndex(comment.range[0]);
  while (node && node.type !== "CatchClause") node = node.parent;
  return node;
}

const usesLint = (node) =>
  node.source.value === "@permitzip/bim-lint" || node.specifiers.some((s) => s.type === "ImportSpecifier" && RULE_TYPES.has(s.imported.name));

const noSilentCatch = {
  meta: {
    type: "problem",
    docs: { description: "A lint rule that catches an error reports that it couldn't check." },
    schema: [],
    messages: {
      silent:
        "This catches an error and carries on, so a check that crashed looks like one that found nothing. Report it with `emitNotChecked(ctx, rule, elementId, what, err)`, or throw. If nothing goes unchecked, say why in the catch: `// not skipped: <reason>`.",
    },
  },
  create(context) {
    const { sourceCode } = context;
    const inLint = context.filename.replaceAll("\\", "/").includes("packages/bim-lint/src/");
    if (!inLint && !sourceCode.ast.body.some((node) => node.type === "ImportDeclaration" && usesLint(node))) return {};
    return {
      CatchClause(node) {
        if (endings(node.body).every((end) => end === "said")) return;
        if (sourceCode.getCommentsInside(node.body).some((comment) => REASON.test(comment.value) && catchAround(sourceCode, comment) === node)) return;
        context.report({ node, messageId: "silent" });
      },
    };
  },
};

export default { rules: { "no-silent-catch": noSilentCatch } };
