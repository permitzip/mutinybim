// SPDX-License-Identifier: Apache-2.0

import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { asElementId, canonicalJson, DEFAULT_SETTINGS, type ModelState, type Opening, type Space, type Wall } from "@permitzip/bim-kernel";
import { compileModelToEpJson, validateEpJsonDocument } from "../src";

beforeAll(() => {
  installFirstPartyAddOns();
});

describe("@permitzip/bim-pack-thermal epJSON 26.1 compiler (#306)", () => {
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

describe("interzone area matching", () => {
  it.each<{ west: number; east: number; matches: boolean; door?: boolean }>([
    { west: 3000, east: 3000, matches: true },
    { west: 3000, east: 3060, matches: true },
    { west: 3000, east: 3800, matches: false },
    { west: 2200, east: 2244, matches: true },
    { west: 2244, east: 2200, matches: true },
    { west: 2200, east: 2245, matches: false },
    // Deducting a 2.1 m² door leaves 4.2 and 4.284 m², exactly 2% apart.
    { west: 2100, east: 2128, matches: true, door: true },
    { west: 2128, east: 2100, matches: true, door: true },
    { west: 2100, east: 2129, matches: false, door: true },
    { west: 2128.1, east: 2100, matches: false, door: true },
  ])("checks a $west mm face against a $east mm face", ({ west, east, matches, door }) => {
    const levelId = asElementId("level");
    const core = { version: 1, authoredRev: {} };
    const room = (name: string, x: number, y: number): Space => ({
      ...core, id: asElementId(name), levelId, kind: "space", name, number: name,
      origin: { kind: "drawn" }, ceilingHeightMm: 3000,
      bounds: { kind: "outline", outline: [
        { x, y: 0 }, { x: x + 4000, y: 0 }, { x: x + 4000, y }, { x, y },
      ] },
    });
    const start = { x: 4000, y: 0 };
    const end = { x: 4000, y: Math.max(west, east) };
    const wall: Wall = {
      ...core, id: asElementId("wall"), kind: "wall", wallType: "Interior", height: 3000, thickness: 150, start, end,
      partition: { level: "First", zone: "Z1", discipline: "architecture" },
      placement: { kind: "line", levelId, start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" },
    };
    const opening: Opening = {
      ...core, id: asElementId("opening"), kind: "opening", openingType: "door", mark: "D1", hostId: wall.id,
      offset: 1000, width: 1000, height: 2100, position: { x: 4000, y: 1000 },
    };
    const compiled = compileModelToEpJson({
      modelId: "pair-test", revision: 0 as ModelState["revision"], settings: DEFAULT_SETTINGS, connections: [],
      elements: {
        level: { ...core, id: levelId, kind: "level", name: "First", elevationMm: 0, buildingStory: true },
        west: room("west", 0, west), east: room("east", 4000, east),
        ...(door ? { wall, opening } : {}),
      },
    });
    const faces = compiled.epJson["BuildingSurface:Detailed"] as Record<string, Record<string, unknown>>;
    const openings = compiled.epJson["FenestrationSurface:Detailed"] as Record<string, Record<string, unknown>> | undefined;
    if (door && matches) {
      expect(Object.keys(openings ?? {})).toHaveLength(2);
      for (const [name, entry] of Object.entries(openings ?? {})) {
        expect(openings?.[String(entry.outside_boundary_condition_object)]?.outside_boundary_condition_object).toBe(name);
      }
    }
    const paired = Object.entries(faces).filter(([, f]) => f.outside_boundary_condition === "Surface");
    if (!matches) {
      expect(paired).toHaveLength(0);
      expect(compiled.warnings.filter(w => /interzone areas/i.test(w))).toHaveLength(1);
      expect(compiled.warnings[0]).toMatch(/interzone areas.*incomplete.*adiabatic.*overlap.*doors and windows.*split.*before sizing/i);
      expect(Object.keys(openings ?? {})).toHaveLength(0);
      expect(Object.values(faces).filter(f => f.outside_boundary_condition === "Adiabatic")).toHaveLength(2);
    } else {
      expect(compiled.warnings.join(" ")).not.toMatch(/interzone areas/i);
      expect(paired).toHaveLength(2);
      for (const [name, face] of paired) {
        expect(faces[String(face.outside_boundary_condition_object)]?.outside_boundary_condition_object).toBe(name);
      }
    }
  });
});
