/** @jest-environment node */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { asRevision, DEFAULT_SETTINGS, exampleFoldingLeaves, isPartModel3, type BimElement } from "@permitzip/bim-kernel";
import { createBimToolServer, LOCAL_SCHEMAS } from "../src";
import { createLocalHost, startInMemoryModelServer } from "../src/local";

const raw = (id: string, kind: string, data: object) => ({ id, kind, version: 1, authoredRev: {}, ...data } as BimElement);
function modelRows() {
  const leaf = exampleFoldingLeaves();
  if (!leaf.model || !isPartModel3(leaf.model)) throw Error("Expected articulated leaves");
  const at = { x: 0, y: 0, z: 0 };
  const drive = {
    ...leaf, positions: [], instanceParams: [
      ...leaf.instanceParams,
      { name: "key", label: "Key", kind: "length", formula: "28 * 1" },
      { name: "transfer", label: "Transfer", kind: "length", formula: "key * 1.5" },
    ],
    model: { ...leaf.model, closures: [], joints: [
      { id: "slide", name: "Slide", kind: "prismatic", parent: "ground", child: "first", axis: { at, along: "x" }, value: { param: "key" } },
      { id: "turn", name: "Turn", kind: "revolute", parent: "ground", child: "second", axis: { at, along: "z" }, value: 12.5 },
    ] },
  };
  const part = (id: string, typeId: string, x: number, y: number, extra = {}) => raw(id, "part", {
    typeId, levelId: "L", mark: id, position: { x, y }, offsetMm: 0, rotationDeg: 0, values: {}, ...extra,
  });
  const box = {
    familyName: "Bay", typeName: "Block", category: "generic", typeParams: [], typeValues: {}, instanceParams: [],
    geometry: [{ kind: "box", center: [0, 0, 0], size: [10, 10, 10] }], symbol: [], connectors: [], tagFields: [],
    source: { kind: "builtin", libraryVersion: "1" },
  };
  return [
    raw("L", "level", { name: "Floor", elevationMm: 0 }),
    raw("drive-type", "part_type", { definition: drive }), part("drive", "drive-type", 5000, 5000),
    raw("box", "part_type", { definition: box }), part("post", "box", 38, 0),
    raw("guide-type", "part_type", { definition: { ...box, datumFrames: [{ name: "Rail", originMm: [0, 100, 0], yawDeg: 0 }] } }),
    raw("shoe-type", "part_type", { definition: { ...box, datumFrames: [{ name: "Shoe", originMm: [0, 0, 0], yawDeg: 0 }] } }),
    part("guide", "guide-type", 0, -100),
    part("shoe", "shoe-type", 0, 0, { straightSlider: {
      format: "mutiny.straight-slider.v1", parent: { partId: "guide", frame: "Rail" }, childFrame: "Shoe",
      from: { name: "Home", travelMm: 0 }, to: { name: "Away", travelMm: 70 }, parked: "Home",
    } }),
  ];
}

it("CE-028 keeps exact Moves units alongside display text and separates a sampled pose from a travel check", async () => {
  const models = startInMemoryModelServer();
  await models.seed({ modelId: "bay", revision: asRevision(0), elements: Object.fromEntries(modelRows().map(e => [e.id, e])), connections: [], settings: DEFAULT_SETTINGS });
  const host = createLocalHost({ server: models, repoRoot: process.cwd() });
  const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS });
  const client = new Client({ name: "read-motion", version: "1" });
  const call = async (name: string, args: object) => {
    const response = await client.callTool({ name, arguments: { model_id: "bay", ...args } });
    const text = (response.content as { text: string }[])[0]!.text;
    if (response.isError) throw Error(text);
    return JSON.parse(text);
  };
  try {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const source = `import { defineScript, workcells } from "@permitzip/bim-script";
      export default defineScript({kind:"layout",reads:{all:true},parameters:{},run(ctx){
        ctx.report("travel",workcells.checkSavedSlide(ctx,"shoe"));
      }});`;
    const result = await call("bim_run_script", { script: { source, reads: { all: true } } });
    expect(result).toMatchObject({ status: "reported", nothing_changed: true, report: [{ label: "travel", value: {
      status: { state: "aligned", resolution: { to: { travelMm: 70, childOriginMm: [70, 0, 0], yawDeg: 0 } } },
      check: { answer: { state: "blocked", contacts: [{ obstacleId: "post", enterMm: 28, exitMm: 48 }], firstContactMm: null } },
    } }] });
    const response = await call("bim_query_elements", { ids: ["drive", "post", "shoe"] });
    const row = (id: string) => response.rows.find((r: { id: string }) => r.id === id);
    expect(row("post")).not.toHaveProperty("moves");
    expect(row("drive")).toMatchObject({
      facts: { key: '1"', transfer: '1.75"' },
      moves: {
        scope: "sampled", path: "not-proven",
        parameters: { key: { value: 28, unit: "mm" }, transfer: { value: 42, unit: "mm" } },
        joints: expect.arrayContaining([
          expect.objectContaining({ id: "slide", child: "first", translationMm: 28 }),
          expect.objectContaining({ id: "turn", child: "second", angleDeg: 12.5 }),
        ]),
        bodies: expect.arrayContaining([expect.objectContaining({ id: "first", translationMm: [28, 0, 0] })]),
      },
    });
    expect(row("shoe").moves).toMatchObject({ slider: { parked: "Home", from: { travelMm: 0 }, to: { travelMm: 70 } } });
    expect((await models.head("bay"))?.revision).toBe(0);
  } finally {
    await client.close();
    await server.close();
    host.dispose();
    await models.close();
  }
}, 120000);
