// SPDX-License-Identifier: Apache-2.0

import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, SITE_ID, asElementId, asRevision, canonicalJson } from "@permitzip/bim-kernel";
import { compileModelToEpJson, validateEpJsonDocument } from "../src";

beforeAll(() => {
  installFirstPartyAddOns();
});

describe("@permitzip/bim-pack-thermal epJSON 26.1 compiler (#306)", () => {
  it("keeps the default location warning until annual weather supplies coordinates", () => {
    const model = { modelId: "weather-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const datesOnly = compileModelToEpJson(model, { annual: {} });
    expect(datesOnly.epJson["Site:Location"]).toMatchObject({ "Default Site": { latitude: 39.7392, longitude: -104.9903 } });
    expect(datesOnly.warnings.join(" ")).toContain("39.7392, -104.9903");

    const epwText = [
      "LOCATION,Test City,AA,USA,Test,000000,42,-72,-5,50",
      "DESIGN CONDITIONS,0", "TYPICAL/EXTREME PERIODS,0", "GROUND TEMPERATURES,0",
      "HOLIDAYS/DAYLIGHT SAVINGS,No,0,0,0", "COMMENTS 1,Test", "COMMENTS 2,Test",
      "DATA PERIODS,1,1,Data,Sunday,1/1,12/31", "2024,1,1,1,60",
    ].join("\n");
    const imported = compileModelToEpJson(model, { annual: { epwText } });
    expect(imported.epJson["Site:Location"]).toMatchObject({ "Test City, AA": { latitude: 42, longitude: -72 } });
    expect(imported.warnings.join(" ")).not.toMatch(/39\.7392|-104\.9903|starter|synthesi/i);
  });

  it("keeps the default location warning in its place, after the non-convex notice", () => {
    const model = createShowcaseDemoModel("showcase-warning-order");
    const elements = { ...model.elements };
    delete elements[asElementId(SITE_ID)];
    const { warnings } = compileModelToEpJson({ ...model, elements });
    // Hashed design-day receipts include these warnings in order.
    expect(warnings[0]).toContain("Non-convex space(s)");
    expect(warnings[1]).toContain("39.7392, -104.9903");
  });

  it("compiles Showcase deterministically (byte-for-byte identical) and passes structural epJSON validation", () => {
    const model = createShowcaseDemoModel("showcase-epjson");
    const a = compileModelToEpJson(model);
    const b = compileModelToEpJson(model);

    expect(canonicalJson(a.epJson)).toBe(canonicalJson(b.epJson));
    expect(a.digest).toBe(b.digest);

    expect(a.counts.zones).toBeGreaterThanOrEqual(7);
    expect(a.counts.surfaces).toBeGreaterThanOrEqual(40);
    expect(a.counts.fenestrations).toBeGreaterThanOrEqual(10);
    expect(a.counts.designDays).toBe(3);

    const validation = validateEpJsonDocument(a.epJson);
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);

    // Must preserve both RTU dry-bulb & DOAS peak-enthalpy design days + site barometric pressure
    const dds = Object.keys((a.epJson as Record<string, Record<string, unknown>>)["SizingPeriod:DesignDay"] ?? {});
    expect(dds.length).toBe(3);
  });
});
