/** @jest-environment node */
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { parts, units, defineScript, runScript, sliceModel } from "../src";
import { samplePose } from "../src/sampled-pose";

type Fault = "frame" | "shoe" | "frozen" | "round";

// One column with millimetre inputs. The rack's native joint is the sum.
// A model edit, not an edited report, distinguishes every negative control.
async function inspect(fault?: Fault, pose = "transfer", featureId = "shoe") {
  const b = parts.part("Transfer", { type: "Rack", category: "generic" });
  b.preserveInstanceParams({ instanceParams: ["a", "b"].map(name =>
    ({ name, label: name, kind: "length", unit: "mm", default: 0 })) });
  const mm = units.mm;
  const size = { length: mm(10), width: mm(22), height: mm(34.7) };
  b.box(size, { id: "rackBar" });
  b.box({ ...size, width: mm(4) }, { id: "shoe", y: mm(fault === "shoe" ? 14 : 13) });
  b.box(size, { id: "transferBar", y: mm(60) });
  if (fault === "round") b.cylinder({ diameter: mm(10), height: size.height }, { id: "frame", x: mm(42) });
  else b.box(size, { id: "frame", x: mm(42), y: mm(fault === "frame" ? 0 : -23) });
  const axis = { at: { x: 0, y: 0, z: 0 }, along: "x" } as const;
  const sum = { formula: "a + b" };
  b.mechanism({
    bodies: [
      { id: "rack", name: "Rack", features: fault === "shoe" ? ["rackBar"] : ["rackBar", "shoe"] },
      { id: "transfer", name: "Transfer", features: ["transferBar"] },
    ],
    joints: [
      { kind: "prismatic", id: "drive", name: "Drive", parent: "ground", child: "rack", axis, value: sum },
      { kind: "prismatic", id: "follow", name: "Follower", parent: "ground", child: "transfer", axis, value: fault === "frozen" ? 0 : sum },
    ],
    closures: [],
  });
  b.position({ id: "home", name: "Home", role: "closed", values: { a: 0, b: 0 } });
  b.position({ id: "transfer", name: "Transfer", role: "service", values: { a: 14, b: 28 } });
  b.position({ id: "end", name: "End", role: "open", values: { a: 28, b: 56 } });
  const m = twoLevels("carry");
  m.ok({ type: "place_part", partId: "adder", typeId: "stage", partType: b.build(),
    levelId: "L1", position: { x: 0, y: 0 }, offsetMm: 100 });
  const script = defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run(ctx) {
    ctx.report("sampled", samplePose(ctx, { partId: "adder", pose, driver: "drive", follower: "follow", featureId }));
  } });
  const out = await runScript(script, { slice: sliceModel(m.head, { all: true }), values: {}, scriptHash: "sha256:carry" });
  if (out.report?.[0]?.label !== "sampled") throw Error(JSON.stringify(out));
  return out.report[0].value;
}

const pass = { scope: "sampled", path: "not-proven", state: "no-findings-at-sample", findings: [] };

it("CE-026: two clear samples and the correct sum do not excuse penetration at Transfer", async () => {
  for (const pose of ["home", "end"]) expect(await inspect("frame", pose)).toMatchObject(pass);
  expect(await inspect("frame")).toMatchObject({
    partId: "adder", pose: "transfer", scope: "sampled", path: "not-proven", state: "findings",
    values: { a: 14, b: 28 }, units: { a: "mm", b: "mm" },
    joints: [{ jointId: "drive", bodyId: "rack", translationMm: 42 }, { jointId: "follow", translationMm: 42 }],
    findings: [{ kind: "interference", bodyIds: ["ground", "rack"], featureIds: ["frame", "rackBar"],
      overlapMm3: expect.closeTo(7634, 6) }], // 10 × 22 × 34.7
  });
  expect(await inspect()).toMatchObject(pass);
});

it("CE-027: the guide across a 1 mm gap belongs to ground until attached to the rack", async () => {
  expect(await inspect("shoe")).toMatchObject({ state: "findings", findings: [
    { kind: "wrong-owner", featureId: "shoe", expectedBodyId: "rack", actualBodyId: "ground" },
  ] });
  expect(await inspect()).toMatchObject(pass);
});

it("CE-013/034: name the frozen slide at the first mismatch", async () => {
  expect(await inspect("frozen")).toMatchObject({ state: "findings", findings: [
    { kind: "slide-mismatch", jointId: "follow", driverId: "drive", expectedMm: 42, actualMm: 0 },
  ] });
  expect(await inspect()).toMatchObject(pass);
});

it("missing pose, missing feature and non-rectangular geometry stay unproven", async () => {
  const unknown = { scope: "sampled", path: "not-proven", state: "not-proven" };
  expect(await inspect(undefined, "absent")).toMatchObject(unknown);
  expect(await inspect(undefined, "transfer", "absent")).toMatchObject(unknown);
  expect(await inspect("round")).toMatchObject(unknown);
});
