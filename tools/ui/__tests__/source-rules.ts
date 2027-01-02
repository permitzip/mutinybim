// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3514: source checks over the
// computer-use code in `tools/ui` that prove they can fail.
//
// A check that reads the source as text can stop working without anyone
// noticing: a pattern that no longer matches, a folder that moved, a scan
// that reads no files. It then reports a clean tree. So:
//
// - Each rule carries its own must-catch and must-pass lines. The self-test
//   runs the same `flags` function the real scan runs, never a copy. A rule
//   that misses a must-catch line, flags a must-pass line or has no fixtures
//   fails before it scans anything.
// - Finding nothing to scan (no files, or only empty ones) fails, not passes.
// - Every finding prints as `file:line: [rule] text`.
//
// Test-only: this helper lives in `__tests__`, imports only Node built-ins,
// and nothing outside the tests imports it. It therefore runs with the other
// source guards in `npm run check:guards` (and so in `npm run check:changed`).

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export interface SourceRule {
  readonly id: string;
  /** What the rule protects, for the failure message. */
  readonly why: string;
  /** True when one source line breaks the rule. The self-test and the real scan both call this. */
  readonly flags: (line: string) => boolean;
  readonly mustCatch: readonly string[];
  readonly mustPass: readonly string[];
}

export interface SourceFile {
  /** Repository-relative path with forward slashes, as findings print it. */
  readonly path: string;
  readonly text: string;
}

export interface RuleRun {
  /** The rule itself is broken, or there was nothing to scan. */
  readonly problems: readonly string[];
  /** `file:line: [rule] text` for every line the rule flags. */
  readonly findings: readonly string[];
}

/** Problems with the rule's own fixtures. Empty means it caught every must-catch line and left every must-pass line. */
export function selfTest(rule: SourceRule): string[] {
  const problems: string[] = [];
  if (rule.mustCatch.length === 0) problems.push(`[${rule.id}] has no must-catch lines, so it cannot show that it fails`);
  if (rule.mustPass.length === 0) problems.push(`[${rule.id}] has no must-pass lines, so it cannot show that it passes`);
  for (const line of rule.mustCatch) if (!rule.flags(line)) problems.push(`[${rule.id}] missed a must-catch line: ${line}`);
  for (const line of rule.mustPass) if (rule.flags(line)) problems.push(`[${rule.id}] flagged a must-pass line: ${line}`);
  return problems;
}

/** Every flagged line in the files, as `file:line: [rule] text`. */
export function scan(rule: SourceRule, files: readonly SourceFile[]): string[] {
  return files.flatMap((file) =>
    file.text.split(/\r?\n/).flatMap((line, index) => (rule.flags(line) ? [`${file.path}:${index + 1}: [${rule.id}] ${line.trim()}`] : [])),
  );
}

/** Self-test first, then the real scan. Finding no files, or only empty ones, is a problem, not a pass. */
export function runRule(rule: SourceRule, files: readonly SourceFile[]): RuleRun {
  const problems = selfTest(rule);
  if (problems.length > 0) return { problems, findings: [] };
  if (!files.some((file) => file.text.trim().length > 0)) return { problems: [`[${rule.id}] found nothing to scan`], findings: [] };
  return { problems: [], findings: scan(rule, files) };
}

export const REPO_ROOT = path.resolve(__dirname, "../../..");
const SOURCE_EXTENSIONS = /\.(?:ts|tsx|mts|mjs|cjs|js)$/;

export function readSource(full: string): SourceFile {
  return { path: path.relative(REPO_ROOT, full).split(path.sep).join("/"), text: readFileSync(full, "utf8") };
}

/** The runtime sources under `tools/ui`: every script file outside `__tests__`, in a fixed order. */
export function toolsUiSources(): SourceFile[] {
  const out: SourceFile[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) {
        if (name !== "__tests__" && name !== "node_modules") walk(full);
      } else if (SOURCE_EXTENSIONS.test(name)) {
        out.push(readSource(full));
      }
    }
  };
  walk(path.join(REPO_ROOT, "tools/ui"));
  return out;
}

/** A comment-only line presses nothing and registers nothing. A trailing comment on a code line still counts. */
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;

// ---------------------------------------------------------------------------
// No press by label
// ---------------------------------------------------------------------------
//
// Controls are pressed only by a ref or point from the current look, chosen by
// the agent and passed through policy. A line is flagged when a string,
// template or regex literal holds an approval word AND the same line reads a
// control's label or text, uses a text locator, or presses something. Text
// patterns see one line: a word list kept in a constant on another line is not
// caught (an open question on #3514 asks whether this should become an ESLint
// rule).

const APPROVAL_WORD =
  /\b(?:approv\w*|appl(?:y|ies|ied|ying)|accept\w*|confirm\w*|ok(?:ay)?|continu\w*|agree\w*|sign(?:s|ed|ing)?|allow\w*|submit\w*|purchas\w*)\b/i;
const STRING_LITERAL = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
const REGEX_LITERAL = /(?:^|[=(,:[!&|?{};>]|\breturn)\s*\/((?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n[])+)\/[dgimsuyv]*/g;
const READS_LABEL = /\.(?:name|label|labels|text|innerText|textContent|title|ariaLabel|accessibleName)\b|\b(?:name|label|text|title)\s*:|aria-label/;
const TEXT_LOCATOR = /\bgetBy(?:Text|Label|Role|Title|AltText|PlaceholderText)\b|:has-text\(|:text\(|["'`]text=|contains\(\s*(?:text\(\)|\.)/;
const PRESSES = /\b(?:click|dblclick|press|tap|invoke|activate|submit|dispatchEvent)\w*\s*\(/i;

function literalHoldsApprovalWord(line: string): boolean {
  for (const match of line.matchAll(STRING_LITERAL)) if (APPROVAL_WORD.test(match[2] ?? "")) return true;
  for (const match of line.matchAll(REGEX_LITERAL)) if (APPROVAL_WORD.test(match[1] ?? "")) return true;
  return false;
}

export const NO_PRESS_BY_LABEL: SourceRule = {
  id: "no-press-by-label",
  why: "a control chosen by its label could click straight through an approval card or licence prompt that lacks its marker",
  flags: (line) =>
    !COMMENT_LINE.test(line) && literalHoldsApprovalWord(line) && (READS_LABEL.test(line) || TEXT_LOCATOR.test(line) || PRESSES.test(line)),
  mustCatch: [
    `const target = nodes.find((node) => /^(ok|confirm|continue|apply)$/i.test(node.name));`,
    `if (["OK", "Confirm", "Continue"].includes(control.label)) await control.click();`,
    `await page.getByRole("button", { name: "Approve" }).click();`,
    `await page.getByText("I agree").click();`,
    `await page.click('button:has-text("Apply")');`,
    `await driver.press("text=Continue");`,
    `const ok = buttons.filter((b) => b.textContent?.trim() === "Accept all");`,
    `await driver.click(\`//button[contains(., 'Submit')]\`);`,
    `if (node.innerText.toLowerCase().startsWith("sign")) await node.click();`,
    `const buy = tree.nodes.find((n) => n.accessibleName === "Purchase");`,
    `return /allow|accept/i.test(element.title);`,
    `await invoke(dialog, "Okay");`,
    `await driver.clickAt(x, y); if (node.name === "OK") return; // a trailing comment does not hide the line`,
  ],
  mustPass: [
    `await driver.clickAt(point.x, point.y);`,
    `return refuse("target_not_allowed", "target.allowed_list");`,
    `if (!root) continue;`,
    `await transport.send("Page.handleJavaScriptDialog", { accept: false }, sessionId);`,
    `await transport.send("Fetch.continueRequest", { requestId }, sessionId);`,
    `const named = nodes.filter((node) => node.role === "button" && node.name.length > 0);`,
    `export const INPUT_ACTIONS = new Set(["scroll", "click", "type", "key"]);`,
    `const label = node.name ?? "(no name)";`,
    ` * Pure fail-closed evaluator for pixel clicks (\`approvalUnderPoint\`).`,
    `// never click(\`Approve\`) by its name`,
  ],
};

// ---------------------------------------------------------------------------
// No MCP tool
// ---------------------------------------------------------------------------

export const NO_MCP_TOOL: SourceRule = {
  id: "no-mcp-tool",
  why: "the computer-use code adds no MCP tool (#3449); the core pack stays at ten tools or fewer",
  flags: (line) => !COMMENT_LINE.test(line) && /\.(?:registerTool|tool)\(\s*["'`]/.test(line),
  mustCatch: [`server.registerTool("bim_screen_look", schema, handler);`, `mcp.tool('click', {}, run);`, "server.tool(`type`, {}, run);"],
  mustPass: [`const tool = pickTool(name);`, `// no tool is registered here: server.tool("x")`, `tools.push(describeTool(entry));`],
};

export const SOURCE_RULES: readonly SourceRule[] = [NO_PRESS_BY_LABEL, NO_MCP_TOOL];
