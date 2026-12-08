/**
 * @jest-environment node
 *
 * `@permitzip/bim-script` exposure for typical-unit `load_template` CRUD and
 * synced `load_point` instantiation (`building.loadTemplate`, `building.loadTemplates`,
 * `building.placeTemplateLoads`, `building.deleteLoadTemplate`) (#656).
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, planCommit, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { building, defineScript, runScript, sliceModel } from "../src";

beforeAll(() => {
  installFirstPartyAddOns();
});

let seq = 0;
function commit(model: ModelState, command: Command): ModelState {
  const d = withUpgradePolicy(() => true, () =>
    planCommit(
      model,
      [],
      {
        idempotencyKey: `lt-script-${++seq}`,
        baseRevision: model.revision,
        actor: { id: "avery", name: "Avery", kind: "human" },
        command,
      },
      () => "2026-12-07T00:00:00.000Z",
    ),
  );
  if (!d.ok) throw new Error(`${command.type} failed: ${d.error.message}`);
  return d.model;
}

describe("building load templates in @permitzip/bim-script (#656)", () => {
  it("defines a template (auto-adopting starter connection types), places synced instances, updates live, and deletes unused templates", async () => {
    let model: ModelState = {
      modelId: "lt-script-model",
      revision: 0 as ModelState["revision"],
      elements: {},
      connections: [],
      settings: DEFAULT_SETTINGS,
    };
    model = commit(model, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });

    let captured: {
      readonly initialVa?: number;
      readonly updatedVa?: number;
      readonly countAfterDelete?: number;
    } = {};

    const script = defineScript({
      kind: "layout",
      reads: { all: true },
      notes: { publicNote: "Create and sync multifamily typical unit load templates" },
      run(ctx) {
        building.loadTemplate(ctx, {
          key: "UNIT-2BR",
          name: "2-Bedroom Typical Unit",
          items: [
            { connectionType: "WC-FT", count: 2 },
            { connectionType: "LAV", count: 2 },
            { service: "power", label: "Unit demand", values: { va: 14000 } },
          ],
        });
        const placed = building.placeTemplateLoads(ctx, {
          template: "UNIT-2BR",
          instances: [
            { id: "lp-201-pwr", mark: "201-PWR", service: "power" },
            { id: "lp-202-pwr", mark: "202-PWR", service: "power" },
            { id: "lp-201-cw", mark: "201-CW", service: "cold_water" },
          ],
        });
        const initialVa = Number(placed.rolledUp.va ?? 0);

        const updated = building.loadTemplate(ctx, {
          key: "UNIT-2BR",
          name: "2-Bedroom Typical Unit",
          items: [
            { connectionType: "WC-FT", count: 2 },
            { connectionType: "LAV", count: 2 },
            { service: "power", label: "Unit demand", values: { va: 16500 } },
          ],
        });
        const updatedVa = Number(updated.rolledUp.va ?? 0);

        building.loadTemplate(ctx, {
          key: "TEMP-STUDIO",
          name: "Temp Studio",
          items: [{ service: "power", values: { va: 8000 } }],
        });
        building.deleteLoadTemplate(ctx, "TEMP-STUDIO");
        const countAfterDelete = building.loadTemplates(ctx).length;
        captured = { initialVa, updatedVa, countAfterDelete };
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, { all: true }),
      values: {},
      scriptHash: "sha256:lt-script",
    });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") throw new Error("expected edits");
    for (const cmd of out.batches) model = commit(model, cmd);

    expect(captured.initialVa).toBe(28000);
    expect(captured.updatedVa).toBe(33000);
    expect(captured.countAfterDelete).toBe(1);
  });
});
