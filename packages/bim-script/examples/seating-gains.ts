// SPDX-License-Identifier: Apache-2.0
import { defineScript, mechanical, thermal } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const spaceId = "sp-201";
    if (!ctx.model.find(spaceId)) {
      ctx.report("Input", "Select a room with known occupancy and heat gains or use Showcase conference room 201.");
      return;
    }
    const row = mechanical.envelopeSchedule(ctx, { spaceIds: [spaceId] }).spaceAssumptions.find(r => r.spaceId === spaceId);
    if (!row || !Number.isSafeInteger(row.occupants)) {
      ctx.report("Input", "Confirm a whole occupied count and the heat gain assumptions before allocating seating.");
      return;
    }
    // Design occupancy at full load. The seating split and lighting watts are illustrative.
    const gains = row.gains.people;
    ctx.report("Review occupancy and schedule", { people: row.occupants, basis: row.occupantSource, hours: gains.hours });
    ctx.report("Conference room at full occupancy", thermal.allocateSeatingGains({
      spaceId, source: "Room assumptions with sample seating and lights", interval: "Full occupancy",
      people: row.occupants, totalWPerPerson: gains.heatW.value, sensibleWPerPerson: gains.sensibleW, lightingW: 400,
      areas: [{ id: "front", people: Math.floor(row.occupants / 2), lightingW: 200 }],
    }));
  },
});
