/**
 * @jest-environment node
 *
 * bim_validation_issues checks every element on the thread that answers
 * everyone, so it runs in turns, with the answer it gives in one piece.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asElementId, type ModelState, type Wall } from "@permitzip/bim-kernel";
import { validationIssues } from "@permitzip/bim-sync";
import { LOCAL_SCHEMAS, createBimToolServer, type BimToolHost } from "../src";
import { createLocalHost, startInMemoryModelServer } from "../src/local";
import { GRID_DUCTS, GRID_PIPES, crossingGridModel } from "../testing/crossing-grid";

/** How long each element's check is made to take. A turn of 12 ms holds three; the two over allow for one already begun. */
const SLOW_MS = 5;
const PER_TURN = 5;

it("answers others while it checks the model, with the answer it gives in one piece", async () => {
  installFirstPartyAddOns();
  const server = startInMemoryModelServer();
  const grid = crossingGridModel("grid");
  // A wall too short to build: the issue the report must name.
  const stub: Wall = { id: asElementId("stub"), kind: "wall", levelId: "L1", start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, thickness: 100, height: 3000, wallType: "partition" };
  const model: ModelState = { ...grid, elements: { ...grid.elements, stub } };
  await server.seed(grid);
  const local = createLocalHost({ server, repoRoot: resolve(__dirname, "../../..") });

  const turns: number[] = [0];
  // Every element's check reads the settings once, first.
  const slow = Object.defineProperty({ ...model }, "settings", {
    enumerable: true,
    get() {
      turns[turns.length - 1]! += 1;
      for (const until = performance.now() + SLOW_MS; performance.now() < until;);
      return model.settings;
    },
  });
  const host: BimToolHost = { ...local, withArea: (extra, args, work) => local.withArea(extra, args, (session, level) => work({ ...session, model: () => slow }, level)) };
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "validation-in-turns", version: "1.0.0" });
  await Promise.all([createBimToolServer({ schemas: LOCAL_SCHEMAS, host }).connect(b), client.connect(a)]);

  let watching = true;
  const other = () => {
    turns.push(0);
    if (watching) setTimeout(other, 0);
  };
  setTimeout(other, 0);
  const answer = await client.callTool({ name: "bim_validation_issues", arguments: { model_id: "grid" } });
  watching = false;
  const report = JSON.parse((answer.content as { readonly text: string }[])[0]!.text) as object;
  await client.close();
  local.dispose();
  await server.close();

  expect(turns.reduce((sum, n) => sum + n, 0)).toBeGreaterThanOrEqual(GRID_DUCTS + GRID_PIPES);
  expect(Math.max(...turns)).toBeLessThanOrEqual(PER_TURN);
  const once = validationIssues(model);
  expect(once.total).toBeGreaterThan(0);
  expect(report).toMatchObject(JSON.parse(JSON.stringify(once)) as object);
}, 60_000);
