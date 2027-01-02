// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import type { ModelState } from "@permitzip/bim-kernel/types";
import { framePackage } from "../../bim-pack-structural/src/fabrication/frame-package";
import { readIdentityMap } from "../../bim-pack-structural/src/fabrication/frame-identity-map";
import { BUILDING_JOB, steelFrame } from "../../bim-pack-structural/__tests__/steel-frame-kit";
import { exportIfc } from "../src";

/** The design's own IFC file and the fabrication one have no GlobalId in common for a member. The identity map is what joins them, so what it says of the design file has to be what that file says. */
const text = (model: ModelState, project: string): string => exportIfc({ model, project: { id: project, name: "Steel frame" }, timeStamp: "2026-12-31T00:00:00Z" }).text;
const made = framePackage(steelFrame(), BUILDING_JOB, { timeStamp: "2026-12-31T00:00:00Z" });
if ("problems" in made) throw new Error(made.problems.join("\n"));
const read = readIdentityMap(String(made.files.find((f) => f.name.endsWith("_identity-map.json"))?.data));
if ("problems" in read) throw new Error(read.problems.join("\n"));
const map = read, shop = String(made.files.find((f) => f.name.endsWith(".ifc"))?.data), members = map.things.filter((t) => t.kind === "beam" || t.kind === "column");
const line = (file: string, id: string): string => new RegExp(`^#\\d+=(IFC\\w+)\\('${id.replace(/\$/g, "\\$")}',[^\\n]*`, "m").exec(file)?.[0] ?? "";

it("names each member's GlobalId in the design's own file, and its other one in the fabrication file", () => {
  const model = steelFrame(), design = text(model, model.modelId);
  expect(members).toHaveLength(15);
  for (const t of members) {
    expect([t.id, line(design, t.design?.globalId ?? "none")]).toEqual([t.id, expect.stringContaining(t.kind === "beam" ? "=IFCBEAM(" : "=IFCCOLUMN(")]);
    expect(line(design, t.design?.globalId ?? "none")).toContain(`'${t.id.toUpperCase()}'`);
    expect(line(shop, t.ifc?.globalId ?? "none")).toContain(t.kind === "beam" ? "=IFCBEAM(" : "=IFCCOLUMN(");
    // The design's beam runs to the columns' middles, and the shop's is cut, holed and coped. They are not one thing, and do not say they are.
    expect(line(shop, t.design?.globalId ?? "none")).toBe("");
  }
});
it("says which project the design file's GlobalIds hold for, since another project's file has others", () => {
  const model = steelFrame(), other = text(model, "another-project");
  expect(map.model.id).toBe(model.modelId); expect(JSON.stringify(map.designIfc)).toMatch(/project with another ID/i);
  for (const t of members) expect(line(other, t.design?.globalId ?? "none")).toBe("");
});
