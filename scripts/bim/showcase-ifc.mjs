// Opt-in local Showcase only. No model supplied by a caller receives demo geometry.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { IfcAPI } from "web-ifc";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_CUT_HEIGHT_MM, linkedPlanDisplay, parseBranchModelId } from "@permitzip/bim-kernel";
import { parseArgs, remoteModelServer, startCli } from "@permitzip/bim-mcp/local";
import { cutIfcPlan, IDENTITY4 } from "@permitzip/bim-sheets/ifc-plan";

const port = process.env.BIM_DEV_PORT ?? "3095";
if (!/^\d{1,5}$/.test(port)) throw new Error("Expected a local demo port.");
const address = `ws://127.0.0.1:${port}/sync`;
const MODEL = "showcase-demo";
const options = parseArgs(["--http", "--host", "127.0.0.1", "--port", process.env.BIM_MCP_PORT ?? "3397", "--model", MODEL]);
if ("error" in options) throw new Error(options.error);
installFirstPartyAddOns();
// BIM_SHOWCASE_IFC points at a copy of the studio file to try a replaced link: saving the copy is a new revision.
const file = process.env.BIM_SHOWCASE_IFC ? resolve(process.env.BIM_SHOWCASE_IFC) : fileURLToPath(new URL("./studio.ifc", import.meta.url));
const api = new IfcAPI();
await api.Init();
function studioCut(bytes) {
  const id = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  try {
    return cutIfcPlan(api, id, {
      id: "showcase-architecture", file: "studio.ifc", bytes, discipline: "architecture",
      ifcToHostMetres: IDENTITY4, storeyName: "Level 1", cutAboveLevelMm: DEFAULT_CUT_HEIGHT_MM,
      display: linkedPlanDisplay(),
    }).wallSource;
  } finally {
    api.CloseModel(id);
  }
}
let registered;
/** The link as the file stands now. Its digest is the link's revision, so a replaced file is a new registration. */
function registration() {
  const bytes = readFileSync(file);
  const revision = `sha384:${createHash("sha384").update(bytes).digest("hex")}`;
  if (registered?.revision === revision) return registered;
  const wallCut = studioCut(bytes);
  if (!wallCut.elements.length) throw new Error("The studio IFC cut contains no wall.");
  // The plan cut contains only walls. Add one clearly labelled synthetic ceiling
  // to the opt-in local demo so P-108 can exercise printed overhead context.
  const source = { ...wallCut, revision, elements: [...wallCut.elements, {
    globalId: "showcase-ceiling", name: "Synthetic ceiling for P-108", ifcClass: "IFCCOVERING",
    kind: "covering", box: [-1500, 750, 2400, 2300, 3800, 2450],
  }] };
  return registered = { revision, source };
}
registration();
/**
 * Main reads its link directly. A branch, or a branch of a branch, reads Main's link the way a hosted
 * proposal does: pinned by reads.linkedRevisions or as registered, with a recheck the script tools run
 * after the script and before an approved edit saves. This demo has no sign-in, so the recheck covers the file only.
 */
async function linkedSurfaces(_extra, _project, modelId, _points, pins) {
  const copy = modelId ? parseBranchModelId(modelId) : null;
  if ((copy?.baseModelId ?? modelId) !== MODEL) return { sources: [], note: "This launcher links the studio IFC to showcase-demo only." };
  let now;
  try {
    now = registration();
  } catch (err) {
    return { sources: [], note: `The studio IFC could not be read (${err instanceof Error ? err.message : String(err)}). Linked checks are unverified.` };
  }
  if (!copy) return pins ? { sources: [], note: "Use reads.linkedRevisions on a branch. Main reads its own link." } : { sources: [now.source], note: null };
  if (pins && (pins.length !== 1 || pins[0] !== now.revision)) {
    return { sources: [], note: "The studio IFC changed. Linked checks on this branch are unverified.", currentRevisions: [now.revision] };
  }
  return {
    sources: [now.source], note: null,
    verify: async () => {
      try { return registration().revision === now.revision; } catch { return false; }
    },
  };
}
const started = await startCli(options, fileURLToPath(new URL("../../", import.meta.url)), undefined, {
  server: remoteModelServer(address, options.models),
  where: "local Showcase with the studio IFC",
  linkedSurfaces,
});
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => started.close().then(() => process.exit(0)));
