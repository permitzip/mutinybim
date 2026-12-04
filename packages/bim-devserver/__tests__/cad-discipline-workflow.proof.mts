// SPDX-License-Identifier: Apache-2.0
// The Node process uses the same ESM PDF.js loader as the local drawing server.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_SETTINGS, asElementId, asRevision, builtinPartType, coordinationElementInput, executeCommand,
  normalizeDrawingFeatures, payloadDigest, restoreDrawingCoordinates, sha256HexOf, withUpgradePolicy,
  type Command, type FederationPlan, type ModelState,
} from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { PDFDocument } from "pdf-lib";
import { runMutiny, type MutinyIo } from "../../bim-cli/src/cli";
import { openPinnedDrawingFiles } from "../src/pinned-drawing-files";
import { localPinnedDrawingSession } from "../src/pinned-drawing-session";

installFirstPartyAddOns();
const tmp = path.resolve(os.tmpdir());
const dir = await mkdtemp(path.join(tmp, "mutiny-discipline-proof-"));
const file = (name: string) => path.join(dir, name);
const make = (name: string, value: unknown) => writeFile(file(name), JSON.stringify(value));
const read = async (name: string) => JSON.parse(await readFile(file(name), "utf8"));
const datum = "Example project datum";
const p = (x: number, y: number, z = 0) => ({ x, y, z });
const stageOwner = "model-coordinator";
const sha = (bytes: Uint8Array) => sha256HexOf(bytes);
let host: Awaited<ReturnType<typeof InMemoryBranchHost.start>> | undefined;
let origin: string;
let writeCounter = 0;
const tempRead = async (f: string) => {
  try { return await readFile(f); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
};

async function call(args: string[], allowFailure = false) {
  let out = "", error = "";
  const io: MutinyIo = {
    repoRoot: process.cwd(), stdout: (s) => { out += s; }, stderr: (s) => { error += s; },
    async readFile(f) { return readFile(f); }, readFileIfExists: tempRead,
    async writeFile(f, bytes) { const sibling = file(`next-${++writeCounter}`); await writeFile(sibling, bytes); await rename(sibling, f); },
    async writeNewFile(f, bytes) { await writeFile(f, bytes, { flag: "wx" }); },
    now: () => "2027-01-19T10:00:00.000Z",
  };
  const code = await runMutiny(args, io);
  if (!allowFailure) assert.equal(code, 0, `${args[0]} ${args[1]}: ${error}`);
  return { code, value: out ? JSON.parse(out) : undefined, error };
}

function model(modelId: string, elements: readonly Command[]): ModelState {
  return withUpgradePolicy(() => true, () => {
    let m: ModelState = { modelId, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    for (const command of [{ type: "create_level", levelId: "ground", name: "Ground", elevationMm: 0 } as const, ...elements]) {
      const result = executeCommand(m, command);
      if (!result.ok) throw new Error(result.error.message);
      m = result.model;
    }
    return m;
  });
}

function cad(y: number, ref: string): string {
  return [0,"SECTION",2,"HEADER",9,"$INSUNITS",70,4,0,"ENDSEC",
    0,"SECTION",2,"BLOCKS",0,"BLOCK",2,"FRAME-REFERENCE",70,4,1,ref,0,"ENDBLK",0,"ENDSEC",
    0,"SECTION",2,"ENTITIES",0,"LINE",5,"2A",8,"OPENINGS",10,0,20,y,11,2540,21,y,0,"ENDSEC",0,"EOF",""].join("\n");
}

async function pdf(y: number): Promise<Uint8Array<ArrayBuffer>> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([180, 90]);
  page.drawLine({ start: { x: 15, y }, end: { x: 115, y }, thickness: 1 });
  return (await doc.save({ useObjectStreams: false })).slice();
}

const structuralCad = [0,"SECTION",2,"HEADER",9,"$INSUNITS",70,4,0,"ENDSEC",
  0,"SECTION",2,"ENTITIES",0,"LINE",5,"AA",8,"FRAMING",10,100,20,200,11,100,21,2740,0,"ENDSEC",0,"EOF",""].join("\n");

async function framingPdf(): Promise<Uint8Array<ArrayBuffer>> {
  const doc = await PDFDocument.create();
  doc.addPage([180, 180]).drawLine({ start: { x: 20, y: 25 }, end: { x: 20, y: 125 }, thickness: 1 });
  return (await doc.save({ useObjectStreams: false })).slice();
}

const http = createServer((req, res) => void route(req, res, new URL(req.url!, origin)));
const route = localPinnedDrawingSession(file("pins"), async (id) => (await host?.open(id))?.sequencer ?? null);
const layout = (src: string, y: number, bytes: Uint8Array<ArrayBuffer>, ref: string, includeXref: boolean) => {
  const form = new FormData();
  for (const [k,v] of Object.entries({ model: "review-pilot", level: "ground", document: "ARCH-OPENINGS", revision: src,
    discipline: "architecture", "PDF page": "1", "PDF scale": "72", tolerance: "1", "vertical datum": datum,
    controls: "0,0,0,15,26,0,0,0\n2540,0,0,115,26,2540,0,0" })) form.set(k, v);
  form.set("dxf", new File([cad(y, ref)], `openings-${src}.dxf`));
  form.set("pdf", new File([bytes], `openings-${src}.pdf`));
  if (includeXref) {
    form.set("xref paths", ref);
    form.append("xref", new File([cad(15, "missing.dxf")], "of-record.dxf"));
  }
  return form;
};
async function send(action: string, body: FormData | object) {
  const r = await fetch(`${origin}/api/bim/pinned-drawings/${action}`, {
    method: "POST", headers: { origin }, body: body instanceof FormData ? body : JSON.stringify(body),
  });
  const output = await r.json();
  assert.equal(r.status, 200, JSON.stringify(output));
  return output;
}

try {
  const receptacle = builtinPartType("builtin:gfci-receptacle@1");
  assert.ok(receptacle);
  const original = model("review-pilot", [
    { type: "create_element", kind: "wall", elementId: "bearing-wall", levelId: "ground", size: { thicknessMm: 160, heightMm: 2500 },
      placement: { kind: "line", start: p(10, 40), end: p(2450, 40) } },
    { type: "place_part", partId: "service-point", typeId: receptacle.id, partType: receptacle.definition, levelId: "ground",
      position: p(540, 40), mark: "Service point 1" },
    { type: "create_sheet", sheetId: "issue-plan", number: "A-101", name: "Synthetic coordination sheet" },
  ]);
  host = await InMemoryBranchHost.start(original);
  const main = (await host.open(original.modelId))!.sequencer;
  await new Promise<void>((complete) => http.listen(0, "127.0.0.1", complete));
  origin = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  const backgroundPdf = await framingPdf();
  const structureLayout = (thirdControlNorth: number) => {
    const form = new FormData();
    for (const [k,v] of Object.entries({ model: "review-pilot", level: "ground", document: "STRUCTURE-GRID", revision: "01",
      discipline: "structural", "PDF page": "1", "PDF scale": "72", tolerance: "1", "vertical datum": datum,
      controls: `100,200,0,20,25,0,0,0\n100,2740,0,20,125,2540,0,0\n0,200,0,${20 - 100 / 25.4},25,0,${thirdControlNorth},0` })) form.set(k, v);
    form.set("dxf", new File([structuralCad], "structure-grid.dxf"));
    form.set("pdf", new File([backgroundPdf], "structure-grid.pdf"));
    return form;
  };
  const badBackground = await send("review", structureLayout(103));
  assert.equal(badBackground.reviewId, null);
  assert.ok(badBackground.details.every((detail: { alignment: { ok: boolean } }) => !detail.alignment.ok));
  assert.equal((await main.head()).revision, original.revision);
  const goodBackground = await send("review", structureLayout(100));
  const stagedBackground = await send("save", { reviewId: goodBackground.reviewId, approved: true });
  const placedBackground = await send("approve", { reviewId: goodBackground.reviewId, approved: true });
  const anchored = await main.head();
  assert.equal(anchored.revision, Number(original.revision) + 1);
  assert.equal(placedBackground.underlayIds.length, 2);

  const pdfA = await pdf(26), pdfB = await pdf(36);
  const first = await send("review", layout("01", 0, pdfA, "refs/frame.dxf", false));
  const savedA = await send("save", { reviewId: first.reviewId, approved: true });
  assert.equal((await main.head()).revision, anchored.revision);
  assert.equal(savedA.placed, false);
  assert.equal(first.details[0].references[0].state, "missing");
  const placed = await send("approve", { reviewId: first.reviewId, approved: true });
  const headA = await main.head();
  assert.equal(headA.revision, Number(anchored.revision) + 1);
  const storage = openPinnedDrawingFiles(file("pins"));
  const grids = await Promise.all([...stagedBackground.pins, ...savedA.pins].map(async (pin) => {
    const stored = await storage.loadPinnedDrawing(pin.receiptId);
    const calibrated = restoreDrawingCoordinates(stored.receipt, await storage.loadCoordinates(pin.coordinateSetupId));
    return normalizeDrawingFeatures(stored.receipt, calibrated).features[0]?.points.map(({ x, y, z }) => p(Math.round(x) || 0, Math.round(y) || 0, Math.round(z) || 0));
  }));
  assert.deepEqual(grids, Array.from({ length: 4 }, () => [p(0, 0), p(2540, 0)]));
  await make("original.model.json", headA);
  const originalBytes = await readFile(file("original.model.json"));
  const second = await send("review", layout("02", 40, pdfB, "refs/frame-new.dxf", true));
  const savedB = await send("save", { reviewId: second.reviewId, approved: true });
  assert.equal((await main.head()).revision, headA.revision);
  assert.equal(second.details[0].references[0].state, "pinned");
  assert.equal(second.details[0].references[0].path, "refs/frame-new.dxf");

  const storedPath = (row: { receiptId: string }) => file(`pins/drawing-${row.receiptId.slice("drawing:".length)}.json`);
  const setupPath = (row: { coordinateSetupId: string }) => file(`pins/setup-${row.coordinateSetupId.slice("drawing-setup:".length)}.json`);
  const pins = (saved: typeof savedA) => [
    "--stored-drawing", storedPath(saved.pins[0]), "--coordinates", setupPath(saved.pins[0]),
    "--pdf-drawing", storedPath(saved.pins[1]), "--pdf-coordinates", setupPath(saved.pins[1]),
  ];
  const project = "workflow.cad.json";
  const coord = async (action: string, args: string[] = [], failure = false) => call(["cad", "coord", action, file(project), ...args, "--json"], failure);
  const initialized = (await coord("init", ["--model", file("original.model.json"), ...pins(savedA),
    "--underlay", placed.underlayIds[0], "--pdf-underlay", placed.underlayIds[1]])).value;
  assert.equal(initialized.revision, headA.revision);
  const hosted = coordinationElementInput(headA, "main", asElementId("bearing-wall"));
  assert.ok(hosted);
  const opening = (drawing: typeof initialized, y: number) => ({
    id: "opening-evidence", kind: "opening", title: "Access sleeve", ownerId: "services-reviewer", discipline: "mechanical",
    location: { modelId: original.modelId, levelId: "ground", atMm: p(540,y,900) },
    opening: { mark: "OPEN-01", host: { modelId: original.modelId, lineageId: "main", elementId: "bearing-wall" }, profile: { kind: "circle", diameterMm: 50 } },
    inputs: [hosted, { kind: "drawing", pin: drawing.pin }, { kind: "drawing", pin: drawing.pdf }],
  });
  const decide = (row: { basisId: string; version: number }) => coord("decide", ["--id", "opening-evidence", "--basis", row.basisId, "--version", String(row.version),
    "--decision", "accepted", "--by", stageOwner, "--note", "Synthetic review complete"]);
  await make("opening.json", opening(initialized, 0));
  const item = (await coord("track", ["--item", file("opening.json")])).value;
  assert.equal((await coord("schedule")).value.rows.length, 0);
  const approved = (await decide(item)).value;
  assert.equal((await coord("schedule")).value.rows.length, 1);

  await make("targets.json", [
    { elementId: "bearing-wall", role: "structural", envelope: { min: p(10,30,-1), max: p(2450,75,180) } },
    { elementId: "service-point", role: "installation", envelope: { min: p(500,25,-1), max: p(580,55,180) } },
  ]);
  const reviewed = (await coord("review", [...pins(savedB), "--grid-mm", "0.001", "--targets", file("targets.json")])).value;
  const moved = reviewed.review.changes.find((row: { kind: string }) => row.kind === "moved");
  assert.ok(moved);
  const impacts = moved.impacts.map((r: { ref: { elementId: string } }) => r.ref.elementId).sort();
  assert.deepEqual(impacts, ["bearing-wall", "service-point"]);
  assert.equal((await read(project)).model.revision, headA.revision);
  assert.equal(reviewed.applied, false);
  assert.deepEqual(reviewed.registerImpact.scheduleWouldExclude.map((row: { openingMark: string }) => row.openingMark), ["OPEN-01"]);
  assert.equal((await coord("schedule")).value.rows.length, 1);
  assert.notEqual(reviewed.review.id, reviewed.approvalId);
  const replace = (approval: string, failure = false) => coord("replace", ["--accept", approval, "--by", stageOwner,
    "--note", "Both files reviewed", "--underlay", "v2-dxf", "--pdf-underlay", "v2-pdf"], failure);
  assert.equal((await replace(reviewed.review.id, true)).code, 1);
  const reviewedPdfPath = storedPath(savedB.pins[1]);
  const storedB = await readFile(reviewedPdfPath, "utf8");
  const changedPdf = { ...JSON.parse(storedB), bytes: Buffer.from(pdfA).toString("base64") };
  await writeFile(reviewedPdfPath, JSON.stringify(changedPdf));
  const refusedChanged = await replace(reviewed.approvalId, true);
  assert.match(refusedChanged.error, /PDF bytes do not match/);
  assert.equal((await read(project)).model.revision, headA.revision);
  await writeFile(reviewedPdfPath, storedB);
  const accepted = (await replace(reviewed.approvalId)).value;
  const acceptedHead = (await read(project)).model;
  assert.equal(acceptedHead.revision, Number(headA.revision) + 1);
  for (const id of placedBackground.underlayIds) assert.deepEqual(acceptedHead.elements[id], headA.elements[id]);
  assert.equal((await coord("schedule")).value.rows.length, 0);
  await make("opening.json", opening(accepted, 40));
  const reopened = (await coord("reopen", ["--id", "opening-evidence", "--basis", approved.basisId, "--version", String(approved.version),
    "--item", file("opening.json"), "--by", stageOwner, "--note", "Review moved sleeve"])).value;
  await decide(reopened);
  const schedule = (await coord("schedule", ["--out", file("openings.json")])).value;
  assert.equal(schedule.rows[0].location.atMm.y, 40);
  assert.equal(schedule.rows[0].inputs.filter((x: { kind: string }) => x.kind === "drawing").length, 2);
  await coord("model", ["--out", file("working.model.json")]);
  await writeFile(file("revision.pdf"), pdfB);
  await make("handoff-request.json", {
    name: "Synthetic paired coordination release", discipline: "architecture", model: "working.model.json", sheets: ["A-101"],
    sources: [{ key: "ARCH-OPENINGS", revision: "02", name: "Coordination source", discipline: "architecture", classification: "coordination", file: "revision.pdf" },
      { key: "excluded-cost", revision: "01", name: "Internal costs", discipline: "architecture", classification: "commercial", file: "not-shared" }],
    references: [{ key: "ARCH-OPENINGS", revision: "02", digest: payloadDigest(pdfB), page: 1 }],
  });
  const keys = generateKeyPairSync("ed25519");
  await writeFile(file("reviewer.pem"), keys.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  await make("roster.json", { schema: "local-coordination-trust/v1", reviewers: [{ id: stageOwner, name: "Fictional coordinator",
    disciplines: ["architecture"], publicKeyPem: keys.publicKey.export({ type: "spki", format: "pem" }) }] });
  const prepared = (await call(["handoff", "prepare", file("handoff-request.json"), "--out", file("review")])).value;
  const trust = ["--trust", file("roster.json")];
  await call(["handoff", "approve", file("review"), "--receipt", prepared.receipt, ...trust, "--signer", stageOwner, "--key", file("reviewer.pem"), "--out", file("approval.json")]);
  await call(["handoff", "release", file("handoff-request.json"), "--review", file("review"), "--receipt", prepared.receipt, ...trust,
    "--approval", file("approval.json"), "--out", file("out")]);
  const inspected = await call(["handoff", "inspect", file("out"), "--receipt", prepared.receipt, ...trust]);
  assert.equal(inspected.value.status, "archived_approval_verified");
  assert.ok(!(await readdir(file("out"))).includes("revision.pdf"));
  const handoffManifest = await read("out/manifest.json");
  assert.equal(handoffManifest.modelRevision, acceptedHead.revision);
  assert.ok(!JSON.stringify(handoffManifest).includes("Internal costs"));

  const structure = model("framing-study", [{ type: "create_element", kind: "wall", elementId: "frame", levelId: "ground",
    size: { thicknessMm: 120, heightMm: 2200 }, placement: { kind: "line", start: p(0,0), end: p(2000,0) } }]);
  await make("framing.model.json", structure);
  const source = (head: ModelState, id: string, bytes: Uint8Array, x: number, receipt: string) => ({
    id, modelId: head.modelId, revision: head.revision, contentSha256: sha(bytes), discipline: id,
    registration: { coordinateSetupId: receipt, translationMm: [x,0,0] as [number,number,number], rotationDeg: 0 },
  });
  const base: FederationPlan = { projectId: "review-pilot", frameId: "common-grid", milestoneId: "baseline", reviewedOn: "2027-01-19",
    sources: [source(headA, "architecture", originalBytes, 0, initialized.pin.coordinateSetupId),
      source(structure, "structure", await readFile(file("framing.model.json")), 0, stagedBackground.pins[0].coordinateSetupId)],
    members: [{ id: "bearing-wall", sourceId: "architecture", elementId: "bearing-wall", state: "linked" },
      { id: "structure-frame", sourceId: "structure", elementId: "frame", state: "provisional" }],
    activities: [{ id: "a1", title: "Planned wall work", memberIds: ["bearing-wall"], start: "2027-01-01", finish: "2027-01-12" }],
    observations: [{ memberId: "structure-frame", date: "2027-01-15", state: "in-progress", evidenceRef: "synthetic field note" }],
  };
  await make("baseline.json", base);
  const baseline = (await call(["coordinate", "preview", file("baseline.json"), "--out", file("milestone-a.json"), "--json"])).value;
  await make("coordinated.json", { ...base, milestoneId: "coordinated", sources: [
    source(acceptedHead, "architecture", await readFile(file("working.model.json")), 0, accepted.pin.coordinateSetupId), base.sources[1],
  ], members: [{ ...base.members[0], state: "reviewed", reviewRef: schedule.rows[0].basisId }, base.members[1]] });
  const newer = (await call(["coordinate", "preview", file("coordinated.json"), "--previous", file("milestone-a.json"),
    "--out", file("milestone-b.json"), "--json"])).value;
  await make("frame-sources.json", { architecture: "working.model.json", structure: "framing.model.json" });
  for (const mode of ["planned", "observed"]) {
    await call(["coordinate", "frame", file("milestone-b.json"), "--sources", file("frame-sources.json"), "--date", "2027-01-17",
      "--confirm", newer.milestone, "--mode", mode, "--out", file(`${mode}.glb`), "--json"]);
  }
  const planned = await read("planned.glb.json"), observed = await read("observed.glb.json");
  assert.equal(planned.rows[0].observed, "not-observed");
  assert.equal(observed.rows[0].geometry, "outside-date-filter");
  assert.equal(observed.rows[1].observed, "in-progress");
  assert.ok((await readFile(file("observed.glb"))).subarray(0,4).toString() === "glTF");
  assert.equal(observed.glbSha256, sha(await readFile(file("observed.glb"))));
  console.log(JSON.stringify({
    sourceUnchanged: (await main.head()).revision === headA.revision && originalBytes.equals(await readFile(file("original.model.json"))),
    reviewedNotApplied: reviewed.applied === false, revisedUnderlays: ["v2-dxf","v2-pdf"].filter((id) => acceptedHead.elements[id]?.kind === "drawing_underlay" && !acceptedHead.elements[id].hidden).length,
    retainedUnderlays: placed.underlayIds.filter((id: string) => acceptedHead.elements[id]?.hidden).length,
    impacts, acceptedOpenings: schedule.rows.length, rejectedChangedPdf: refusedChanged.code === 1,
    previewedAffectedOpening: reviewed.registerImpact.scheduleWouldExclude[0].openingMark,
    independentSharedGridsMatch: grids.length === 4, approvedArchiveVerified: inspected.value.approval === "verified",
    handoffPages: (await PDFDocument.load(await readFile(file("out/handoff.pdf")))).getPageCount(),
    handoffBytesMatch: (await readFile(file("out/handoff.pdf"))).equals(await readFile(file("review/handoff.pdf"))),
    retainedParent: (await read("milestone-b.json")).previousSha256 === baseline.milestone,
    plannedCount: planned.rows.filter((row: { geometry: string }) => row.geometry === "included").length,
    observedCount: observed.rows.filter((row: { geometry: string }) => row.geometry === "included").length,
  }));
} finally {
  if (http.listening) await new Promise<void>((complete) => http.close(() => complete()));
  if (path.dirname(dir) === tmp && path.basename(dir).startsWith("mutiny-discipline-proof-")) await rm(dir, { recursive: true, force: true });
}
