/**
 * @jest-environment node
 *
 * A large apply answers in a few KB. A script that drew 580 elements in one
 * step used to answer with ~30 KB: every id in `changedIds`, every id again
 * in `message`, then the whole step-by-step `summary` twice. The answer now
 * names the first ids, counts the rest, and folds repeated summary lines,
 * while an edit within the caps answers exactly as before.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { ElementId } from "@permitzip/bim-kernel";
import type { AgentEditResult } from "@permitzip/bim-sync";
import {
  LOCAL_SCHEMAS,
  MAX_CHANGED_IDS,
  MAX_SUMMARY_LINES,
  MESSAGE_CHANGED_IDS,
  compactSummary,
  createBimToolServer,
  editResultBody,
  stringifyToolJson,
  withRefusalShape,
} from "../src";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel, type LocalModelServer } from "../src/local";

type Body = Record<string, unknown>;
const REPO_ROOT = resolve(__dirname, "../../..");
/** "A few KB": the whole answer an agent reads for a 600-element apply. */
const ANSWER_BUDGET_CHARS = 4_000;

const ids = (n: number) => Array.from({ length: n }, (_, i) => `wall-3f2a9c-${i + 1}` as ElementId);
const drewLines = (n: number) =>
  Array.from({ length: n }, (_, i) => `Drew ${4 + (i % 35)} walls on Level ${1 + (i % 6)}, closed`);

function saved(changedIds: readonly ElementId[], summary?: readonly string[]): AgentEditResult {
  return { status: "saved", revision: 2, rebased: false, changedIds, ...(summary ? { summary } : {}) };
}

describe("editResultBody: a large apply answers in a few KB with the true counts", () => {
  it("a small apply answers exactly as before", () => {
    const body = editResultBody(saved(["wall-1", "wall-2"] as ElementId[], ["Add walls: 1 step", "Drew 2 walls on Level 1"]), "demo");
    expect(body).toEqual({
      status: "saved",
      revision: 2,
      rebased: false,
      changedIds: ["wall-1", "wall-2"],
      summary: ["Add walls: 1 step", "Drew 2 walls on Level 1"],
      message: "Saved as Rev 2. Changed: wall-1, wall-2. Add walls: 1 step. Drew 2 walls on Level 1.",
      model_id: "demo",
    });
  });

  it("an apply of exactly the caps is not cut", () => {
    const body = editResultBody(saved(ids(MAX_CHANGED_IDS), drewLines(12)), "demo") as Body;
    expect(body.changedIds).toHaveLength(MAX_CHANGED_IDS);
    expect(body).not.toHaveProperty("changedIdCount");
    expect(body.summary).toEqual(drewLines(12));
    expect(body).not.toHaveProperty("summaryLineCount");
  });

  it("600 creates and 125 summary lines: ids capped, message short, summary folded, counts true", () => {
    const all = ids(600);
    const summary = ["Site model: 125 steps", ...drewLines(125)];
    const body = editResultBody(saved(all, summary), "demo") as Body;
    const answer = stringifyToolJson(body);
    expect(answer.length).toBeLessThan(ANSWER_BUDGET_CHARS);

    // Same field, same type, the first ids; the true total beside it.
    expect(body.changedIds).toEqual(all.slice(0, MAX_CHANGED_IDS));
    expect(body.changedIdCount).toBe(600);
    expect(body.changedIdsTruncated).toBe(true);
    expect(body.changed_ids_hint).toEqual(expect.stringContaining("bim_query_elements"));

    // The message names ten ids, counts the rest, and does not repeat the summary.
    const message = String(body.message);
    expect(message).toContain(`Changed: ${all.slice(0, MESSAGE_CHANGED_IDS).join(", ")} … and 590 more (600 in all).`);
    expect(message).not.toContain(all[MESSAGE_CHANGED_IDS] as string);
    expect(message).not.toContain("Drew ");
    expect(message.length).toBeLessThan(600);

    // 125 near-identical step lines fold into one, with the true line count.
    expect(body.summaryLineCount).toBe(126);
    expect(body.summary).toEqual(["Site model: 125 steps", "Drew 4–38 walls on Level 1–6, closed ×125"]);
  });

  it("a summary of many different lines is capped with a count", () => {
    const different = Array.from({ length: 60 }, (_, i) => `Placed door type ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? String.fromCharCode(65 + Math.floor(i / 26)) : ""}`);
    const folded = compactSummary(different);
    expect(folded).toHaveLength(MAX_SUMMARY_LINES);
    expect(folded.at(-1)).toBe(`… and ${60 - (MAX_SUMMARY_LINES - 1)} more different lines`);
  });

  it("numbers inside ids are not folded", () => {
    const lines = Array.from({ length: 13 }, (_, i) => `Drew wall wall-a1-${i + 1} on Level 1`);
    expect(compactSummary(lines)).toEqual(lines);
  });

  it("a refusal or conflict naming many elements lists the first ones and counts them all", () => {
    const refused = editResultBody({ status: "refused", code: "overlap", message: "Walls overlap", elementIds: ids(600), latestRevision: 2 }, "demo");
    const answer = JSON.parse(stringifyToolJson(withRefusalShape(refused))) as Body;
    expect(answer.element_ids).toEqual(ids(MAX_CHANGED_IDS));
    expect(answer.elementIdCount).toBe(600);
    expect(JSON.stringify(answer).length).toBeLessThan(ANSWER_BUDGET_CHARS);
    const few = editResultBody({ status: "conflict", message: "Changed by someone else", elementIds: ids(2), withActor: null, withRevision: 3, latestRevision: 3 }, "demo") as Body;
    expect(few.elementIds).toEqual(ids(2));
    expect(few).not.toHaveProperty("elementIdCount");
  });

  it("observed writes are capped with their true counts", () => {
    const result: AgentEditResult = {
      ...(saved(ids(600)) as Extract<AgentEditResult, { status: "saved" }>),
      confirmedWrites: { coverage: "whole-model", updatedIds: ids(600), removedIds: [], addedConnectionIds: [], removedConnectionIds: [], modelSettingsChanged: false },
    };
    const writes = (editResultBody(result, "demo") as Body).confirmedWrites as Body;
    expect(writes.updatedIds).toHaveLength(MAX_CHANGED_IDS);
    expect(writes.updatedIdsCount).toBe(600);
    expect(writes.removedIds).toEqual([]);
    expect(writes).not.toHaveProperty("removedIdsCount");
  });
});

/** 150 closed rooms of 3, 4 and 5 walls, far apart: 600 walls in one undo step. */
const SITE_SCRIPT = [
  'import { defineScript } from "@permitzip/bim-script";',
  "export default defineScript({",
  '  kind: "layout",',
  "  reads: { levels: true },",
  "  parameters: {},",
  "  run(ctx) {",
  '    ctx.label("Draw 150 rooms");',
  "    for (let i = 0; i < 150; i++) {",
  "      const sides = 3 + (i % 3);",
  "      const cx = (i % 15) * 20000;",
  "      const cy = Math.floor(i / 15) * 20000;",
  "      const points = Array.from({ length: sides }, (_, k) => ({",
  "        x: Math.round(cx + 5000 * Math.cos((2 * Math.PI * k) / sides)),",
  "        y: Math.round(cy + 5000 * Math.sin((2 * Math.PI * k) / sides)),",
  "      }));",
  '      ctx.edit({ type: "create_elements", idPrefix: `room-${i}-wall`, kind: "wall", levelId: "level-1", size: { thicknessMm: 200, heightMm: 3000 }, points, closed: true });',
  "    }",
  "  },",
  "});",
  "",
].join("\n");

function textOf(result: unknown): string {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  return content[0]?.text ?? "";
}

describe("bim_run_script and bim_apply_output: 600 walls in one step answer in a few KB", () => {
  let models: LocalModelServer;

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
  });
  afterAll(() => models.close());

  it("previews and applies 600 walls with short answers and true counts", async () => {
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "ask" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const client = new Client({ name: "large-apply", version: "1.0.0" }, { capabilities: { elicitation: {} } });
    client.setRequestHandler(ElicitRequestSchema, async () => ({ action: "accept", content: { approve: true } }));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    try {
      const previewText = textOf(await client.callTool({ name: "bim_run_script", arguments: { model_id: "demo", script: { source: SITE_SCRIPT, reads: { levels: true } } } }));
      const preview = JSON.parse(previewText) as Body;
      expect(preview).toMatchObject({ status: "previewed", steps: 150, changes: { creates: 600, edits: 0, deletes: 0 } });
      // The preview counts the changes; it never lists them.
      expect(previewText.length).toBeLessThan(ANSWER_BUDGET_CHARS);

      const applyWith = preview.apply_with as { tool: string; args: Body };
      const appliedText = textOf(await client.callTool({ name: applyWith.tool, arguments: applyWith.args }));
      const applied = JSON.parse(appliedText) as Body;
      expect(applied).toMatchObject({ status: "saved", changedIdCount: 600, changedIdsTruncated: true, summaryLineCount: 151 });
      expect(applied.changedIds).toHaveLength(MAX_CHANGED_IDS);
      expect(applied.summary).toEqual([
        "Draw 150 rooms: 150 steps",
        "Drew 3–5 walls on Level 1, closed ×150",
      ]);
      expect(String(applied.message)).toContain("… and 590 more (600 in all).");
      expect(appliedText.length).toBeLessThan(ANSWER_BUDGET_CHARS);

      const head = await models.head("demo");
      expect(Object.values(head?.elements ?? {}).filter((e) => e.kind === "wall")).toHaveLength(600);
    } finally {
      await client.close();
    }
  }, 180_000);
});
