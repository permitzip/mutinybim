/**
 * Renaming a panel (NDP-1 to P1) renames a schedule view that was named for
 * that panel. A name someone typed, or a view that only happens to start with
 * "Panel", stays as it is.
 */
import { boundScheduleViewRenames, builtinFormTemplate, type Command } from "@permitzip/bim-kernel";
import { bindModelPacks, PackSet, unbindModelPacks, withModelPacks } from "@permitzip/bim-kernel/packs";
import { ELECTRICAL_PACK } from "@permitzip/bim-pack-electrical";
import { defineScript, documents, runScript, sliceModel } from "@permitzip/bim-script";
import { Building, type Building as BuildingModel } from "../../bim-kernel/__tests__/fixtures/electrical-building";

const MODEL = "e1";

beforeAll(() => bindModelPacks(MODEL, PackSet.create([ELECTRICAL_PACK])));
afterAll(() => unbindModelPacks(MODEL));

function viewName(b: BuildingModel, id: string): string {
  const el = b.el(id);
  if (el.kind !== "view") throw new Error(`${id} is not a view`);
  return el.name;
}

function schedule(viewId: string, name: string, elementId: string, kind: "panel" | "switchboard"): Command {
  return { type: "create_view", viewId, name, viewType: "schedule", props: { formSchedule: { kind, elementId, template: builtinFormTemplate(kind) } } };
}

describe("a schedule view follows its equipment", () => {
  it("renames Panel NDP-1 schedule to Panel P1 schedule in the same edit, and undo puts both back", () => {
    const b = new Building();
    b.place("ndp", "panel208", { panel_name: "NDP-1" });
    b.ok(schedule("v-ndp", "Panel NDP-1 schedule", "ndp", "panel"));
    const cs = b.ok({ type: "set_parameters", id: "ndp", scope: "instance", values: { panel_name: "P1" } });
    expect(viewName(b, "v-ndp")).toBe("Panel P1 schedule");
    const panel = b.el("ndp");
    expect(panel.kind === "part" && panel.values.panel_name).toBe("P1");
    b.ok({ type: "undo", revision: cs.revision });
    expect(viewName(b, "v-ndp")).toBe("Panel NDP-1 schedule");
    const back = b.el("ndp");
    expect(back.kind === "part" && back.values.panel_name).toBe("NDP-1");
  });

  it("leaves a hand-typed name, and a view that is not a generated schedule name", () => {
    const b = new Building();
    b.place("ndp", "panel208", { panel_name: "NDP-1" });
    b.ok(schedule("v-hand", "Kitchen panels", "ndp", "panel"));
    b.ok(schedule("v-sheet", "E-601 panel", "ndp", "panel"));
    b.ok(schedule("v-short", "Panel L1", "ndp", "panel"));
    b.ok({ type: "create_view", viewId: "v-plan", name: "Panel NDP-1 schedule", viewType: "floor_plan", props: { level: "Level 1" } });
    b.ok({ type: "set_parameters", id: "ndp", scope: "instance", values: { panel_name: "P1" } });
    expect(viewName(b, "v-hand")).toBe("Kitchen panels");
    expect(viewName(b, "v-sheet")).toBe("E-601 panel");
    expect(viewName(b, "v-short")).toBe("Panel L1");
    expect(viewName(b, "v-plan")).toBe("Panel NDP-1 schedule");
  });

  it("does not churn capitalization while the equipment token is already current", () => {
    const b = new Building();
    b.place("ndp", "panel208", { panel_name: "NDP-1" });
    b.ok(schedule("v-ndp", "Panel NDP-1 Schedule", "ndp", "panel"));
    b.ok({ type: "set_parameters", id: "ndp", scope: "instance", values: { fed_from: "D-P1" } });
    expect(viewName(b, "v-ndp")).toBe("Panel NDP-1 Schedule");
    b.ok({ type: "set_parameters", id: "ndp", scope: "instance", values: { panel_name: "P1" } });
    expect(viewName(b, "v-ndp")).toBe("Panel P1 schedule");
  });

  it("gives the next free name when Panel P1 schedule is already taken, and drops a stale numeric suffix", () => {
    const b = new Building();
    b.place("p1", "panel208", { panel_name: "P1" });
    b.place("ndp", "panel208", { panel_name: "NDP-1" });
    b.ok(schedule("v-p1", "Panel P1 schedule", "p1", "panel"));
    b.ok(schedule("v-ndp", "Panel NDP-1 schedule 2", "ndp", "panel"));
    b.ok({ type: "set_parameters", id: "ndp", scope: "instance", values: { panel_name: "P1" } });
    expect(viewName(b, "v-p1")).toBe("Panel P1 schedule");
    expect(viewName(b, "v-ndp")).toBe("Panel P1 schedule 2");
  });

  it("follows a switchboard the same way, without the Panel prefix, and leaves a name someone typed", () => {
    const b = new Building();
    b.place("sw", "switchboard", { panel_name: "MDP" });
    b.ok(schedule("v-sw", "MDP schedule", "sw", "switchboard"));
    b.ok(schedule("v-hand", "Main Service Distribution schedule", "sw", "switchboard"));
    b.ok({ type: "set_parameters", id: "sw", scope: "instance", values: { panel_name: "GEAR" } });
    expect(viewName(b, "v-sw")).toBe("GEAR schedule");
    expect(viewName(b, "v-hand")).toBe("Main Service Distribution schedule");
  });

  it("follows the mark when that is the name the schedule shows", () => {
    const b = new Building();
    b.place("ndp", "panel208", {}, "NDP-1");
    b.ok(schedule("v-ndp", "Panel NDP-1 schedule", "ndp", "panel"));
    b.ok({ type: "set_parameters", id: "ndp", scope: "instance", mark: "P1" });
    expect(viewName(b, "v-ndp")).toBe("Panel P1 schedule");
  });

  it("keeps the view when the panel name is what the schedule shows and only the mark changes", () => {
    const b = new Building();
    b.place("ndp", "panel208", { panel_name: "NDP-1" }, "old");
    b.ok(schedule("v-ndp", "Panel NDP-1 schedule", "ndp", "panel"));
    b.ok({ type: "set_parameters", id: "ndp", scope: "instance", mark: "P1" });
    expect(viewName(b, "v-ndp")).toBe("Panel NDP-1 schedule");
  });

  it("skips a rename that would be longer than a view name can be", () => {
    const b = new Building();
    b.place("ndp", "panel208", { panel_name: "NDP-1" });
    b.ok(schedule("v-ndp", "Panel NDP-1 schedule", "ndp", "panel"));
    b.ok({ type: "set_parameters", id: "ndp", scope: "instance", values: { panel_name: "P".repeat(110) } });
    expect(viewName(b, "v-ndp")).toBe("Panel NDP-1 schedule");
  });

  it("renames only a view still named for the previous equipment name, not one that is merely stale", () => {
    const b = new Building();
    b.place("ndp", "panel208", { panel_name: "P1" });
    b.ok(schedule("v-ndp", "Panel NDP-1 schedule", "ndp", "panel"));
    b.ok({ type: "set_parameters", id: "ndp", scope: "instance", values: { fed_from: "D-P1" } });
    expect(viewName(b, "v-ndp")).toBe("Panel NDP-1 schedule");
    const plan = withModelPacks(MODEL, () => boundScheduleViewRenames(b.head.elements, "ndp", "NDP-1"));
    expect(plan).toEqual([{ viewId: "v-ndp", name: "Panel P1 schedule" }]);
    expect(withModelPacks(MODEL, () => boundScheduleViewRenames(b.head.elements, "ndp", "P1"))).toEqual([]);
  });

  it("names a panel schedule for the panel when a script leaves the name off", async () => {
    const b = new Building();
    b.place("ndp", "panel208", { panel_name: "NDP-1" });
    b.ok(schedule("v-taken", "Panel NDP-1 schedule", "ndp", "panel"));
    const script = defineScript({
      kind: "layout",
      reads: { kinds: ["part", "part_type", "view"] },
      parameters: {},
      run(ctx) {
        documents.formSchedule(ctx, { id: "v-auto", kind: "panel", element: "ndp" });
        documents.formSchedule(ctx, { id: "v-given", kind: "panel", name: "Kitchen panels", element: "ndp" });
      },
    });
    const out = await runScript(script, { slice: sliceModel(b.head, script.manifest.reads), values: {}, scriptHash: "panel-schedule-name" });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    for (const batch of out.batches) b.ok(batch);
    expect(viewName(b, "v-auto")).toBe("Panel NDP-1 schedule 2");
    expect(viewName(b, "v-given")).toBe("Kitchen panels");
  });
});
