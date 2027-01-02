/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
// Showcase sheet M-740 prints an order. This asks for it again, from the parts as they stand in the Showcase.
import type { ModelState } from "@permitzip/bim-kernel";
import { installSequenceOf, proposeInstallSequence } from "@permitzip/bim-kernel/calc-sheets";
import { createShowcaseDemoModel, SHOWCASE_SKID } from "@permitzip/bim-first-party/seed";
import { checkFitOrder, takeApart } from "@permitzip/bim-moves";

const full = createShowcaseDemoModel("showcase-take-apart");
const pieces = SHOWCASE_SKID.off.map(p => p.partId);
// The Showcase holds things no check can place, so there the honest answer is "not proven". The printed order is for the skid and its slab alone.
const only = new Set(["L1", SHOWCASE_SKID.floor, SHOWCASE_SKID.link, ...pieces, ...pieces.map(id => `${id}-type`)]);
const alone: ModelState = { ...full, elements: Object.fromEntries(Object.entries(full.elements).filter(([id]) => only.has(id))) };

it("prints the order the check finds, and the one it refuses", () => {
  const apart = takeApart(alone, { pieces }, []);
  expect(apart).toMatchObject({ state: "order-found", stuck: [], putBack: { state: "fits" } });
  expect(apart.off.map(({ partId, round, direction }) => ({ partId, round, direction }))).toEqual(SHOWCASE_SKID.off);

  const { controller, motor, cover } = SHOWCASE_SKID;
  const proposal = proposeInstallSequence(alone, { assembly: "Pump skid", members: pieces });
  expect(proposal.edges).toContainEqual({ from: controller, to: motor, reason: "feeds" });
  const rest = [...SHOWCASE_SKID.off].reverse().map(p => p.partId).filter(id => id !== controller && id !== cover && id !== motor);
  const wired = checkFitOrder(alone, { order: [...rest, cover, controller, motor].map(partId => ({ partId })) }, []);
  expect(wired).toMatchObject({ state: "refused", refusedAt: pieces.length - 1 });
  expect(wired.steps.at(-1)).toMatchObject({ partId: motor, why: "no-straight-way-in" });
  expect(wired.steps.at(-1)?.by).toContain(cover);
});

it("says not proven in the whole Showcase, and never clear", () => {
  const answer = takeApart(full, { pieces }, []);
  expect(answer).toMatchObject({ state: "not-proven", off: [] });
  expect(answer.stuck.some(s => s.why === "not-proven")).toBe(true);
});

it("names every piece in one step of the sheet", () => {
  const read = installSequenceOf(full, SHOWCASE_SKID.steps);
  expect(read).toMatchObject({ complete: true, unassigned: [], repeated: [], missing: [] });
  expect(read.steps).toHaveLength(7);
});
