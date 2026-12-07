/**
 * @jest-environment node
 *
 * Issue #257, part 2: the Civil add-on's slope check prints the missing fall
 * in the units the model is shown in (`settings.unitSystem`; feet and inches
 * when it has none), and passes those units to the kernel's gravity walk
 * (`walkGravity`), whose messages print lengths the same way.
 *
 * Before the change the finding read "(0.88 ft more fall)", and the walk's
 * message feet and inches, on every model.
 */
import type { ModelState } from "@permitzip/bim-kernel";
import { runPackLint } from "@permitzip/bim-pack";
import { slopeFindings } from "../src/checks";
import { solveStormNetwork, stormOptionsIn } from "../src/network";
import { CIVIL_STORM_NETWORK_READ } from "../src/pack-reads";
import { CIVIL_SET, syntheticSiteModel } from "./fixtures/synthetic-site";

function metric(model: ModelState): ModelState {
  return { ...model, settings: { ...model.settings, unitSystem: "metric" } };
}

function lintMessages(model: ModelState): string[] {
  return runPackLint(model, CIVIL_SET)
    .filter((f) => f.rule === "civil.slope_below_minimum")
    .map((f) => f.message);
}

function readMessages(model: ModelState): string[] {
  const out = CIVIL_STORM_NETWORK_READ.run(model, {}) as { readonly findings: readonly { readonly rule: string; readonly message: string }[] };
  return out.findings.filter((f) => f.rule === "civil.slope_below_minimum").map((f) => f.message);
}

describe("r257 civil notes in display units", () => {
  const model = syntheticSiteModel();

  it("a pipe flatter than its minimum: the missing fall in feet and inches, or millimetres on a metric model", () => {
    expect(lintMessages(model)).toEqual([`Storm pipe P103-s1 runs at 0.05 % slope; it needs at least 0.50 % (0'-10 5/8" more fall)`]);
    expect(lintMessages(metric(model))).toEqual(["Storm pipe P103-s1 runs at 0.05 % slope; it needs at least 0.50 % (269 mm more fall)"]);
    expect(readMessages(metric(model))).toEqual(lintMessages(metric(model)));
  });

  it("the gravity walk's own message reads in the same units as the finding", () => {
    const walkMessage = (opts?: ReturnType<typeof stormOptionsIn>) => solveStormNetwork(model.elements, opts).pipes.find((p) => p.from === "MH1")?.gravity?.message;
    const inMetric = solveStormNetwork(model.elements, stormOptionsIn("metric"));
    expect(slopeFindings(inMetric)[0]?.message).toMatch(/\(269 mm more fall\)$/);
    expect(walkMessage(stormOptionsIn("metric"))).toMatch(/^Segment \S+ falls \d+ mm over [\d ]+ mm; it needs [\d ]+ mm \(269 mm more\)/);
    expect(walkMessage()).toMatch(/\(0'-10 5\/8" more\)/);
  });

  it("shows distinct measured and minimum slopes on a near-threshold warning", () => {
    const net = solveStormNetwork(syntheticSiteModel().elements, stormOptionsIn("metric"));
    const pipe = net.pipes.find((p) => p.gravity?.status === "too_flat");
    if (!pipe?.gravity) throw new Error("expected the synthetic site's below-minimum pipe");
    const withSlope = (slope: number) => slopeFindings({
      ...net,
      pipes: [{ ...pipe, gravity: { ...pipe.gravity!, slope, minSlope: 0.005, shortfallMm: 2 } }],
    });
    expect(withSlope(0.0046)[0]?.message).toMatch(/0\.46\s*%.*0\.50\s*%/);
    const [finding] = withSlope(0.00497);
    expect(finding).toMatchObject({ rule: "civil.slope_below_minimum", elementIds: [pipe.id, pipe.from, pipe.to] });
    expect(finding?.message).toMatch(/\(2 mm more fall\)$/);
    const shown = [...(finding?.message ?? "").matchAll(/([0-9.]+)\s*%/g)].map((m) => Number(m[1]));
    expect(shown).toHaveLength(2);
    expect(shown[0]).toBeLessThan(shown[1]!);
  });
});
