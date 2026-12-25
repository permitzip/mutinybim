/**
 * @jest-environment node
 *
 * Showcase sheet S-535 is the `structural-reinforcement-details` example, run through the script kit and given stable
 * ids. This test keeps the checked-in seed (packages/bim-first-party) identical to what the script produces, so the
 * Showcase can't drift from the public API it demonstrates. After changing the example or the kit, regenerate with
 * `UPDATE_S535=1 npx jest packages/bim-script/__tests__/showcase-structural-reinforcement.test.ts`.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_SETTINGS, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { showcaseStructuralReinforcement } from "../../bim-first-party/src/seed/showcase-structural-reinforcement";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { runScript, sliceModel } from "../src";
import script from "../examples/structural-reinforcement-details";

const SEED = resolve(__dirname, "../../bim-first-party/src/seed/showcase-structural-reinforcement.ts");
const VIEW_NAMES: Record<string, string> = { "REINFORCED PAD FOOTING WITH PEDESTAL": "pad", "REINFORCED WALL ON STRIP FOOTING": "wall", "REINFORCED SLAB ON GRADE": "slab", "TIED COLUMN SECTION": "column" };
const STYLE_NAMES: Record<string, string> = { "Cast-in-place concrete": "concrete", Earth: "earth", "Reinforcing bar": "bar", "Reinforcing bar section": "bar-section", "Finished grade": "grade-finished", "Existing grade": "grade-existing" };

async function fromScript(): Promise<Command[]> {
  const base: ModelState = { modelId: "s535", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const slice = sliceModel(base, script.manifest.reads, [], Object.values(PROTOCOL_FEATURES));
  const out = await runScript(script, { slice, values: {}, scriptHash: "s535" });
  if (out.kind !== "edits") throw new Error("expected edits");
  let text = JSON.stringify((out.batches[0] as unknown as { commands: Command[] }).commands);
  const cmds = JSON.parse(text) as Array<Record<string, string>>;
  const swap = (from: string, to: string) => (text = text.split(from).join(to));
  for (const c of cmds) {
    if (c.type === "create_view") swap(c.viewId as string, `view-s535-${VIEW_NAMES[c.name as string]}`);
    if (c.type === "create_graphic_style") swap(c.styleId as string, `gs-s535-${STYLE_NAMES[c.name as string]}`);
    if (c.type === "create_sheet") swap(c.sheetId as string, "sheet-s535");
  }
  const vpNames = ["pad", "wall", "slab", "column"];
  let vp = 0;
  for (const c of JSON.parse(text) as Array<Record<string, string>>) if (c.type === "place_viewport") swap(c.viewportId as string, `vp-s535-${vpNames[vp++]}`);
  const final = JSON.parse(text) as Array<Record<string, unknown>>;
  for (const c of final) if (c.type === "create_sheet") Object.assign(c, { number: "S-535", group: "Structural", sortOrder: 377 });
  return final as unknown as Command[];

}

describe("Showcase S-535", () => {
  it("is the reinforcement example, unchanged", async () => {
    const expected = await fromScript();
    if (process.env.UPDATE_S535) {
      const body = expected.map((c) => `  ${JSON.stringify(c)},`).join("\n");
      writeFileSync(
        SEED,
        `// SPDX-License-Identifier: Apache-2.0\nimport type { Command } from "@permitzip/bim-kernel";\n\n/**\n * S-535: reinforced structural details. Generated from packages/bim-script/examples/structural-reinforcement-details.ts\n * by packages/bim-script/__tests__/showcase-structural-reinforcement.test.ts (UPDATE_S535=1), which fails if this list\n * differs from what the script produces. Every engineering value in it is an illustrative drawing input, not a design.\n */\nexport const REINFORCEMENT_SHEET = "sheet-s535";\n\nexport function showcaseStructuralReinforcement(): readonly Command[] {\n  return [\n${body}\n  ] as readonly Command[];\n}\n`,
      );
    }
    expect(showcaseStructuralReinforcement()).toEqual(expected);
  });
});
