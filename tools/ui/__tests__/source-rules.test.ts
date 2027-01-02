/**
 * @jest-environment node
 *
 * The computer-use source checks in tools/ui prove they can fail before they are trusted (#3514): each
 * self-tests against its own must-catch and must-pass lines with the same function the real scan uses,
 * finding nothing to scan is a failure, and every finding names the file and line.
 */

import path from "node:path";
import {
  NO_MCP_TOOL,
  NO_PRESS_BY_LABEL,
  SOURCE_RULES,
  readSource,
  runRule,
  scan,
  selfTest,
  toolsUiSources,
  type SourceRule,
} from "./source-rules";

const FIXTURE = path.join(__dirname, "fixtures", "press-by-label.bad.txt");

describe("the self-test runner (#3514)", () => {
  const rule: SourceRule = { id: "no-foo", why: "test", flags: (line) => /foo/.test(line), mustCatch: ["foo()"], mustPass: ["bar()"] };

  it("passes a rule that catches its must-catch lines and leaves its must-pass lines", () => {
    expect(selfTest(rule)).toEqual([]);
  });

  it("fails a rule that stopped matching, matches everything, or has no fixtures", () => {
    expect(selfTest({ ...rule, flags: () => false })).toEqual(["[no-foo] missed a must-catch line: foo()"]);
    expect(selfTest({ ...rule, flags: () => true })).toEqual(["[no-foo] flagged a must-pass line: bar()"]);
    expect(selfTest({ ...rule, mustCatch: [], mustPass: [] })).toHaveLength(2);
  });

  it("does not scan with a broken rule, and treats nothing to scan as a failure", () => {
    const files = [{ path: "a.ts", text: "foo()\n" }];
    expect(runRule({ ...rule, flags: () => false }, files)).toEqual({ problems: ["[no-foo] missed a must-catch line: foo()"], findings: [] });
    expect(runRule(rule, [])).toEqual({ problems: ["[no-foo] found nothing to scan"], findings: [] });
    expect(runRule(rule, [{ path: "empty.ts", text: "  \n" }])).toEqual({ problems: ["[no-foo] found nothing to scan"], findings: [] });
  });

  it("names the file and line of every finding", () => {
    expect(runRule(rule, [{ path: "tools/ui/a.ts", text: "bar()\r\n  foo(1)\nbar()\nfoo(2)" }])).toEqual({
      problems: [],
      findings: ["tools/ui/a.ts:2: [no-foo] foo(1)", "tools/ui/a.ts:4: [no-foo] foo(2)"],
    });
  });
});

describe("tools/ui computer-use source rules (#3514)", () => {
  const sources = toolsUiSources();

  it("reads the runtime sources under tools/ui and nothing under __tests__", () => {
    const paths = sources.map((file) => file.path);
    expect(paths).toEqual(expect.arrayContaining(["tools/ui/cdp-browser-driver.ts", "tools/ui/policy-replay.ts", "tools/ui/computer-use/preflight.ts"]));
    expect(paths.every((file) => file.startsWith("tools/ui/") && !file.includes("__tests__"))).toBe(true);
  });

  it.each(SOURCE_RULES.map((rule) => [rule.id, rule] as const))("%s self-tests, then finds nothing in tools/ui", (_id, rule) => {
    expect(runRule(rule, sources)).toEqual({ problems: [], findings: [] });
  });

  it("flags the deliberately bad helper at exactly the lines marked BAD, file and line named", () => {
    const fixture = readSource(FIXTURE);
    const bad = fixture.text.split(/\r?\n/).flatMap((line, index) => (line.includes("// BAD") ? [index + 1] : []));
    expect(bad).toHaveLength(2);
    const findings = scan(NO_PRESS_BY_LABEL, [fixture]);
    expect(findings.map((finding) => Number(/:(\d+): /.exec(finding)?.[1]))).toEqual(bad);
    expect(findings[0]).toMatch(/^tools\/ui\/__tests__\/fixtures\/press-by-label\.bad\.txt:\d+: \[no-press-by-label\] /);
  });

  it("would catch a label-matched press or an MCP tool added to a tools/ui file", () => {
    const planted = { path: "tools/ui/planted.ts", text: 'export const x = 1;\nawait page.getByRole("button", { name: "Confirm" }).click();\nserver.registerTool("bim_screen_click", s, h);\n' };
    expect(runRule(NO_PRESS_BY_LABEL, [...sources, planted]).findings).toEqual([
      'tools/ui/planted.ts:2: [no-press-by-label] await page.getByRole("button", { name: "Confirm" }).click();',
    ]);
    expect(runRule(NO_MCP_TOOL, [...sources, planted]).findings).toEqual([
      'tools/ui/planted.ts:3: [no-mcp-tool] server.registerTool("bim_screen_click", s, h);',
    ]);
  });

  it("keeps the bad helper out of the build: not a script file, so tsc, eslint and jest never load it", () => {
    expect(path.extname(FIXTURE)).toBe(".txt");
    expect(sources.some((file) => file.path.endsWith(".txt"))).toBe(false);
  });
});
