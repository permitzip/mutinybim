// SPDX-License-Identifier: Apache-2.0
/**
 * ASCE/SEI 7-22 LRFD (§2.3.1 / §2.3.6) and ASD (§2.4.1 / §2.4.5) load
 * combinations envelope calculator (`struct.load_combinations`) via
 * `structural.loadCombinationEnvelope`, plus a live calculation sheet block
 * via `structural.loadCombinationsBlock` and `documents.placeCalcBlock`.
 *
 * Every unfactored load case (D, L, Lr, S, R, W, Eh, F, H) and seismic
 * parameter (S_DS, rho, Omega_0) carries its explicit `{ value, source }`.
 * A seismic case without S_DS is refused. Omitting Omega_0 leaves the
 * basic envelopes available and reports that overstrength is unchecked.
 *
 * Run it: `npm run example -- asce7-load-combinations`
 */
import { defineScript, documents, structural, units } from "@permitzip/bim-script";

const BASIS = "Synthetic frame analysis basis (use project gravity & lateral model)";
const s = (value: number, note: string) => ({ value, source: `${BASIS}: ${note}` });

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { sheet: { type: "text", label: "Number of the new sheet", default: "S-793", maxLength: 20 } },
  run(ctx, params) {
    ctx.label("ASCE 7-22 LRFD & ASD load combinations envelope on a new sheet");
    ctx.note({
      publicNote:
        "Evaluate ASCE 7-22 LRFD (§2.3.1 / §2.3.6) and ASD (§2.4.1 / §2.4.5) load combination envelopes including ±Eh reversal, Ev = 0.2·S_DS·D, redundancy rho, and §12.4.3 overstrength Omega_0, and place the live calculation block on a new sheet.",
    });

    const spec = {
      method: "both" as const,
      unit: "kip",
      loads: {
        D: s(50, "shear wall chord dead axial demand"),
        L: s(20, "floor live axial demand (L0 <= 100 psf)"),
        S: s(20, "ASCE 7-22 Ch. 7 strength-level roof snow demand"),
        Eh: s(60, "horizontal seismic axial demand QE"),
      },
      liveFactorInCompanion: 0.5 as const,
      snowFactorInSeismic: 0.15 as const,
      sds: s(1.0, "site hazard report S_DS"),
      rho: { value: 1.3, source: "ASCE 7-22 §12.3.4.2, Seismic Design Category D (example value)" },
      omega0: { value: 3.0, source: "ASCE 7-22 Table 12.2-1, special reinforced concrete shear wall (example value)" },
    };

    const env = structural.loadCombinationEnvelope(ctx, spec);
    const checked = ctx.calcs().find((c) => c.id === "struct.load_combinations")?.references.count ?? 0;

    ctx.report("ASCE 7-22 load combinations (LRFD & ASD)", {
      unit: env.unit,
      lrfd_max: env.lrfd ? `${env.lrfd.envelope.governingMax.value} ${env.unit} (${env.lrfd.envelope.governingMax.id})` : null,
      lrfd_min: env.lrfd ? `${env.lrfd.envelope.governingMin.value} ${env.unit} (${env.lrfd.envelope.governingMin.id})` : null,
      lrfd_reversal: env.lrfd?.envelope.hasReversal ?? false,
      lrfd_overstrength: env.lrfd?.overstrengthEnvelope
        ? [env.lrfd.overstrengthEnvelope.governingMax.value, env.lrfd.overstrengthEnvelope.governingMin.value]
        : null,
      asd_max: env.asd ? `${env.asd.envelope.governingMax.value} ${env.unit} (${env.asd.envelope.governingMax.id})` : null,
      asd_min: env.asd ? `${env.asd.envelope.governingMin.value} ${env.unit} (${env.asd.envelope.governingMin.id})` : null,
      asd_reversal: env.asd?.envelope.hasReversal ?? false,
      asd_overstrength: env.asd?.overstrengthEnvelope
        ? [env.asd.overstrengthEnvelope.governingMax.value, env.asd.overstrengthEnvelope.governingMin.value]
        : null,
      warnings: env.warnings,
      reference_cases: checked,
    });

    // Ask the underlying calculation for its refusal without interrupting
    // the complete example. The envelope helper throws on invalid inputs.
    const incomplete = ctx.calc({
      calc: "struct.load_combinations",
      inputs: {
        method: spec.method, unit: spec.unit, loads: spec.loads, rho: spec.rho, omega0: spec.omega0,
        live_factor_in_companion: spec.liveFactorInCompanion, snow_factor_in_seismic: spec.snowFactorInSeismic,
      },
    });
    if (incomplete.ok) throw new Error("A seismic case needs S_DS for vertical earthquake effects.");
    ctx.report("Without S_DS", { refused: incomplete.reason });

    const { omega0: _om, ...noOmega } = spec;
    const partial = structural.loadCombinationEnvelope(ctx, noOmega);
    ctx.report("Without Omega_0", {
      ev_included: partial.evIncluded,
      warnings: partial.warnings,
    });

    const block = structural.loadCombinationsBlock({ ...spec, mark: "SW-1 Chord (Synthetic)" });
    const sheet = documents.sheet(ctx, { number: params.sheet, name: "ASCE 7-22 LOAD COMBINATIONS (SYNTHETIC CASE)" });
    documents.placeCalcBlock(ctx, sheet, block.template, { x: units.mm(25), y: units.mm(20) }, {
      title: "ASCE 7-22 LOAD COMBINATIONS — LRFD & ASD (SYNTHETIC CASE)",
      options: block.options,
    });
  },
});
