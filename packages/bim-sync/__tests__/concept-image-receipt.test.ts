/** @jest-environment node */
import { mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asRevision, DEFAULT_SETTINGS, type Command, type ModelState, type View3dCamera } from "@permitzip/bim-kernel";
import { InMemoryBranchHost, prepareConceptImageReceipt, prepareConceptPixelFeedback, readConceptPixelFeedback, reviewConceptImageReceipt } from "../src";
import { attach, avery, expectAnswer, jordan, settle, type Attached } from "./support/b8-branch-host";

// Synthetic 2 × 1 RGB PNG with two pixels and valid IHDR, IDAT and IEND chunks.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGPQDy4+0BIFAAguApRntyIrAAAAAElFTkSuQmCC", "base64");
const camera: View3dCamera = { eye: { x: 9000, y: -7000, z: 7000 }, target: { x: 2000, y: 2000, z: 1800 },
  up: { x: 0, y: 0, z: 1 }, fovDeg: 55, orthoHeightMm: 8000 };
const post = async (attached: Attached, command: Command) => {
  const sent = attached.client.submit(command);
  if (!sent.ok) throw new Error(JSON.stringify(sent.error));
  await settle();
  expect(attached.outcomes.at(-1)?.status).toBe("committed");
};

test("a durable concept PNG stays distinct from drawings and visibly stales after a native geometry edit", async () => {
  const initial: ModelState = { modelId: "concept-review-plant", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const host = await InMemoryBranchHost.start(initial);
  const main = attach(host.main.hub, avery, "plant-main", { modelId: initial.modelId });
  const clients = [main.client];
  const dir = await mkdtemp(join(tmpdir(), "mutiny-concept-view-"));
  const pngFile = join(dir, "concept.png"), jsonFile = join(dir, "concept.json"), feedbackFile = join(dir, "feedback.json");
  try {
    await settle();
    await post(main, { type: "create_level", levelId: "L1", name: "Plant ground", elevationMm: 0 });
    const { branch } = expectAnswer(await main.client.request({ type: "branch_create", name: "Service plant concept" }), "branch_saved");
    const served = await host.open(branch.modelId);
    if (!served) throw new Error("Branch not served");
    const edit = attach(served.hub, avery, "plant-edit", { modelId: branch.modelId });
    clients.push(edit.client);
    await settle();
    await post(edit, { type: "create_3d_view", viewId: "look", name: "Plant perspective", camera, projection: "perspective" });
    await post(edit, { type: "create_view", viewId: "plan", name: "Ground plan", viewType: "floor_plan", props: { level: "Plant ground" } });
    await post(edit, { type: "create_sheet", sheetId: "review-sheet", name: "Working drawing", number: "M-101" });
    const named = expectAnswer(await edit.client.request({ type: "version_save", name: "Image source" }), "version_saved").version;
    const source = { modelId: branch.modelId, versionId: named.versionId, revision: named.revision, viewId: "look" };
    const before = await served.store.head();
    const prepared = await prepareConceptImageReceipt(edit.client, source, png);
    expect(prepared).toMatchObject({ state: "prepared", label: expect.stringMatching(/Not a drawing.*issued document/),
      receipt: { use: "concept_only", source, cameraDigest: expect.stringMatching(/^sha256:/), image: { format: "png", width: 2, height: 1 } } });
    if (prepared.state !== "prepared") throw new Error(prepared.detail);
    expect(prepared.serialized).not.toContain("Working drawing");
    expect(prepared.serialized).not.toContain("data:image");
    await writeFile(pngFile, png, { flag: "wx" });
    await writeFile(jsonFile, prepared.serialized, { flag: "wx" });
    const same = await reviewConceptImageReceipt(edit.client, prepared.serialized, png);
    expect(same).toMatchObject({ state: "same_revision", checkedRevision: named.revision, label: prepared.label, receipt: prepared.receipt });
    const draft = { pixel: { x: 1, y: 0 }, intent: "request_native_review", text: "Check the hood position independently" } as const;
    const feedback = await prepareConceptPixelFeedback(edit.client, prepared.serialized, png, draft);
    expect(feedback).toMatchObject({ state: "prepared", feedback: { anchor: { kind: "concept_pixel", imageReceiptDigest: prepared.receipt.digest,
      pixel: draft.pixel }, intent: "request_native_review", text: draft.text } });
    if (feedback.state !== "prepared") throw new Error(feedback.reason);
    await writeFile(feedbackFile, feedback.serialized, { flag: "wx" });
    expect(await readConceptPixelFeedback(edit.client, prepared.serialized, png, feedback.serialized)).toMatchObject({ state: "read",
      marker: { over: "original_image_only", xFraction: 0.75, yFraction: 0.5 }, review: { state: "needs_native_selection" },
      label: expect.stringMatching(/not a native element or drawing location/) });
    expect(await prepareConceptPixelFeedback(edit.client, prepared.serialized, png, { ...draft, pixel: { x: 2, y: 0 } }))
      .toMatchObject({ state: "not_available", reason: expect.stringMatching(/outside/) });
    expect(await prepareConceptPixelFeedback(edit.client, prepared.serialized, png, { ...draft, pixel: { x: 0, y: 0.5 } }))
      .toMatchObject({ state: "not_available" });
    const nativeTarget = { ...draft, elementId: "wall" };
    expect(await prepareConceptPixelFeedback(edit.client, prepared.serialized, png, nativeTarget)).toMatchObject({ state: "not_available" });
    expect(await served.store.head()).toEqual(before);
    await post(edit, { type: "create_element", elementId: "wall", kind: "wall", levelId: "L1",
      placement: { kind: "line", start: { x: 0, y: 500 }, end: { x: 4000, y: 500 } }, size: { thicknessMm: 200 } });
    const progressed = await served.store.head();
    expect(progressed.elements.wall).toMatchObject({ kind: "wall" });
    expect(progressed.elements["review-sheet"]).toEqual(before.elements["review-sheet"]);
    const restart = await InMemoryBranchHost.start(initial, {}, null, {}, await host.snapshot());
    const fresh = await restart.open(branch.modelId);
    if (!fresh) throw new Error("Branch did not reopen");
    const reader = attach(fresh.hub, jordan, "plant-reader", { modelId: branch.modelId, canWrite: false });
    clients.push(reader.client);
    await settle();
    const [sameBytes, sameReceipt] = await Promise.all([readFile(pngFile), readFile(jsonFile, "utf8")]);
    const stale = await reviewConceptImageReceipt(reader.client, sameReceipt, sameBytes);
    expect(stale).toMatchObject({ state: "stale", checkedRevision: progressed.revision, label: prepared.label,
      receipt: prepared.receipt, detail: expect.stringMatching(/Older concept image.*saved model is now at revision/) });
    const checkedFeedback = await readFile(feedbackFile, "utf8");
    expect(await readConceptPixelFeedback(reader.client, sameReceipt, sameBytes, checkedFeedback)).toMatchObject({ state: "historical",
      feedback: feedback.feedback, marker: { over: "original_image_only", xFraction: 0.75, yFraction: 0.5 }, review: { state: "historical_request" } });
    expect(await prepareConceptPixelFeedback(reader.client, sameReceipt, sameBytes, draft)).toMatchObject({ state: "not_available" });
    expect(await readConceptPixelFeedback(main.client, sameReceipt, sameBytes, checkedFeedback)).toMatchObject({ state: "not_available" });
    expect(await readConceptPixelFeedback(reader.client, sameReceipt, sameBytes, checkedFeedback.replace("hood", "different object")))
      .toMatchObject({ state: "not_available" });
    expect(await fresh.store.head()).toEqual(progressed);
    const corrupt = Buffer.from(sameBytes);
    corrupt[45] = corrupt[45]! ^ 1;
    expect(await reviewConceptImageReceipt(reader.client, sameReceipt, corrupt)).toMatchObject({ state: "not_available" });
    expect(await reviewConceptImageReceipt(reader.client, sameReceipt.replace("concept_only", "issued"), sameBytes)).toMatchObject({ state: "not_available" });
    expect(await reviewConceptImageReceipt(main.client, sameReceipt, sameBytes)).toMatchObject({ state: "not_available" });
    expect(await prepareConceptImageReceipt(edit.client, { ...source, viewId: "plan" }, png)).toMatchObject({ state: "not_available" });
    expect(await prepareConceptImageReceipt(edit.client, { ...source, revision: named.revision + 1 }, png)).toMatchObject({ state: "not_available" });
    expect(await prepareConceptImageReceipt(edit.client, source, Uint8Array.of(1, 2, 3))).toMatchObject({ state: "not_available" });
    // Same pixels can be proposed against a different saved perspective, but they must get a different camera basis.
    await post(edit, { type: "set_3d_view_camera", viewId: "look", camera: { ...camera, eye: { x: 12000, y: -4000, z: 6500 } } });
    const newNamed = expectAnswer(await edit.client.request({ type: "version_save", name: "Revised camera" }), "version_saved").version;
    const revised = await prepareConceptImageReceipt(edit.client, { ...source, versionId: newNamed.versionId, revision: newNamed.revision }, png);
    if (revised.state !== "prepared") throw new Error(revised.detail);
    expect(revised.receipt.image).toEqual(prepared.receipt.image);
    expect(revised.receipt.cameraDigest).not.toBe(prepared.receipt.cameraDigest);
    expect(await readConceptPixelFeedback(edit.client, revised.serialized, png, checkedFeedback)).toMatchObject({
      state: "not_available", reason: expect.stringMatching(/different exact saved concept image/) });
    expect(await reviewConceptImageReceipt(edit.client, sameReceipt, sameBytes)).toMatchObject({ state: "stale", receipt: prepared.receipt });
  } finally {
    clients.forEach((client) => client.dispose());
    await Promise.all([rm(pngFile, { force: true }), rm(jsonFile, { force: true }), rm(feedbackFile, { force: true })]);
    await rmdir(dir);
  }
});
