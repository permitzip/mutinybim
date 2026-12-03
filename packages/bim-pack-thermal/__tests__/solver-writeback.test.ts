// SPDX-License-Identifier: Apache-2.0

import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { executeCommand } from "@permitzip/bim-kernel";
import { AnalyticalDesignDaySolver, buildThermalLoadWritebackCommands } from "../src";

beforeAll(() => {
  installFirstPartyAddOns();
});

describe("@permitzip/bim-pack-thermal solver & idempotent load_point writeback (#306)", () => {
  it("solves Showcase design-day loads and emits idempotent calc load_point writeback commands", async () => {
    const model = createShowcaseDemoModel("showcase-solve");
    const solver = new AnalyticalDesignDaySolver();
    const res = await solver.solve({ model });

    expect(res.status).toBe("succeeded");
    expect(res.spaces.length).toBeGreaterThanOrEqual(7);
    expect(res.totals.coolingTotalW).toBeGreaterThan(5000);
    expect(res.totals.heatingTotalW).toBeGreaterThan(3000);

    const firstPass = buildThermalLoadWritebackCommands(model, res);
    expect(firstPass.length).toBeGreaterThan(0);

    let updated = model;
    for (const cmd of firstPass) {
      const applied = executeCommand(updated, cmd);
      expect(applied.ok).toBe(true);
      if (applied.ok) updated = applied.model;
    }

    // Re-running writeback with identical results must emit zero commands (strictly idempotent).
    const secondPass = buildThermalLoadWritebackCommands(updated, res);
    expect(secondPass).toEqual([]);
  });
});
