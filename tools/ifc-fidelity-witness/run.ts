import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_SETTINGS, asRevision, canonicalJson, planCommit, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { exportIfc, readIfcSource } from "@permitzip/bim-ifc";
import { runExample } from "@permitzip/bim-mcp/examples";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { IfcText, hostModel, mechanicalAndSprinkler } from "../../packages/bim-ifc/__tests__/i9-fixtures";
import { landImportOnBranch } from "../../services/bim-authority/src/import/land";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const ACTOR = { id: "witness", name: "Synthetic proof author", kind: "human" } as const;
const PROJECT = { id: "ifc-structured-fidelity", name: "Synthetic IFC fidelity witness" };
const TIME = "2026-12-06T00:00:00";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

function nativeStructure() {
  let model: ModelState = { modelId: "native-structure-witness", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const steps: Command[] = [
    { type: "create_level", levelId: "level", name: "Level 1", elevationMm: 0 },
    { type: "create_element", elementId: "deck", kind: "slab", levelId: "level", classId: "struct.floor_deck",
      size: { thicknessMm: 200 }, placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }] } },
    { type: "create_element", elementId: "beam", kind: "beam", levelId: "level", classId: "struct.beam_steel",
      values: { "struct.section": "W12x26", mark: "WB1" }, placement: { kind: "line", start: { x: 800, y: 1500 }, end: { x: 5800, y: 1500 } } },
    { type: "set_element_placement", elementId: "beam", placement: { kind: "line", levelId: "level",
      start: { x: 800, y: 1500 }, end: { x: 5800, y: 1500 }, startOffsetMm: 750, endOffsetMm: 750, lateral: "center", vertical: "center" } },
  ];
  for (const [i, command] of steps.entries()) {
    const outcome = withUpgradePolicy(() => true, () =>
      planCommit(model, [], { command, baseRevision: model.revision, actor: ACTOR, idempotencyKey: `witness-${i}` }));
    if (!outcome.ok) throw new Error(outcome.error.message);
    model = outcome.model;
  }
  return model;
}

function foreignStructure() {
  const text = IfcText.start("mm");
  text.storey("Level 1", 0);
  const profile = text.polygon([[0, 0], [6000, 0], [6000, 4000], [0, 4000]]);
  const floor = text.product("Level 1", "IFCSLAB", "Level floor", [0, 0, -200], text.body([text.extrude(profile, 200)]), ".FLOOR.");
  text.product("Level 1", "IFCSLAB", "Raised floor", [0, 5000, 300], text.body([text.extrude(profile, 100)]), ".FLOOR.");
  text.product("Level 1", "IFCBEAM", "Unknown section beam", [0, 2500, 1250],
    text.body([text.extrude(text.rect(300, 500), 6000, text.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]))]), ".BEAM.");
  text.pset("Pset_WitnessForeign", [floor], { ContractComment: "Synthetic external treatment" });
  return text.text();
}

interface Fixture {
  readonly name: string;
  readonly text: string;
  readonly selectors: readonly { readonly label: string; readonly sourceName?: string; readonly globalId?: string }[];
}

async function fixtures(): Promise<readonly Fixture[]> {
  const structure = exportIfc({ model: nativeStructure(), project: PROJECT, timeStamp: TIME });
  const script = await readFile(path.join(REPO, "packages/bim-script/examples/rooftop-unit.ts"), "utf8");
  const nativeRuns = (await runExample(script, { repoRoot: REPO, modelId: "native-run-witness" })).model;
  const runs = exportIfc({ model: nativeRuns, project: PROJECT, timeStamp: TIME });
  return [
    { name: "native-structure", text: structure.text, selectors: ["deck", "beam"].map((id) => ({ label: id, globalId: structure.report.globalIds[id] })) },
    { name: "native-runs", text: runs.text, selectors: Object.values(nativeRuns.elements).flatMap((element) =>
      element.kind === "run_segment" ? [{ label: element.id, globalId: runs.report.globalIds[element.id] }] : []) },
    { name: "foreign-structure", text: foreignStructure(), selectors: ["Level floor", "Raised floor", "Unknown section beam"].map((n) => ({ label: n, sourceName: n })) },
    { name: "foreign-runs", text: mechanicalAndSprinkler().text, selectors: ["Duct 1", "Duct 2", "Branch line"].map((n) => ({ label: n, sourceName: n })) },
  ];
}

async function capture(fixture: Fixture, destination: string) {
  const main = hostModel();
  const host = await InMemoryBranchHost.start(main);
  const open = async (id: string) => {
    const branch = await host.open(id);
    if (!branch) throw new Error(`The synthetic branch ${id} could not open.`);
    return branch.sequencer;
  };
  const result = await landImportOnBranch({
    createBranch: (input) => host.registry.create({ ...input, baseModelId: main.modelId }),
    closeBranch: async (id) => { await host.registry.close(id); },
    openBranch: open,
  }, {
    main, actor: ACTOR, branchName: "Structured IFC evidence", referenceId: "synthetic-reference",
    sourceKey: "witness", source: readIfcSource(fixture.text, {
      sourceId: fixture.name, label: fixture.name, disciplines: ["architecture", "structure", "mechanical"], collectObjectEvidence: true,
    }),
  });
  if (result.status !== "done") throw new Error(`${fixture.name} did not land an import branch.`);
  const head = await (await open(result.branch.modelId)).head();
  const reexport = exportIfc({ model: head, project: PROJECT, timeStamp: TIME });
  if (canonicalJson(await host.main.store.head()) !== canonicalJson(main)) throw new Error("Main changed while exercising the witness.");
  const files = {
    "source.ifc": fixture.text, "landed.ifc": reexport.text,
    "landed.json": canonicalJson(head) + "\n", "import-report.json": canonicalJson(result.report) + "\n",
    "reexport-ids.json": canonicalJson(reexport.report.globalIds) + "\n",
  };
  const dir = path.join(destination, fixture.name);
  await mkdir(dir);
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(dir, name), text, { flag: "wx" });
  return { name: fixture.name, selectors: fixture.selectors, requestedBranch: result.branch.modelId, revision: head.revision,
    artifacts: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, hash(text)])) };
}

async function main() {
  const dest = process.argv[2];
  if (!dest || process.argv.length !== 3) throw new Error("Usage: node --import tsx tools/ifc-fidelity-witness/run.ts <new-output-folder>");
  // Refuse existing directories and files so the earlier proof cannot be overwritten.
  await mkdir(dest);
  installFirstPartyAddOns();
  const cases = [];
  for (const fixture of await fixtures()) cases.push(await capture(fixture, dest));
  await writeFile(path.join(dest, "manifest.json"), canonicalJson({ schema: "mutiny.ifc-fidelity-witness/1", cases }) + "\n", { flag: "wx" });
  console.log(`Captured ${cases.length} synthetic IFC cases in ${dest}`);
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
