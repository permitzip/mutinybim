/** @jest-environment node */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DEFAULT_SETTINGS, paragraphsFromPlain, type ElementId, type ModelState } from "@permitzip/bim-kernel";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer } from "@permitzip/bim-mcp/local";

it("queries note, mask and tag facts without expanding an entire drawing (#1144)", async () => {
  const base = { kind: "drawing_item", ownerId: "detail" as ElementId, version: 1, authoredRev: {}, points: [{ x: 12, y: 7 }] } as const;
  const model: ModelState = {
    modelId: "review", revision: 0 as ModelState["revision"], settings: DEFAULT_SETTINGS, connections: [],
    elements: {
      note: { ...base, id: "note" as ElementId, shape: "text", note: {
        space: "model", box: { width: 50, height: null, rotation: 0 }, lineSpacing: 1,
        paragraphs: paragraphsFromPlain("Verify\n" + "load ".repeat(80)),
      } },
      mask: { ...base, id: "mask" as ElementId, shape: "region", fill: { pattern: "solid", masking: true }, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] },
      tag: { ...base, id: "tag" as ElementId, shape: "tag", tag: { elementId: "panel", template: "mark", leader: false } },
    },
  };
  const models = startInMemoryModelServer();
  const client = new Client({ name: "drawing-facts", version: "1" });
  try {
    await models.seed(model);
    const host = createLocalHost({ server: models, repoRoot: resolve(__dirname, "../../.."), approve: "ask" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const response = await client.callTool({ name: "bim_query_elements", arguments: { model_id: "review", kinds: ["drawing_item"] } });
    const content = response.content as { text: string }[];
    const rows = (JSON.parse(content[0]?.text ?? "{}") as { rows: { id: string; facts: Record<string, unknown> }[] }).rows;
    const facts = Object.fromEntries(rows.map(row => [row.id, row.facts]));
    expect(facts.note).toMatchObject({ shape: "text", owner_id: "detail", anchor_x_mm: 12, anchor_y_mm: 7, text_truncated: true });
    expect(facts.note?.text).toMatch(/^Verify\nload/);
    expect(facts.note?.text).toHaveLength(160);
    expect(facts.mask).toMatchObject({ shape: "region", fill_pattern: "solid", masking: true });
    expect(facts.mask).not.toHaveProperty("text");
    expect(facts.tag).toMatchObject({ shape: "tag", tagged_element_id: "panel" });
  } finally {
    await client.close();
    await models.close();
  }
}, 60000);
