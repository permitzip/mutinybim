/**
 * @jest-environment node
 *
 * A recorded electrical code that clearly isn't the NEC never runs on NEC
 * tables and is never called NEC (#1512). NEC names, plain years, states with
 * an adoption on file and names nobody recognizes keep the result and the run
 * key they had.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { builtinCalcRegistry, type RunRequest } from "../src";

installFirstPartyAddOns();
const registry = builtinCalcRegistry();
const INPUTS = { circuit: "feeder", system: "3ph_4w", voltage_v: 480, continuous_load_a: 100, length_ft: 250 };
const run = (request: Omit<RunRequest, "calc" | "inputs">) => registry.run({ calc: "nec.size_circuit", inputs: INPUTS, ...request });
const adopted = (codeName: string, edition: string) => ({ projectAdoption: { codeName, edition, status: "confirmed" as const } });

describe("a recorded code that isn't the NEC", () => {
  it.each([
    ["I.S. 10101", "2020", "I.S. 10101 2020"],
    ["I.S. 10101:2020", "2020", "I.S. 10101:2020"],
    ["CEC", "2024", "CEC 2024"],
    ["CEC 2024", "2024", "CEC 2024"],
    ["Canadian Electrical Code", "2024", "Canadian Electrical Code 2024"],
    ["CSA C22.1", "24", "CSA C22.1 24"],
    ["CSA C22.1:24", "24", "CSA C22.1:24"],
    ["Ontario Electrical Safety Code (CSA C22.1 24)", "24", "Ontario Electrical Safety Code (CSA C22.1 24)"],
    ["BS 7671", "2018+A4:2026", "BS 7671 2018+A4:2026"],
    ["IEC 60364", "2023", "IEC 60364 2023"],
    ["AS/NZS 3000", "2023", "AS/NZS 3000 2023"],
  ])("%s %s is refused by its own name", (codeName, edition, words) => {
    const r = run(adopted(codeName, edition));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toContain(`This project's electrical code is ${words}. MutinyBIM has no tables for it`);
    expect(r.reason).not.toMatch(/\(NEC |NEC (2018|2024)/);
  });

  it("does not fall through to the place's NEC adoption", () => {
    const r = run({ ...adopted("CSA C22.1", "24"), state: "VA" });
    expect(!r.ok && r.reason).toContain("This project's electrical code is CSA C22.1 24.");
  });

  it("is told by the recorded instrument when the name doesn't say", () => {
    const r = run({ projectAdoption: { codeName: "National wiring rules 2020", edition: "2020", status: "confirmed", instrument: "I.S. 10101" } });
    expect(!r.ok && r.reason).toContain("This project's electrical code is National wiring rules 2020 (I.S. 10101). MutinyBIM has no tables for it");
  });

  it("still runs under an edition somebody asks for", () => {
    const asked = run({ ...adopted("I.S. 10101", "2020"), necEdition: "2023" });
    const plain = run({ necEdition: "2023" });
    if (!asked.ok || !plain.ok) throw new Error("an explicit edition must run");
    expect(asked.run).toEqual(plain.run);
  });
});

describe("everything else stays as it was", () => {
  it.each([
    ["NEC", "2020", "2020"],
    ["NEC", "2023", "2023"],
    ["2020", "2020", "2020"],
    ["ELECTRICAL", "2023", "2023"],
    ["NFPA 70", "2023", "2023"],
    ["NFPA 70 (NEC) 2023", "2023", "2023"],
    ["National Electrical Code", "2020", "2020"],
    ["Virginia Electrical Code", "2020 NEC", "2020"],
    ["Maryland Electrical Code", "2020", "2020"],
    ["DC Electrical Code", "2020", "2020"],
    // No adoption on file, and no known standard in the name: as today until #1512 settles it.
    ["Massachusetts Electrical Code", "2023", "2023"],
    ["California Electrical Code (CEC)", "2023", "2023"],
    ["Chicago Electrical Code", "2023", "2023"],
    ["Oregon Electrical Specialty Code (OESC)", "2023", "2023"],
  ] as const)("%s %s runs under NEC %s with the same run key", (codeName, edition, year) => {
    const r = run(adopted(codeName, edition));
    const asked = run({ necEdition: year });
    if (!r.ok || !asked.ok) throw new Error(r.ok ? "asked" : r.reason);
    expect(r.run.code).toEqual(asked.run.code);
    expect(r.run.values).toEqual(asked.run.values);
    expect(r.run.runKey).toBe(asked.run.runKey);
    expect(r.run.steps[0]?.detail).toBe(`The project's Code Study lists ${codeName} ${edition}`);
  });

  it("CEC is California's short name too, so a US project's keeps its result", () => {
    expect(run({ ...adopted("CEC", "2023"), state: "CA" }).ok).toBe(true);
    expect(run({ ...adopted("CEC", "2023"), jurisdiction: "US/US-CA" }).ok).toBe(true);
    expect(run({ ...adopted("CEC", "2023"), jurisdiction: "CA/CA-ON" }).ok).toBe(false);
  });

  it.each([
    ["no place on record", {}],
    ["the NEC as its instrument", { instrument: "NEC" }],
  ])("CEC 2023 with %s can be California's, so it keeps its result", (_, extra) => {
    const r = run({ projectAdoption: { codeName: "CEC 2023", edition: "2023", status: "confirmed", ...extra } });
    const asked = run({ necEdition: "2023" });
    if (!r.ok || !asked.ok) throw new Error(r.ok ? "asked" : r.reason);
    expect(r.run.values).toEqual(asked.run.values);
    expect(r.run.runKey).toBe(asked.run.runKey);
  });

  it("an NEC edition the pack doesn't hold keeps its own words", () => {
    const r = run(adopted("NEC", "2017"));
    expect(!r.ok && r.reason).toMatch(/^This project's electrical code is NEC 2017 \(NEC 2017\); the NEC pack covers 2020 and 2023/);
  });

  it("Virginia by place is unchanged", () => {
    const r = run({ state: "VA" });
    const asked = run({ necEdition: "2020" });
    if (!r.ok || !asked.ok) throw new Error("must run");
    expect(r.run.runKey).toBe(asked.run.runKey);
  });

  it("plumbing is not touched here: UPC 2021 still resolves as it did", () => {
    const r = registry.run({ calc: "plumbing.size_drain", inputs: { role: "stack", dfu: 10 }, projectAdoptions: { plumbing: { codeName: "UPC", edition: "2021", status: "confirmed" } } });
    expect(r.ok).toBe(true);
  });
});
