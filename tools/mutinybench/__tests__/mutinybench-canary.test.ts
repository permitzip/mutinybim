/**
 * @jest-environment node
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { CANARY_GUID, CANARY_TEXT, hasCanary, scanForCanary, withoutCanary } from "../canary";
import { RequestSetError, parseRequestSet } from "../plan";
import { renderPrompt } from "../command";

// The canary marks every file of the public request set, is found by scan, and never reaches the agent.

const REQUESTS = path.join(__dirname, "..", "requests");
const REPO = path.join(__dirname, "..", "..", "..");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
}

describe("the canary", () => {
  test("every file of the public request set carries it", () => {
    const files = filesUnder(REQUESTS);
    expect(files.length).toBeGreaterThan(150);
    const unmarked = files.filter((f) => !hasCanary(readFileSync(f, "utf8"))).map((f) => path.relative(REQUESTS, f));
    expect(unmarked).toEqual([]);
  });

  test("a request set's canary line isn't a request, and no request's text or prompt holds it", () => {
    for (const file of readdirSync(REQUESTS).filter((f) => f.endsWith(".jsonl"))) {
      const text = readFileSync(path.join(REQUESTS, file), "utf8");
      expect(JSON.parse(text.split(/\r?\n/)[0] as string)).toEqual({ canary: CANARY_TEXT });
      const requests = parseRequestSet(text);
      expect(requests.length).toBeGreaterThan(0);
      for (const r of requests) {
        expect(r.id).toBeTruthy();
        expect(hasCanary(r.request)).toBe(false);
        expect(hasCanary(renderPrompt("Model {model_id}.\n{request}", r.request, r.model))).toBe(false);
      }
    }
  });

  test("a request whose text holds the canary is refused", () => {
    const line = JSON.stringify({ id: "X-01", task: "question", model: "empty", request: `Hello ${CANARY_GUID}` });
    expect(() => parseRequestSet(line)).toThrow(RequestSetError);
    expect(() => parseRequestSet(line)).toThrow(/canary/);
  });

  test("a script loses its canary comment before it is sent anywhere", () => {
    const source = `// ${CANARY_TEXT}\r\n// Reference solution.\r\nexport default 1;\n`;
    expect(withoutCanary(source)).toBe("// Reference solution.\r\nexport default 1;\n");
    expect(withoutCanary("export default 2;\n")).toBe("export default 2;\n");
    for (const file of filesUnder(REQUESTS).filter((f) => f.endsWith(".ts"))) expect(hasCanary(withoutCanary(readFileSync(file, "utf8")))).toBe(false);
  });

  test("scan finds the request set and nothing in the product: prompts, examples, the script reference, docs", () => {
    const requests = scanForCanary([REQUESTS], REPO);
    expect(requests.hits.length).toBe(requests.files);
    const product = scanForCanary([path.join(REPO, "packages"), path.join(REPO, "docs"), path.join(REPO, "llms.txt"), path.join(REPO, "AGENTS.md")], REPO);
    expect(product.files).toBeGreaterThan(1000);
    expect(product.hits).toEqual([]);
  });
});
