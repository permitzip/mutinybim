/**
 * @jest-environment node
 *
 * The generated docs stay merge-friendly. Two pull requests that each add a
 * kit function, an example, a command, a calc, a read, a rule or a tool must
 * not both rewrite one shared line. A total ("530 functions") on an index
 * page or in a page intro is such a line: whichever PR merges first makes
 * every other open PR conflict on it. Each item already has its own line on
 * its own page, so no generated index or intro may state a running total.
 */
import { docFiles, REFERENCE_DIR } from "../generate";

/** A running total of things that pull requests add: "530 functions", "81 whole scripts", "168 tools". */
const TOTAL =
  /(?<!at most )\b\d+ (?:functions?|(?:whole )?scripts?|recipes?|worked tasks?|commands?|calc(?:ulation)?s?|reads?|(?:check )?rules?|packs?|tools?|families|add-ons?)\b/;

/** Every index page and intro paragraph the generator writes: the README, llms.txt and each page's first paragraph. */
function sharedLines(files: ReadonlyMap<string, string>): Map<string, string> {
  const shared = new Map<string, string>();
  for (const [path, text] of files) {
    if (path === `${REFERENCE_DIR}/README.md` || path === "llms.txt") {
      shared.set(path, text);
      continue;
    }
    // The intro: the paragraph right after the page's "# Title".
    const intro = text.split(/\n# [^\n]*\n\n/)[1]?.split("\n\n")[0];
    if (intro !== undefined) shared.set(path, intro);
  }
  return shared;
}

describe("generated docs stay merge-friendly", () => {
  it("the pattern catches the totals it is meant to keep out", () => {
    for (const line of ["- Script kit: 530 functions", "- [Example scripts](examples.md): 81 whole scripts to copy", "168 total tools across 12 families", ": 55 calcs.", "138 rules in 9 packs"]) {
      expect(line).toMatch(TOTAL);
    }
    expect("the core MCP server (at most 10 tools)").not.toMatch(TOTAL);
  });

  it("no index page or page intro states a running total", async () => {
    const files = await docFiles();
    const offending = [...sharedLines(files)].flatMap(([path, text]) =>
      text.split("\n").filter((line) => TOTAL.test(line)).map((line) => `${path}: ${line}`),
    );
    expect(offending).toEqual([]);
    // It loads every package and lists every tool: slow on a shared runner.
  }, 120_000);
});
