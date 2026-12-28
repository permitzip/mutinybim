/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { runScript, sliceModel } from "../src";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { Building } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import example from "../examples/equipment-supply-review";

async function review(feedFan: boolean, partial = false) {
  const b = new Building();
  b.place("lp-1", "switchboard", { panel_name: "LP-1" });
  b.place("disc-ef-1", "panel480", { panel_name: "Local" });
  for (const id of ["ef-1", "rec-105"]) b.place(id, "mech3", { voltage: 460, load_va: 9000 });
  b.ok({ type: "create_service_link", linkId: "to-local", sourceId: "lp-1", positions: [1, 3, 5], members: [{ elementId: "disc-ef-1" }] });
  b.ok({ type: "create_service_link", linkId: "proxy", sourceId: "lp-1", positions: [2, 4, 6],
    description: "EF-1", members: [{ elementId: "rec-105" }] });
  if (feedFan) b.ok({ type: "create_service_link", linkId: "motor", sourceId: "disc-ef-1", positions: [1, 3, 5], members: [{ elementId: "ef-1" }] });
  const slice = sliceModel(b.head, example.manifest.reads, [], SERVER_FEATURES);
  return runScript(example, { slice: partial ? { ...slice, areaOnly: true } : slice, values: {}, scriptHash: "sha256:equipment-supply" });
}

it("does not turn a labeled provision or a fed local panel into a feed at the fan", async () => {
  expect(await review(false)).toMatchObject({ kind: "edits", steps: 0, report: [{ value: {
    equipment: { status: "not_supplied", reason: "no_modeled_branch" },
    candidates: [{ relation: "candidate_only" }, { relation: "candidate_only" }],
    circuits: [{ linkId: "to-local" }, { linkId: "proxy", positions: [2, 4, 6], description: "EF-1" }],
  } }] });
});

it("separates the actual upstream part from the other circuit and reports each link once", async () => {
  expect(await review(true)).toMatchObject({ kind: "edits", steps: 0, report: [{ value: {
    equipment: { status: "connected", steps: [{ linkId: "to-local" }, { linkId: "motor" }] },
    candidates: [{ relation: "on_equipment_path" }, { relation: "separate_path" }],
    circuits: [{ linkId: "to-local" }, { linkId: "motor" }, { linkId: "proxy" }],
  } }] });
});

it("preserves incomplete coverage without guessing or exposing extra circuit details", async () => {
  expect(await review(true, true)).toMatchObject({ kind: "edits", steps: 0, report: [{ value: {
    scope: "incomplete", equipment: { status: "unassessed" },
    candidates: [{ relation: "unassessed" }, { relation: "unassessed" }], circuits: [],
  } }] });
});
