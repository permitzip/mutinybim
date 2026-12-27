// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  asRevision, DEFAULT_SETTINGS, drainSystemKinds, executeCommand, pipeFamilyOf, primaryQuantityKeyOf,
  readModelSnapshot, serviceById, serviceWriteRefusal, systemLineCode, systemRules, validateModel, withUpgradePolicy, type ModelState,
} from "@permitzip/bim-kernel";
import { pipeSizingService, pipeSystemReport } from "@permitzip/bim-pack-plumbing";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { parts, runScript, sliceModel } from "../src";
import script from "../examples/steam-service-kinds";

installFirstPartyAddOns();

const services = [
  { id: "mechanical.steam_supply", label: "Steam supply", lineCode: "STM", port: "steam", end: "end" },
  { id: "mechanical.steam_condensate_return", label: "Steam condensate return", lineCode: "SCR", port: "return", end: "start" },
];

it.each(services)("offers $label as a gated pipe service without a sizing method", ({ id, label, lineCode }) => {
  expect(parts.systemKinds("pipe")).toContainEqual({ id, label, lineCode, domain: "pipe", discipline: "mechanical" });
  expect(parts.systemKinds("duct").some(row => row.id === id)).toBe(false);
  expect(withUpgradePolicy(() => false, () => serviceWriteRefusal(id, "system", "Port"))).toMatch(/older version/);
  expect(serviceById(id)).toMatchObject({ asSystem: true, asLoad: false, quantities: [] });
  expect(serviceById(id)?.adapter).toBeUndefined();
  expect(serviceById(id)?.solver).toBeUndefined();
  expect(systemRules(id)).toMatchObject({ domain: "pipe", flowUnit: "" });
  expect(pipeFamilyOf(id)).toBeNull();
  expect(primaryQuantityKeyOf(id)).toBeNull();
  expect(pipeSizingService(id)).toEqual({ reason: expect.stringMatching(/no sizing method/i) });
  expect(drainSystemKinds().has(id)).toBe(false);
  expect(drainSystemKinds().has("condensate")).toBe(true);
});

it("keeps steam and condensate return on separate ports and systems after a reload", async () => {
  let model: ModelState = { modelId: "test", revision: asRevision(0), settings: DEFAULT_SETTINGS, connections: [], elements: {} };
  const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:steam" });
  if (output.kind !== "edits") throw new Error(JSON.stringify(output));
  for (const batch of output.batches) {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, batch));
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  }
  const reopened = readModelSnapshot(JSON.stringify(model), "steam test");
  expect(validateModel(reopened)).toEqual([]);
  const type = reopened.elements["example.steam-unit"];
  if (type?.kind !== "part_type") throw new Error("Missing equipment");
  for (const { id, lineCode, port, end } of services) {
    const systemId = "system-" + port;
    expect(systemLineCode(reopened.elements, systemId)).toBe(lineCode);
    expect(type.definition.connectors.find(c => c.id === port)?.systemKind).toBe(id);
    expect(reopened.elements[systemId]).toMatchObject({ kind: "mep_system", domain: "pipe", systemKind: id });
    expect(reopened.elements["sample-" + port + "-s1"]).toMatchObject({ systemId, links: { [end]: { port } } });
    expect(pipeSystemReport(reopened, systemId)?.kind).toBe("not_calculated");
  }
});
