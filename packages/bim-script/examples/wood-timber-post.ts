// SPDX-License-Identifier: Apache-2.0
/**
 * Checks a solid timber post with struct.wood_beam_column under gravity load
 * and wind on both axes, and the solid timber beam over it with
 * struct.wood_member, by allowable stress design.
 *
 * The loads and design values are round SAMPLE numbers. A timber's values come
 * from Table 4D of the NDS Supplement, by species, grade and classification:
 * state yours. Check any result before it is used.
 *
 * Run it: `npm run example -- wood-timber-post`.
 */
import { defineScript, structural, type ScriptContext } from "@permitzip/bim-script";

const POST = {
  mark: "P-1",
  method: "ASD",
  values: {
    id: "sample-post", family: "timber", species: "SAMPLE", grade: "No. 1, posts and timbers",
    fb_psi: 1200, fv_psi: 170, fc_psi: 1000, fc_perp_psi: 600, e_psi: 1_600_000, emin_psi: 580_000,
    source: { document: "SAMPLE values", edition: "2018", table: "SAMPLE" },
  },
  thickness_in: 5.5,
  depth_in: 5.5,
  length_in: 120,
  ke: 1,
  weak_axis: { unbraced_length_in: 120, ke: 1 },
  axial: [{ case: "D", lb: 5000 }, { case: "S", lb: 8000 }],
  side_load: [{ case: "W", plf: 40 }],
  weak_side_load: [{ case: "W", plf: 20 }],
  weak_axis_fb_psi: 1200,
  load_source: "SAMPLE loads",
  eccentricity_in: { strong: 0, weak: 0 },
  compression_edge: "continuously_braced",
  side_deflection: { limit: 180, wind_share: 0.42, source: "SAMPLE limit" },
  bears_on: { top: "designed_elsewhere", bottom: "designed_elsewhere" },
};

/** The beam over the post: a timber too, by its own classification, deeper than 12 in. so Fb comes down with its depth. */
const BEAM = {
  mark: "B-1",
  method: "ASD",
  values: { ...POST.values, id: "sample-beam", grade: "No. 1, beams and stringers" },
  thickness_in: 5.5,
  depth_in: 13.5,
  length_ft: 20,
  supports: [{ at_ft: 0, name: "Wall", bearing_length_in: 5.5 }, { at_ft: 10, name: "P-1", bearing_length_in: 5.5 }, { at_ft: 20, name: "Wall", bearing_length_in: 5.5 }],
  loads: [{ kind: "line", case: "D", plf: 250 }, { kind: "line", case: "S", plf: 500 }, { kind: "line", case: "W", plf: -150 }],
  load_source: "SAMPLE loads",
  self_weight: { density_pcf: 35 },
  top_edge: "continuously_braced",
  bottom_edge: "at_supports",
  live_deflection_limit: 360,
  total_deflection_limit: 240,
  wind_deflection: { limit: 180, wind_share: 0.42, source: "SAMPLE limit" },
};

/** A model with no Codes of Record gets SAMPLE ones, so the example runs. */
function record(ctx: ScriptContext, family: "nds" | "asce7", instrument: string, edition: string): void {
  const key = `code_of_record.structural.${family}`;
  if (ctx.model.ofKind("determination").some((d) => "determination" in d && (d.determination as { readonly key?: unknown }).key === key)) return;
  ctx.edit({
    type: "record_determination", determinationId: `det-code-structural-${family}-sample`, subject: { kind: "model" }, key, title: `Structural Code of Record: ${instrument} ${edition} (SAMPLE)`, value: `${instrument} ${edition}`,
    inputs: [{ key: "instrument", value: instrument }, { key: "edition", value: edition }, { key: "source_reference", value: "SAMPLE record for this example; replace with the project's adoption record" }],
    reasoning: "SAMPLE record so the example runs on a model with none. Not an adoption finding.", decidedBy: "Example script", decidedAt: "2026-12-26T00:00:00Z", edition, confidence: "low",
  });
}

export default defineScript({
  kind: "layout",
  reads: { kinds: ["determination"] },
  parameters: {},
  run(ctx) {
    record(ctx, "nds", "NDS", "2018");
    record(ctx, "asce7", "ASCE 7", "2016");
    const post = structural.checkWoodColumn(ctx, POST);
    ctx.report("Timber post", { status: post.status, governing: post.governing, maxUtilisation: post.maxUtilisation, problems: post.problems });
    const beam = structural.checkWoodMember(ctx, BEAM);
    ctx.report("Timber beam", { status: beam.status, governing: beam.governing, maxUtilisation: beam.maxUtilisation, problems: beam.problems });
  },
});
