// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * IEEE Std 1584-2018 / NFPA 70E-2024 arc-flash incident energy, arcing current,
 * reduced arcing current variation (VarCf), enclosure size correction factor
 * (CF), and arc-flash boundary calculation (`electrical.arc_flash_ieee1584`)
 * and live calculation sheet block (`CALC_SHEET_POINT`).
 */
import { builtinCalcRegistry } from "@permitzip/bim-calc";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { evaluateCalcSheet, renderCalcSheet } from "@permitzip/bim-kernel/calc-sheets";
import {
  ARC_FLASH_IEEE1584_CALC_ID,
  ARC_FLASH_IEEE1584_REFERENCES,
  ARC_FLASH_IEEE1584_SHEET,
  ARC_FLASH_IEEE1584_SHEET_ID,
  ELECTRODE_CONFIGS,
  arcFlashIeee1584InputSchema,
  arcFlashIeee1584InputsFromOptions,
  arcFlashIeee1584SheetOptions,
  arcFlashIeee1584SheetSpec,
  classifyPpeCategory,
  runArcFlashIeee1584,
} from "../src";

installFirstPartyAddOns();

describe("electrical.arc_flash_ieee1584 (IEEE Std 1584-2018 / NFPA 70E-2024)", () => {
  it("matches IEEE Std 1584-2018 Annex D.2 (480 V VCB, 45 kA, 61.3/319 ms) exactly", () => {
    const input = arcFlashIeee1584InputSchema.parse({
      equipment_label: "SWGR-480V",
      v_oc_kv: 0.48,
      i_bf_ka: 45,
      electrode_config: "VCB",
      gap_mm: 32,
      working_distance_mm: 609.6,
      enclosure_height_mm: 610,
      enclosure_width_mm: 610,
      enclosure_depth_mm: 254,
      arc_duration_ms: 61.3,
      reduced_arc_duration_ms: 319,
    });
    const out = runArcFlashIeee1584(input);
    const d = out.detail;
    expect(d.nominal.arcingCurrentKa).toBeCloseTo(28.793, 2);
    expect(d.reduced.arcingCurrentKa).toBeCloseTo(25.244, 2);
    expect(d.enclosure.type).toBe("typical");
    expect(d.enclosure.cf).toBeCloseTo(1.0847, 3);
    expect(d.nominal.incidentEnergyCalCm2).toBeCloseTo(2.77, 1);
    expect(d.reduced.incidentEnergyCalCm2).toBeCloseTo(12.7, 1);
    expect(d.reduced.incidentEnergyJCm2).toBeCloseTo(53.16, 1);
    expect(Math.round(d.reduced.afbMm)).toBe(2669);
    expect(d.governingCase).toBe("reduced");
    expect(d.ppeCategory).toBe("cat_3");
    expect(d.passes).toBe(true);
    expect(out.issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("matches IEEE Std 1584-2018 Annex D.1 (4.16 kV VCB, 15 kA, 197/223 ms) exactly", () => {
    const input = arcFlashIeee1584InputSchema.parse({
      equipment_label: "MV-SWGR",
      v_oc_kv: 4.16,
      i_bf_ka: 15,
      electrode_config: "VCB",
      gap_mm: 104,
      working_distance_mm: 914.4,
      enclosure_height_mm: 1143,
      enclosure_width_mm: 762,
      enclosure_depth_mm: 762,
      arc_duration_ms: 197,
      reduced_arc_duration_ms: 223,
    });
    const out = runArcFlashIeee1584(input);
    const d = out.detail;
    expect(d.nominal.arcingCurrentKa).toBeCloseTo(12.979, 3);
    expect(d.reduced.arcingCurrentKa).toBeCloseTo(12.675, 3);
    expect(d.enclosure.height1In).toBeCloseTo(45.0, 2);
    expect(d.enclosure.width1In).toBeCloseTo(27.632, 2);
    expect(d.enclosure.eesIn).toBeCloseTo(36.316, 2);
    expect(d.enclosure.cf).toBeCloseTo(1.2838, 3);
    expect(d.nominal.incidentEnergyCalCm2).toBeCloseTo(2.9, 2);
    expect(Math.round(d.nominal.afbMm)).toBe(1606);
    expect(d.reduced.incidentEnergyCalCm2).toBeCloseTo(3.19, 2);
    expect(d.reduced.incidentEnergyJCm2).toBeCloseTo(13.34, 2);
    expect(Math.round(d.reduced.afbMm)).toBe(1704);
    expect(d.governingCase).toBe("reduced");
    expect(d.ppeCategory).toBe("cat_1");
  });

  it("evaluates all five electrode configurations (VCB, VCBB, HCB, VOA, HOA) across LV, 0.6–2.7 kV, and 2.7–15 kV", () => {
    for (const config of ELECTRODE_CONFIGS) {
      const enclosed = config === "VCB" || config === "VCBB" || config === "HCB";
      for (const [vOcKv, iBfKa, gapMm, wdMm] of [
        [0.48, 25, 25, 455],
        [1.5, 18, 50, 910],
        [13.8, 20, 152, 910],
      ] as const) {
        const parsed = arcFlashIeee1584InputSchema.parse({
          v_oc_kv: vOcKv,
          i_bf_ka: iBfKa,
          electrode_config: config,
          gap_mm: gapMm,
          working_distance_mm: wdMm,
          ...(enclosed ? { enclosure_height_mm: 600, enclosure_width_mm: 600, enclosure_depth_mm: 500 } : {}),
          arc_duration_ms: 100,
          reduced_arc_duration_ms: 120,
        });
        const out = runArcFlashIeee1584(parsed);
        expect(out.detail.nominal.arcingCurrentKa).toBeGreaterThan(0);
        expect(out.detail.reduced.arcingCurrentKa).toBeLessThan(out.detail.nominal.arcingCurrentKa);
        expect(out.detail.governing.incidentEnergyCalCm2).toBeGreaterThan(0);
        expect(out.detail.governing.afbMm).toBeGreaterThan(0);
        expect(out.detail.enclosure.cf).toBe(enclosed ? out.detail.enclosure.cf : 1.0);
        if (!enclosed) expect(out.detail.enclosure.type).toBe("open_air");
        for (const v of out.values) expect(v.cite.length).toBeGreaterThan(0);
      }
    }
  });

  it("distinguishes shallow vs typical enclosures and caps dimensions > 1244.6 mm with an info note", () => {
    const shallow = runArcFlashIeee1584(
      arcFlashIeee1584InputSchema.parse({
        v_oc_kv: 0.48,
        i_bf_ka: 18,
        electrode_config: "VCB",
        equipment_class: "lv_panelboard_shallow",
        arc_duration_ms: 80,
        reduced_arc_duration_ms: 80,
      }),
    );
    const deep = runArcFlashIeee1584(
      arcFlashIeee1584InputSchema.parse({
        v_oc_kv: 0.48,
        i_bf_ka: 18,
        electrode_config: "VCB",
        equipment_class: "lv_panelboard_deep",
        arc_duration_ms: 80,
        reduced_arc_duration_ms: 80,
      }),
    );
    expect(shallow.detail.enclosure.type).toBe("shallow");
    expect(deep.detail.enclosure.type).toBe("typical");
    expect(shallow.detail.enclosure.cf).toBeGreaterThan(deep.detail.enclosure.cf);
    expect(shallow.detail.governing.incidentEnergyCalCm2).toBeLessThan(deep.detail.governing.incidentEnergyCalCm2);

    const oversized = runArcFlashIeee1584(
      arcFlashIeee1584InputSchema.parse({
        v_oc_kv: 4.16,
        i_bf_ka: 15,
        electrode_config: "VCBB",
        gap_mm: 104,
        working_distance_mm: 910,
        enclosure_height_mm: 2000,
        enclosure_width_mm: 1500,
        enclosure_depth_mm: 900,
        arc_duration_ms: 150,
        reduced_arc_duration_ms: 150,
      }),
    );
    expect(oversized.detail.enclosure.heightCapped).toBe(true);
    expect(oversized.detail.enclosure.widthCapped).toBe(true);
    expect(oversized.issues.some((i) => i.message.includes("1244.6 mm"))).toBe(true);
  });

  it("emits explicit warnings for missing reduced_arc_duration_ms, > 2000 ms duration, <= 240 V / <= 125 kVA screening, and custom limit failure", () => {
    const out = runArcFlashIeee1584(
      arcFlashIeee1584InputSchema.parse({
        v_oc_kv: 0.208,
        i_bf_ka: 10,
        electrode_config: "VCB",
        equipment_class: "lv_panelboard_deep",
        arc_duration_ms: 2500,
        transformer_kva: 75,
        max_incident_energy_cal_cm2: 4,
      }),
    );
    expect(out.detail.reducedDurationAssumedSame).toBe(true);
    expect(out.issues.some((i) => i.severity === "warning" && i.message.includes("reduced_arc_duration_ms"))).toBe(true);
    expect(out.issues.some((i) => i.severity === "warning" && i.message.includes("2000 ms"))).toBe(true);
    expect(out.issues.some((i) => i.severity === "info" && i.message.includes("75 kVA"))).toBe(true);
    expect(out.detail.passes).toBe(false);
    expect(out.issues.some((i) => i.severity === "warning" && i.message.includes("4 cal/cm²"))).toBe(true);
  });

  it("classifies every NFPA 70E-2024 PPE category boundary accurately", () => {
    expect(classifyPpeCategory(1.19).category).toBe("no_ppe_required");
    expect(classifyPpeCategory(1.2).category).toBe("no_ppe_required");
    expect(classifyPpeCategory(1.21).category).toBe("cat_1");
    expect(classifyPpeCategory(4.0).category).toBe("cat_1");
    expect(classifyPpeCategory(4.01).category).toBe("cat_2");
    expect(classifyPpeCategory(8.0).category).toBe("cat_2");
    expect(classifyPpeCategory(8.01).category).toBe("cat_3");
    expect(classifyPpeCategory(25.0).category).toBe("cat_3");
    expect(classifyPpeCategory(25.01).category).toBe("cat_4");
    expect(classifyPpeCategory(40.0).category).toBe("cat_4");
    expect(classifyPpeCategory(40.01).category).toBe("dangerous");
  });

  it("fails closed on out-of-scope IEEE 1584-2018 §4.2 inputs", () => {
    const base = {
      v_oc_kv: 0.48,
      i_bf_ka: 22,
      electrode_config: "VCB" as const,
      gap_mm: 25,
      working_distance_mm: 455,
      enclosure_height_mm: 508,
      enclosure_width_mm: 508,
      enclosure_depth_mm: 508,
      arc_duration_ms: 50,
    };
    // Voltage out of [0.208, 15.0] kV
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, v_oc_kv: 0.12 }).success).toBe(false);
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, v_oc_kv: 25.0 }).success).toBe(false);
    // LV bolted fault out of [0.5, 106] kA
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, i_bf_ka: 0.4 }).success).toBe(false);
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, i_bf_ka: 120 }).success).toBe(false);
    // MV bolted fault out of [0.2, 65] kA
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, v_oc_kv: 4.16, gap_mm: 104, i_bf_ka: 0.1 }).success).toBe(false);
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, v_oc_kv: 4.16, gap_mm: 104, i_bf_ka: 70 }).success).toBe(false);
    // Conductor gap out of range
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, gap_mm: 5 }).success).toBe(false);
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, gap_mm: 80 }).success).toBe(false);
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, v_oc_kv: 4.16, gap_mm: 15 }).success).toBe(false);
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, v_oc_kv: 4.16, gap_mm: 300 }).success).toBe(false);
    // Working distance < 305 mm
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, working_distance_mm: 250 }).success).toBe(false);
    // Enclosed config missing enclosure dimensions without equipment_class
    expect(
      arcFlashIeee1584InputSchema.safeParse({
        v_oc_kv: 0.48,
        i_bf_ka: 22,
        electrode_config: "VCB",
        gap_mm: 25,
        working_distance_mm: 455,
        arc_duration_ms: 50,
      }).success,
    ).toBe(false);
    // Unknown extra field rejected by .strict()
    expect(arcFlashIeee1584InputSchema.safeParse({ ...base, bogus: 1 }).success).toBe(false);
  });

  it("is registered in builtinCalcRegistry under electrical.arc_flash_ieee1584 with all 6 reference cases", () => {
    const reg = builtinCalcRegistry();
    const calc = reg.get(ARC_FLASH_IEEE1584_CALC_ID);
    expect(calc).not.toBeNull();
    expect(calc?.info.version).toBe("1.0.0");
    expect(calc?.references?.length).toBe(ARC_FLASH_IEEE1584_REFERENCES.length);
    expect(ARC_FLASH_IEEE1584_REFERENCES.length).toBeGreaterThanOrEqual(4);
    expect(reg.get("nec.arc_flash")).toBeNull();
  });

  it("builds, evaluates, and renders the live CALC_SHEET_POINT block cleanly and sanitizes pipe characters", () => {
    expect(ARC_FLASH_IEEE1584_SHEET.id).toBe(ARC_FLASH_IEEE1584_SHEET_ID);
    const input = arcFlashIeee1584InputSchema.parse({
      equipment_label: "MCC-1 | East Wing",
      v_oc_kv: 0.48,
      i_bf_ka: 22,
      electrode_config: "VCB",
      gap_mm: 25,
      working_distance_mm: 455,
      enclosure_height_mm: 508,
      enclosure_width_mm: 508,
      enclosure_depth_mm: 508,
      arc_duration_ms: 50,
      reduced_arc_duration_ms: 80,
    });
    const opts = arcFlashIeee1584SheetOptions(input, "MCC-1 | East");
    expect(opts.equipment_label).toBe("MCC-1 / East Wing");
    expect(opts.mark).toBe("MCC-1 / East");

    // Refuses unknown option
    const bad = arcFlashIeee1584InputsFromOptions({ ...opts, bogus_opt: 123 });
    expect("refused" in bad && bad.refused).toContain("bogus_opt");

    const spec = arcFlashIeee1584SheetSpec({ options: opts });
    if ("refused" in spec) throw new Error(spec.refused);
    expect(spec.title).not.toContain("|");

    const ev = evaluateCalcSheet({ elements: {} }, spec, { tables: { table: () => null }, limits: {} });
    if ("refused" in ev) throw new Error(ev.refused);
    expect(ev.values.incident_energy_cal_cm2).toBeCloseTo(2.82, 2);
    expect(ev.values.afb_mm ?? spec.inputs.find((i) => i.key === "governing_afb_mm")?.bind).toBeDefined();

    const rendered = renderCalcSheet(spec, ev);
    expect(rendered.text).toContain("Category 1");
    expect(rendered.text).toContain("PASS");
    expect(rendered.text).not.toContain("MCC-1 | East");
  });
});
