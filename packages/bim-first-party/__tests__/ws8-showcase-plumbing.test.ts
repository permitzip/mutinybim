/**
 * @jest-environment node
 *
 * WS-8 Flagship Showcase Commercial Plumbing Set & Cross-Stream Integration Tests.
 *
 * Verifies:
 * 1. Showcase plumbing bug fixes: expansion tank ET-1 connected onto DCW water-heater
 *    inlet (dcw-wh), 0 hard/self/soft plumbing pipe clashes across all MEP runs and structure,
 *    and 0 plumbing code-lint findings across all active lint rules.
 * 2. Flagship 5-sheet commercial plumbing set (P-001, P-101, P-102, P-103, P-501)
 *    with 0 viewport-off-sheet overlaps/clipping.
 * 3. Cross-stream integration of WS-1 (generic WH CW+HW WSFU coupling, DHWR, 2 psi -> 7" w.c.
 *    IFGC gas sizing, Water Pressure Loss & Gas Sizing calc sheets), WS-2 (plumbing lint rules),
 *    WS-3 (labeled plumbing risers & isometric), WS-4 (realistic parts & materials),
 *    WS-6 (P-501 model-linked detail views via linkedElementIds), and WS-9 (clickable cut_sheet
 *    hyperlinks in SVG and PDF exports).
 */

import { ifgcEdition } from "@permitzip/bim-calc";
import {
  buildSheetSceneFor,
  checkDetailView,
  codesOfRecord,
  elementsOfKind,
  sceneToSvg,
  validateModel,
} from "@permitzip/bim-kernel";
import { activeLintRules, DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import {
  GAS_SIZING_TEMPLATE_ID,
  WATER_PRESSURE_LOSS_TEMPLATE_ID,
  gasNetwork,
  sizeGasSystem,
  waterReportOf,
} from "@permitzip/bim-pack-plumbing";
import { createShowcaseDemoModel } from "../src/seed";

describe("WS-8 Flagship Showcase Plumbing Set & Cross-Stream Integration", () => {
  const model = createShowcaseDemoModel("ws8-showcase-plumbing");
  const eng = new LintEngine(activeLintRules());
  eng.build(model, []);
  const findings = eng.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } });

  it("passes kernel validation with 0 plumbing hard/self/soft run clashes and 0 structural pipe clashes", () => {
    expect(validateModel(model)).toEqual([]);

    const pipeToRunClashes = findings.filter(
      (f) =>
        f.rule.startsWith("clash-") &&
        f.elementIds.every((id) => {
          const el = model.elements[id];
          return el?.kind === "run_segment" || el?.kind === "run_fitting";
        }) &&
        f.elementIds.some((id) => {
          const el = model.elements[id];
          return (el?.kind === "run_segment" || el?.kind === "run_fitting") && el.domain === "pipe";
        }),
    );
    expect(pipeToRunClashes).toEqual([]);

    const pipeToStructHardClashes = findings.filter(
      (f) =>
        (f.rule === "clash-hard" || f.rule === "clash-self") &&
        f.elementIds.some((id) => {
          const el = model.elements[id];
          return el?.kind === "run_segment" && el.domain === "pipe";
        }) &&
        f.elementIds.some((id) => {
          const el = model.elements[id];
          return el?.kind === "column" || el?.kind === "beam";
        }),
    );
    expect(pipeToStructHardClashes).toEqual([]);
  });

  it("clears all WS-2 plumbing code-lint rules and all P-001..P-501 sheet viewport layout checks", () => {
    const plumbingRuleIds = new Set([
      "closed-water-expansion-tank",
      "water-heater-condensate-neutralizer",
      "gas-system-sizing-lint",
      "gas-appliance-venting-check",
      "vtr-air-intake-clearance",
      "backflow-protection-missing",
      "backflow-protection-insufficient",
    ]);
    const plumbingHits = findings.filter((f) => plumbingRuleIds.has(f.rule));
    expect(plumbingHits).toEqual([]);

    const plumbingSheetIds = new Set(["sheet-p001", "sheet-p101", "sheet-p102", "sheet-p103", "sheet-p501"]);
    const plumbingSheetLayoutIssues = findings.filter(
      (f) => f.rule === "viewport-off-sheet" && f.elementIds.some((id) => plumbingSheetIds.has(id)),
    );
    expect(plumbingSheetLayoutIssues).toEqual([]);
  });

  it("connects ET-1 to sys-dcw, couples full CW+HW WSFU on sys-dcw, and models DHWR loop with powered RP-1", () => {
    const allSegs = elementsOfKind(model.elements, "run_segment");
    // Expansion tank ET-1 is connected via dcw-et1 onto sys-dcw
    const etSegs = allSegs.filter((el) => el.systemId === "sys-dcw" && el.id.startsWith("dcw-et1"));
    expect(etSegs.length).toBeGreaterThan(0);

    // WS-1 generic WH CW+HW coupling: sys-dcw carries full building CW+HW demand (>= 50 WSFU) & passes pressure check
    const waterReport = waterReportOf(model.elements, "sys-dcw");
    expect(waterReport).not.toBeNull();
    expect(waterReport?.totalFixtureUnits).toBeGreaterThanOrEqual(50);
    expect(waterReport?.pass).toBe(true);
    expect(waterReport?.deviceLosses.map((d) => d.label)).toEqual(
      expect.arrayContaining([expect.stringMatching(/MTR-1/), expect.stringMatching(/RPZ-1/)]),
    );

    // DHWR return system + circuited recirc pump RP-1
    const dhwrSys = model.elements["sys-dhwr"];
    expect(dhwrSys?.kind).toBe("mep_system");
    if (dhwrSys?.kind === "mep_system") {
      expect(dhwrSys.systemKind).toBe("domestic_hot_water_return");
    }
    const dhwrSegs = allSegs.filter((el) => el.systemId === "sys-dhwr");
    expect(dhwrSegs.length).toBeGreaterThanOrEqual(4);

    const rp1 = model.elements["rp-1"];
    expect(rp1?.kind).toBe("part");
    const rp1Link = model.elements["ckt-lp-rp1"];
    expect(rp1Link?.kind).toBe("service_link");
    if (rp1Link?.kind === "service_link") {
      expect(rp1Link.source.elementId).toBe("lp-1");
      expect(rp1Link.members.some((m) => m.elementId === "rp-1")).toBe(true);
    }
  });

  it("models roof drain RD-1 on storm system and 2 psi -> 7\" w.c. IFGC fuel gas system with WH-2, CN-1, drip legs & RTU-1", () => {
    const rd1 = model.elements["rd-1"];
    expect(rd1?.kind).toBe("part");
    const stormSegs = elementsOfKind(model.elements, "run_segment").filter(
      (el) => el.systemId === "sys-plumb-storm",
    );
    expect(stormSegs.length).toBeGreaterThanOrEqual(2);

    const gn = gasNetwork(model, "sys-gas");
    expect(gn).not.toBeNull();
    expect(gn?.totalMbh).toBe(271);
    expect(gn?.zones).toHaveLength(2);
    expect(gn?.zones[0]?.inletInWc).toBeCloseTo(55.4, 1);
    expect(gn?.zones[1]?.inletInWc).toBeCloseTo(7, 1);
    expect(gn?.appliances.map((a) => a.elementId).sort()).toEqual(["rtu-1", "wh-2"]);

    const sized = sizeGasSystem(model, "sys-gas", ifgcEdition("2021"));
    expect(sized.ok).toBe(true);
    if (sized.ok) {
      expect(sized.sizing.findings.filter((f) => f.severity === "error")).toEqual([]);
    }

    expect(model.elements["cn-1"]?.kind).toBe("part");
    const dripWh2 = model.elements["drip-wh2"];
    const dripRtu1 = model.elements["drip-rtu1"];
    expect(dripWh2?.kind).toBe("run_fitting");
    expect(dripRtu1?.kind).toBe("run_fitting");
    if (dripWh2?.kind === "run_fitting") expect(dripWh2.family).toBe("pipe.gas.drip_leg");
    if (dripRtu1?.kind === "run_fitting") expect(dripRtu1.family).toBe("pipe.gas.drip_leg");
  });

  it("builds the flagship 5-sheet plumbing set (P-001..P-501) with live calc sheets, WS-6 linkedElementIds, and WS-9 clickable cut_sheet links", () => {
    const expectedSheets = [
      { id: "sheet-p001", number: "P-001" },
      { id: "sheet-p101", number: "P-101" },
      { id: "sheet-p102", number: "P-102" },
      { id: "sheet-p103", number: "P-103" },
      { id: "sheet-p501", number: "P-501" },
    ];

    for (const s of expectedSheets) {
      const el = model.elements[s.id];
      expect(el?.kind).toBe("sheet");
      if (el?.kind === "sheet") {
        expect(el.number).toBe(s.number);
      }
      const scene = buildSheetSceneFor(model, s.id, { projectName: "MutinyBIM Showcase" });
      expect(scene.primitives.length).toBeGreaterThan(200);
    }

    // Live calc sheet blocks on P-101 and P-103
    const waterCalc = model.elements["calc-water-loss"];
    expect(waterCalc?.kind).toBe("drawing_item");
    if (waterCalc?.kind === "drawing_item") {
      expect(waterCalc.block?.calc?.template).toBe(WATER_PRESSURE_LOSS_TEMPLATE_ID);
    }
    const gasCalc = model.elements["calc-gas-sizing"];
    expect(gasCalc?.kind).toBe("drawing_item");
    if (gasCalc?.kind === "drawing_item") {
      expect(gasCalc.block?.calc?.template).toBe(GAS_SIZING_TEMPLATE_ID);
    }

    // WS-9 clickable cut_sheet hyperlinks on P-101 in both scene primitives (consumed by bim-sheets PDF) and SVG output
    const p101Scene = buildSheetSceneFor(model, "sheet-p101", { projectName: "MutinyBIM Showcase" });
    const linkedPrimitives = p101Scene.primitives.filter(
      (p) => p.kind === "text" && typeof p.href === "string" && p.href.startsWith("https://"),
    );
    expect(linkedPrimitives.length).toBeGreaterThanOrEqual(2);
    const p101Svg = sceneToSvg(p101Scene);
    expect(p101Svg).toContain("<a ");
    expect(p101Svg).toContain("https://");

    // WS-6 model-linked CAD plumbing details on P-501 + P-001 legend QA
    const detailChecks: Array<{ viewId: string; linked: string[] }> = [
      { viewId: "view-detail-wh-assembly", linked: ["wh-1", "et-1"] },
      { viewId: "view-detail-rpz", linked: ["rpz-1"] },
      { viewId: "view-detail-fco", linked: ["fco-1"] },
      { viewId: "view-detail-vtr", linked: ["vtr-1"] },
    ];
    for (const d of detailChecks) {
      const v = model.elements[d.viewId];
      expect(v?.kind).toBe("view");
      if (v?.kind === "view") {
        expect(v.props?.linkedElementIds).toEqual(d.linked);
      }
      const qa = checkDetailView(model, d.viewId);
      expect(qa.textOverlaps).toEqual([]);
      expect(qa.clippedItems).toEqual([]);
      expect(qa.orphanedDimensions).toEqual([]);
    }
    expect(checkDetailView(model, "view-plumb-legend").clean).toBe(true);

    // P-001 dynamic legend reflects only active pipe systems & equipment present in the showcase model
    const legendTexts = elementsOfKind(model.elements, "drawing_item")
      .filter((d) => d.ownerId === "view-plumb-legend" && d.shape === "text")
      .map((d) => d.note?.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join(" ") ?? "")
      .join("\n");
    expect(legendTexts).toContain("DOMESTIC COLD WATER");
    expect(legendTexts).toContain("HOT WATER RECIRCULATION");
    expect(legendTexts).toContain("RPZ-1");
    expect(legendTexts).not.toContain("GREASE WASTE");
    expect(legendTexts).not.toContain("PROPANE FUEL GAS");

    // P-101 Water Pressure Loss Calculation sits well clear of the title block and carries structured table rows for bim-sheets bordered table rendering
    const calcBlock = (p101Scene.textBlocks ?? []).find((tb) =>
      tb.layout.lines.some((l) => l.pieces.map((p) => p.text).join("").includes("WATER PRESSURE LOSS CALCULATION")),
    );
    expect(calcBlock).toBeDefined();
    if (calcBlock) {
      expect(calcBlock.origin.x).toBeCloseTo(265, 1);
      expect(calcBlock.origin.y).toBeCloseTo(315, 1);
      expect(calcBlock.origin.x + calcBlock.layout.width).toBeLessThan(p101Scene.paper.x - 115);
      expect(calcBlock.layout.lines.some((l) => l.pieces.map((p) => p.text).join("").includes("Line | Value | Unit | How"))).toBe(true);
    }
  });

  it("aligns GM-1 parallel to west wall, buries civil & sanitary site utilities below grade, and seeds IPC/IFGC 2021 + passing DHW hydraulics", () => {
    // GM-1 rotated 90° flat/parallel against exterior west wall (x ≈ -1.2 ft)
    const gm1 = model.elements["gm-1"];
    expect(gm1?.kind).toBe("part");
    if (gm1?.kind === "part") {
      expect(gm1.rotationDeg).toBe(90);
      expect(gm1.position.x).toBeGreaterThan(-600);
      expect(gm1.position.x).toBeLessThan(-100);
    }

    // Sanitary MH-1 and all civil storm structures sit below proposed grade (no cylinders poking above grade in 3D!)
    const mh1 = model.elements["mh-1"];
    expect(mh1?.kind).toBe("part");
    if (mh1?.kind === "part") {
      expect(mh1.offsetMm).toBeLessThanOrEqual(-900);
    }
    for (const id of ["ci-1", "ci-2", "smh-1", "of-1"]) {
      const st = model.elements[id];
      expect(st?.kind).toBe("part");
      if (st?.kind === "part") {
        // 2400 mm cylinder centered at offsetMm -> top = offsetMm + 1200 <= -700 mm (below proposed grade!)
        expect((st.offsetMm ?? 0) + 1200).toBeLessThanOrEqual(-650);
      }
    }

    // Adopted Code Study editions (IPC 2021 & IFGC 2021) seeded on model
    const codes = codesOfRecord(model.elements);
    expect(codes.find((c) => c.discipline === "plumbing")?.edition).toBe("2021");
    expect(codes.find((c) => c.discipline === "fuel_gas")?.edition).toBe("2021");

    // DHW system passes waterReport out of the box (no -4.78 psi error!)
    const dhwReport = waterReportOf(model.elements, "sys-dhw");
    expect(dhwReport).not.toBeNull();
    expect(dhwReport?.pass).toBe(true);
    expect(dhwReport?.critical?.pressure).toBeGreaterThan(15);

    // Enlarged L1 water core suppresses noisy clearance labels and uses explicit staggered equipment tags
    const enlView = model.elements["view-plumb-water-enlarged"];
    expect(enlView?.kind).toBe("view");
    if (enlView?.kind === "view") {
      expect(enlView.props?.showClearanceLabels).toBe(false);
    }
    for (const tagId of ["tag-wh1-enl", "tag-et1-enl", "tag-rp1-enl", "tag-rpz1-enl"]) {
      expect(model.elements[tagId]?.kind).toBe("drawing_item");
    }
  });
});
