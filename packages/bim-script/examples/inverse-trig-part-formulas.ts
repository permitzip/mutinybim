/**
 * Two placed parts share y = 1 and the same inverse-sine / inverse-cosine
 * inputs. Their only difference is x = ±1, so the schedule demonstrates both
 * atan2 quadrants while reading every result from evaluated part parameters.
 */
import { building, defineScript, documents, equipment, parts, units } from "@permitzip/bim-script";

const cases = [
  { id: "inverse-trig.atan2-q1", mark: "ATAN2-Q1", x: 1, expected: 45 },
  { id: "inverse-trig.atan2-q2", mark: "ATAN2-Q2", x: -1, expected: 135 },
] as const;

const expectedShared = { asin_angle: 30, acos_angle: 60, atan_angle: 45 };

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "part_type", "view"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Added two synthetic inverse-trig formula markers for formula readback." });
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const marker = parts.part("Inverse trig formula example", { type: "Formula marker", category: "generic" });
    marker.box({ length: units.mm(80), width: units.mm(30), height: units.mm(20) });
    const base = marker.build();
    const definition = {
      ...base,
      planDisplay: "symbol" as const,
      symbol: [...base.symbol, {
        kind: "line" as const,
        from: [0, 0] as const,
        to: [
          { formula: "100*cos(atan2_angle)" },
          { formula: "100*sin(atan2_angle)" },
        ] as const,
        units: "model" as const,
        detailLevels: ["coarse" as const],
      }],
      instanceParams: [
        ...base.instanceParams,
        { name: "atan2_y", label: "Atan2 Y", kind: "number" as const },
        { name: "atan2_x", label: "Atan2 X", kind: "number" as const },
        { name: "atan2_angle", label: "Atan2 angle", kind: "angle" as const, formula: "atan2(atan2_y, atan2_x)" },
        { name: "asin_input", label: "Asin input", kind: "number" as const },
        { name: "asin_angle", label: "Asin angle", kind: "angle" as const, formula: "asin(asin_input)" },
        { name: "acos_input", label: "Acos input", kind: "number" as const },
        { name: "acos_angle", label: "Acos angle", kind: "angle" as const, formula: "acos(acos_input)" },
        { name: "atan_angle", label: "Atan of Y", kind: "angle" as const, formula: "atan(atan2_y)" },
      ],
      tagFields: ["mark", "atan2_angle"],
    };
    ctx.edit({ type: "save_part_types", label: "Define inverse trig formula marker", types: [{ typeId: "example.inverse_trig_angle_marker", definition }] });

    const placed = cases.map((item, i) => equipment.place(ctx, {
      id: item.id,
      level,
      type: "example.inverse_trig_angle_marker",
      at: { x: units.mm(i * 120), y: units.mm(0) },
      mark: item.mark,
      values: { atan2_y: 1, atan2_x: item.x, asin_input: 0.5, acos_input: 0.5 },
    }));

    const schedule = documents.schedule(ctx, {
      name: "Inverse trig formula results",
      classes: ["gen.generic_model"],
      filters: [{ path: "family", op: "equals", value: "Inverse trig formula example" }],
      columns: ["mark",
        { id: "atan2_angle", kind: "field", path: "param.atan2_angle", heading: "Atan2 angle" },
        { id: "asin_angle", kind: "field", path: "param.asin_angle", heading: "Asin angle" },
        { id: "acos_angle", kind: "field", path: "param.acos_angle", heading: "Acos angle" },
        { id: "atan_angle", kind: "field", path: "param.atan_angle", heading: "Atan angle" }],
      id: "inverse-trig.formula-results",
    });
    const rows = documents.scheduleRows(ctx, schedule).rows;
    const actual: Record<string, typeof expectedShared & { atan2_angle: number }> = {};
    for (let i = 0; i < placed.length; i++) {
      const instance = placed[i]!;
      const item = cases[i]!;
      const row = rows.find((candidate) => candidate.element === instance.id);
      if (!row) throw new Error(`The schedule is missing placed part ${instance.id}.`);
      const values = {
        atan2_angle: Number(row.cells.atan2_angle),
        asin_angle: Number(row.cells.asin_angle),
        acos_angle: Number(row.cells.acos_angle),
        atan_angle: Number(row.cells.atan_angle),
      };
      const expected = { atan2_angle: item.expected, ...expectedShared };
      for (const [name, value] of Object.entries(values)) {
        if (!Number.isFinite(value) || Math.abs(value - expected[name as keyof typeof expected]) > 1e-9) {
          throw new Error(`${instance.id} ${name} resolved to ${String(row.cells[name])}; expected ${expected[name as keyof typeof expected]} degrees.`);
        }
      }
      actual[instance.id] = values;
    }
    ctx.report("Resolved inverse trig formulas (degrees)", actual);
    ctx.label("Evaluate inverse trig formulas on two placed part parameters");
  },
});
