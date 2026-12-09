// SPDX-License-Identifier: Apache-2.0

import {
  asElementId,
  asRevision,
  DEFAULT_SETTINGS,
  elementsOfKind,
  SITE_ID,
  spacesOfZone,
  type AirTableScope,
  type BimElement,
  type BlockTableDef,
  type ElementId,
  type ModelState,
  type RenderedBlock,
} from "@permitzip/bim-kernel";
import {
  extractThermalEnvelopeAndAssumptions,
  type CardinalOrientation,
  type LoadAssumptionSource,
  type ThermalEnvelopeAndAssumptionsReport,
} from "@permitzip/bim-pack-thermal";

/**
 * Live ASHRAE 90.1 / 183 / 62.1 Building Envelope & HVAC Load Assumptions
 * sheet block tables, wired directly to `@permitzip/bim-pack-thermal`'s
 * EnergyPlus 26.1.0 `epJSON` compiler so mechanical schedules and simulation
 * inputs never drift apart.
 */

export const BUILDING_ENVELOPE_TABLE_KIND = "mech.building_envelope_table";
export const BUILDING_ENVELOPE_TABLE_TITLE = "BUILDING ENVELOPE & FENESTRATION SCHEDULE (ASHRAE 90.1 / 183)";

export const LOAD_ASSUMPTIONS_TABLE_KIND = "mech.load_assumptions_table";
export const LOAD_ASSUMPTIONS_TABLE_TITLE = "HVAC LOAD BASIS & ENERGYPLUS 26.1 ASSUMPTIONS SCHEDULE";

const fmtInt = (v: number): string => Math.round(v).toLocaleString("en-US");
const fmtFixed = (v: number, digits: number): string =>
  v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

function asFullModel(model: Pick<ModelState, "elements">): ModelState {
  if ("modelId" in model && "revision" in model && "connections" in model && "settings" in model) {
    return model as ModelState;
  }
  return {
    modelId: "",
    revision: asRevision(0),
    connections: [],
    settings: DEFAULT_SETTINGS,
    elements: model.elements,
  };
}

function resolveScope(
  elements: Readonly<Record<string, BimElement>>,
  scope: AirTableScope,
): { readonly label: string; readonly spaceIds?: ReadonlySet<string>; readonly extraDeps: readonly ElementId[]; readonly unresolved: readonly string[] } {
  if (scope.kind === "model") {
    return { label: "Whole Building", extraDeps: [], unresolved: [] };
  }
  if (scope.kind === "level") {
    const lvl = elements[scope.levelId];
    if (!lvl || lvl.kind !== "level") {
      return { label: `Level ${scope.levelId}`, spaceIds: new Set(), extraDeps: [scope.levelId], unresolved: [scope.levelId] };
    }
    const ids = new Set<string>();
    for (const sp of elementsOfKind(elements, "space")) {
      if (sp.levelId === scope.levelId) ids.add(sp.id);
    }
    return { label: `Level ${lvl.name}`, spaceIds: ids, extraDeps: [scope.levelId], unresolved: [] };
  }
  const zone = elements[scope.zoneId];
  if (!zone || zone.kind !== "zone") {
    return { label: `Zone ${scope.zoneId}`, spaceIds: new Set(), extraDeps: [scope.zoneId], unresolved: [scope.zoneId] };
  }
  const ids = new Set<string>(spacesOfZone(elements, zone.id).map((sp) => sp.id));
  return { label: `Zone ${zone.name}`, spaceIds: ids, extraDeps: [scope.zoneId], unresolved: [] };
}

function shortOrientation(o: CardinalOrientation): string {
  switch (o) {
    case "North":
      return "N";
    case "East":
      return "E";
    case "South":
      return "S";
    case "West":
      return "W";
    case "Roof / Horiz":
      return "ROOF";
    case "Ground / Slab":
      return "GND";
  }
}

function shortSourceTag(s: LoadAssumptionSource): string {
  switch (s) {
    case "authored":
      return "Mdl";
    case "space_use":
      return "Use";
    case "load_point":
      return "LP";
    case "ashrae_default":
      return "Def";
  }
}

function collectDeps(report: ThermalEnvelopeAndAssumptionsReport, extraDeps: readonly ElementId[]): ElementId[] {
  const deps = new Set<ElementId>([asElementId(SITE_ID), ...extraDeps, ...report.compiled.watchedElementIds]);
  return [...deps].sort();
}

/**
 * Render the ASHRAE 90.1 / 183 Building Envelope & Fenestration Schedule.
 * Every row reports the exact EnergyPlus 26.1 `Construction` name, exposed
 * areas, U-factor, effective R-value, SHGC, source, and Climate Zone 90.1 check.
 */
export function renderBuildingEnvelopeTable(
  model: Pick<ModelState, "elements">,
  scope: AirTableScope,
): RenderedBlock {
  const full = asFullModel(model);
  const resolved = resolveScope(full.elements, scope);
  if (resolved.unresolved.length > 0) {
    return {
      text: `${BUILDING_ENVELOPE_TABLE_TITLE}\nScope unavailable (${resolved.label}).`,
      unresolved: [...resolved.unresolved],
      dependsOn: [...resolved.extraDeps],
    };
  }

  const report = extractThermalEnvelopeAndAssumptions(full, {
    ...(resolved.spaceIds ? { spaceIds: resolved.spaceIds } : {}),
  });
  const { assemblies, byOrientation, totals, simulationBasis } = report;

  const lines: string[] = [
    `${BUILDING_ENVELOPE_TABLE_TITLE} — ${resolved.label} (Climate Zone ${simulationBasis.climateZone})`,
    "CATEGORY | ASSEMBLY / TYPE | E+ CONSTRUCTION | ORIENT | QTY | GROSS (FT2) | NET (FT2) | U-FACTOR | R-EFF | SHGC | SOURCE | 90.1 CHECK",
  ];

  if (assemblies.length === 0) {
    lines.push("No exterior building envelope surfaces found in scope.");
    return {
      text: lines.join("\n"),
      unresolved: ["building_envelope"],
      dependsOn: collectDeps(report, resolved.extraDeps),
    };
  }

  for (const row of assemblies) {
    const orientCell = row.orientations.map(shortOrientation).join("/");
    const shgcCell = row.shgc !== undefined ? fmtFixed(row.shgc, 2) : "—";
    const rCell = row.category === "Window / Glazing" || row.category === "Skylight" ? "—" : `R-${fmtFixed(row.rValueIp, 1)}`;
    const checkCell =
      row.compliance === "PASS"
        ? `PASS (${row.ashrae901Limit})`
        : row.compliance === "EXCEEDS"
          ? `EXCEEDS (${row.ashrae901Limit})`
          : row.compliance === "DEFAULT"
            ? `DEFAULT (${row.ashrae901Limit})`
            : "—";

    lines.push(
      [
        row.category,
        row.assemblyName,
        row.epConstructionName,
        orientCell,
        String(row.count),
        fmtInt(row.grossAreaFt2),
        fmtInt(row.netAreaFt2),
        fmtFixed(row.uValueIp, 3),
        rCell,
        shgcCell,
        row.thermalSource,
        checkCell,
      ].join(" | "),
    );
  }

  const wwrStatus = totals.wwrCompliant
    ? `PASS (<=${simulationBasis.ashrae901Limits.maxWwrPct}%)`
    : `EXCEEDS (>${simulationBasis.ashrae901Limits.maxWwrPct}%)`;

  lines.push(
    [
      "ENVELOPE TOTALS",
      `WWR ${fmtFixed(totals.overallWwrPct, 1)}% (${wwrStatus})`,
      `UA ${fmtInt(totals.totalUaBtuhPerF)} Btu/h-F`,
      "ALL",
      String(assemblies.reduce((s, a) => s + a.count, 0)),
      fmtInt(totals.grossExteriorWallFt2 + totals.roofFt2 + totals.groundSlabFt2),
      fmtInt(totals.netOpaqueWallFt2 + totals.glazingFt2 + totals.exteriorDoorFt2 + totals.roofFt2 + totals.groundSlabFt2),
      totals.avgWallUIp > 0 ? `W:${fmtFixed(totals.avgWallUIp, 3)}` : "—",
      totals.avgRoofRIp > 0 ? `R-${fmtFixed(totals.avgRoofRIp, 0)}` : "—",
      totals.avgGlazingShgc > 0 ? fmtFixed(totals.avgGlazingShgc, 2) : "—",
      `${totals.passCount} Pass / ${totals.exceedsCount} Exc`,
      totals.exceedsCount === 0 && totals.wwrCompliant ? "90.1 PASS" : "REVIEW",
    ].join(" | "),
  );

  // Cardinal exposure summary line for quick PE review
  const cardinalParts = byOrientation
    .filter((o) => o.orientation === "North" || o.orientation === "East" || o.orientation === "South" || o.orientation === "West")
    .filter((o) => o.grossAreaFt2 > 0.5)
    .map((o) => `${shortOrientation(o.orientation)}: ${fmtInt(o.grossAreaFt2)} sf (${fmtInt(o.glazingAreaFt2)} glz, ${fmtFixed(o.wwrPct, 0)}% WWR)`);

  lines.push(
    `Result: Gross Ext Wall ${fmtInt(totals.grossExteriorWallFt2)} ft2 · Glazing ${fmtInt(totals.glazingFt2)} ft2 · Ext Doors ${fmtInt(totals.exteriorDoorFt2)} ft2 · Roof ${fmtInt(totals.roofFt2)} ft2 · Slab ${fmtInt(totals.groundSlabFt2)} ft2 · Overall WWR ${fmtFixed(totals.overallWwrPct, 1)}%`,
  );
  if (cardinalParts.length > 0) {
    lines.push(`Exposure: ${cardinalParts.join(" · ")}`);
  }
  lines.push(
    `EnergyPlus ${simulationBasis.epJsonVersion} Binding: Digest ${simulationBasis.epJsonShortDigest} · ${simulationBasis.counts.zones} Zones · ${simulationBasis.counts.surfaces} Surfaces · ${simulationBasis.counts.fenestrations} Fenestrations · ${simulationBasis.counts.constructions} Constructions · Solar: ${simulationBasis.solarDistribution}`,
  );
  lines.push(
    `Reference: U-factors in Btu/(h-ft2-F), R-eff in h-ft2-F/Btu (includes air films). Prescriptive limits per ASHRAE 90.1-2019 Sec. 5.5 Climate Zone ${simulationBasis.climateZone}.`,
  );

  return {
    text: lines.join("\n"),
    unresolved: [],
    dependsOn: collectDeps(report, resolved.extraDeps),
  };
}

/**
 * Render the ASHRAE 183 / 62.1 HVAC Load Basis & EnergyPlus 26.1 Assumptions Schedule.
 * Reports exact per-space occupancy, LPD, EPD, infiltration ACH, outdoor air,
 * thermostat setpoints, site design days, sizing factors, and solver provenance.
 */
export function renderLoadAssumptionsTable(
  model: Pick<ModelState, "elements">,
  scope: AirTableScope,
): RenderedBlock {
  const full = asFullModel(model);
  const resolved = resolveScope(full.elements, scope);
  if (resolved.unresolved.length > 0) {
    return {
      text: `${LOAD_ASSUMPTIONS_TABLE_TITLE}\nScope unavailable (${resolved.label}).`,
      unresolved: [...resolved.unresolved],
      dependsOn: [...resolved.extraDeps],
    };
  }

  const report = extractThermalEnvelopeAndAssumptions(full, {
    ...(resolved.spaceIds ? { spaceIds: resolved.spaceIds } : {}),
  });
  const { spaceAssumptions, simulationBasis } = report;

  const lines: string[] = [
    `${LOAD_ASSUMPTIONS_TABLE_TITLE} — ${resolved.label}`,
    "SPACE | ZONE | AREA (FT2) | CLG HT | OCC (SF/P) | LPD (W/SF) | EPD (W/SF) | INFIL (ACH / CFM) | OA (CFM) | CLG / HTG SP | E+ GEOM",
  ];

  if (spaceAssumptions.length === 0) {
    lines.push("No conditioned spaces found in scope.");
    return {
      text: lines.join("\n"),
      unresolved: ["load_assumptions"],
      dependsOn: collectDeps(report, resolved.extraDeps),
    };
  }

  let totalAreaFt2 = 0;
  let totalOcc = 0;
  let totalLightW = 0;
  let totalEquipW = 0;
  let totalInfilCfm = 0;
  let totalOaCfm = 0;
  let weightedHt = 0;

  for (const sp of spaceAssumptions) {
    totalAreaFt2 += sp.areaFt2;
    totalOcc += sp.occupants;
    totalLightW += sp.lightingW;
    totalEquipW += sp.equipmentW;
    totalInfilCfm += sp.infiltrationCfm;
    totalOaCfm += sp.totalOaCfm;
    weightedHt += sp.ceilingHeightFt * sp.areaFt2;

    const occCell = sp.occupants > 0 ? `${fmtFixed(sp.occupants, 0)} (${fmtInt(sp.ft2PerPerson)})` : "0";
    const lpdCell = `${fmtFixed(sp.lpdWPerFt2, 2)} [${shortSourceTag(sp.lightingSource)}]`;
    const epdCell = `${fmtFixed(sp.epdWPerFt2, 2)} [${shortSourceTag(sp.equipmentSource)}]`;
    const infilCell = `${fmtFixed(sp.infiltrationAch, 2)} / ${fmtInt(sp.infiltrationCfm)}`;
    const oaCell = `${fmtInt(sp.totalOaCfm)} (${fmtFixed(sp.oaRpCfmPerPerson, 0)}/${fmtFixed(sp.oaRaCfmPerFt2, 2)})`;
    const spCell = `${fmtFixed(sp.coolingSetpointF, 0)}F / ${fmtFixed(sp.heatingSetpointF, 0)}F`;
    const geomCell = sp.isConvex ? "Convex" : "Non-Conv";

    lines.push(
      [
        `${sp.spaceNumber} ${sp.spaceName}`,
        sp.zoneName,
        fmtInt(sp.areaFt2),
        `${fmtFixed(sp.ceilingHeightFt, 1)}'`,
        occCell,
        lpdCell,
        epdCell,
        infilCell,
        oaCell,
        spCell,
        geomCell,
      ].join(" | "),
    );
  }

  const avgHt = totalAreaFt2 > 1e-4 ? weightedHt / totalAreaFt2 : 0;
  const avgLpd = totalAreaFt2 > 1e-4 ? totalLightW / totalAreaFt2 : 0;
  const avgEpd = totalAreaFt2 > 1e-4 ? totalEquipW / totalAreaFt2 : 0;

  lines.push(
    [
      "TOTAL / WEIGHTED AVG",
      `${spaceAssumptions.length} Spaces`,
      fmtInt(totalAreaFt2),
      `${fmtFixed(avgHt, 1)}'`,
      `${fmtFixed(totalOcc, 0)} (${totalOcc > 0 ? fmtInt(totalAreaFt2 / totalOcc) : "—"})`,
      `${fmtFixed(avgLpd, 2)} (${fmtFixed(totalLightW / 1000, 1)} kW)`,
      `${fmtFixed(avgEpd, 2)} (${fmtFixed(totalEquipW / 1000, 1)} kW)`,
      `${fmtInt(totalInfilCfm)} CFM`,
      `${fmtInt(totalOaCfm)} CFM`,
      `${fmtFixed(simulationBasis.coolingSetpointF, 0)}F / ${fmtFixed(simulationBasis.heatingSetpointF, 0)}F`,
      simulationBasis.nonConvexSpaceNames.length === 0 ? "All Convex" : `${simulationBasis.nonConvexSpaceNames.length} NC`,
    ].join(" | "),
  );

  const ddParts = simulationBasis.designDays.map((dd) => {
    const moisture =
      dd.wetBulbF !== undefined
        ? `${fmtFixed(dd.wetBulbF, 1)}F WB`
        : dd.enthalpyBtuPerLb !== undefined
          ? `${fmtFixed(dd.enthalpyBtuPerLb, 1)} Btu/lb`
          : "Dry";
    return `${dd.label}: ${fmtFixed(dd.dryBulbF, 1)}F DB / ${moisture}`;
  });

  lines.push(
    `Design Conditions: ${simulationBasis.siteLabel} (${fmtFixed(simulationBasis.latitudeDeg, 2)}N, ${fmtFixed(simulationBasis.longitudeDeg, 2)}E, Elev ${fmtInt(simulationBasis.elevationFt)} ft, Patm ${fmtFixed(simulationBasis.barometricPressurePsia, 2)} psia, CZ ${simulationBasis.climateZone})`,
  );
  if (ddParts.length > 0) {
    lines.push(`Design Days: ${ddParts.join(" · ")}`);
  }
  lines.push(
    `EnergyPlus ${simulationBasis.epJsonVersion} Basis: Sizing Factors ${fmtFixed(simulationBasis.coolingSizingFactor, 2)} Clg / ${fmtFixed(simulationBasis.heatingSizingFactor, 2)} Htg · Timesteps ${simulationBasis.timestepsPerHour}/hr · Terrain ${simulationBasis.terrain} · Solar ${simulationBasis.solarDistribution} · Digest ${simulationBasis.epJsonShortDigest}`,
  );
  lines.push(
    `Solver Status: ${simulationBasis.solverProvenance.label} (${simulationBasis.solverProvenance.loadPointCount} thermal load points). Source tags: [Mdl]=Model authored, [Use]=Space use, [LP]=Load point, [Def]=ASHRAE 90.1/62.1 default.`,
  );

  return {
    text: lines.join("\n"),
    unresolved: [],
    dependsOn: collectDeps(report, resolved.extraDeps),
  };
}

export const ENVELOPE_ASSUMPTIONS_BLOCK_TABLES: readonly BlockTableDef[] = [
  {
    kind: BUILDING_ENVELOPE_TABLE_KIND,
    title: BUILDING_ENVELOPE_TABLE_TITLE,
    editableSchedule: {
      matchNames: ["Building Envelope Thermal Schedule", "Wall Type Schedule"],
      label: "Building Envelope Thermal Schedule",
    },
    render(model, table) {
      if (table.kind !== BUILDING_ENVELOPE_TABLE_KIND) {
        return { text: "", unresolved: [], dependsOn: [] };
      }
      return renderBuildingEnvelopeTable(model, table.scope);
    },
  },
  {
    kind: LOAD_ASSUMPTIONS_TABLE_KIND,
    title: LOAD_ASSUMPTIONS_TABLE_TITLE,
    editableSchedule: {
      matchNames: ["Space Thermal Loads Schedule"],
      label: "Space Thermal Loads Schedule",
    },
    render(model, table) {
      if (table.kind !== LOAD_ASSUMPTIONS_TABLE_KIND) {
        return { text: "", unresolved: [], dependsOn: [] };
      }
      return renderLoadAssumptionsTable(model, table.scope);
    },
  },
];
