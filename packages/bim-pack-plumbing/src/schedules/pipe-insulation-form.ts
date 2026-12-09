import { catalogElementId, formSupport, type EvaluatedForm, type FormScheduleDef, type FormScheduleDefinition, type FormTemplate, type ModelState, type ScheduleSource, type SystemKind } from "@permitzip/bim-kernel";
import { inchText } from "../plumbing/stacks";
import { projectPlumbingSettings } from "../routing/pipe/plumbing-catalog";
import { PLUMBING_SETTINGS_NAME, pipeInsulationRValue, type PipeInsulationRow } from "../routing/pipe/plumbing-settings";

const { listForm } = formSupport;

const SYSTEM_KIND_LABELS: Readonly<Partial<Record<SystemKind, string>>> = {
  domestic_cold_water: "Domestic Cold Water",
  domestic_hot_water: "Domestic Hot Water",
  domestic_hot_water_return: "Domestic Hot Water Return",
  sanitary: "Sanitary Waste",
  grease_waste: "Grease Waste",
  storm_drain: "Storm Drain",
  vent: "Vent",
  natural_gas: "Natural Gas",
  chilled_water: "Chilled Water",
  heating_water: "Heating Water",
  condensate: "Condensate Drain",
  fire_protection: "Fire Protection",
};

function systemKindLabel(kind: SystemKind): string {
  return SYSTEM_KIND_LABELS[kind] ?? kind.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function sizeBandText(prevBelowIn: number | null, belowNominalIn: number): string {
  const openTop = belowNominalIn >= 48 - 1e-9;
  if (prevBelowIn === null) {
    return openTop ? "All Sizes" : `< ${inchText(belowNominalIn)}`;
  }
  if (openTop) {
    return `${inchText(prevBelowIn)} & Larger`;
  }
  return `${inchText(prevBelowIn)} to < ${inchText(belowNominalIn)}`;
}

function thicknessText(thicknessIn: number): string {
  if (thicknessIn <= 0) return "None";
  return inchText(thicknessIn);
}

function rValueText(thicknessIn: number, material: string | undefined, explicitRValue: number | undefined): string {
  const r = pipeInsulationRValue(thicknessIn, material, explicitRValue);
  if (r <= 0) return "-";
  const formatted = Number.isInteger(r) ? String(r) : r.toFixed(1);
  return `R-${formatted}`;
}

interface ExpandedInsulationRow {
  readonly system: string;
  readonly sizeRange: string;
  readonly thickness: string;
  readonly material: string;
  readonly rValue: string;
  readonly notes: string;
}

/**
 * Expand `plumbing_settings.pipeInsulation` rules into one printed row per
 * `(systemKinds group, nominal size band)` ordered by system group and ascending
 * size band, so identical-system bands read cleanly without gaps or overlaps.
 */
function expandInsulationRows(rows: readonly PipeInsulationRow[]): ExpandedInsulationRow[] {
  const byGroup = new Map<string, { readonly kinds: readonly SystemKind[]; readonly items: PipeInsulationRow[] }>();
  for (const row of rows) {
    const sortedKinds = [...row.systemKinds].sort();
    const key = sortedKinds.join("|");
    const group = byGroup.get(key);
    if (group) group.items.push(row);
    else byGroup.set(key, { kinds: sortedKinds, items: [row] });
  }

  const out: ExpandedInsulationRow[] = [];
  for (const group of byGroup.values()) {
    const ordered = [...group.items].sort((a, b) => a.belowNominalIn - b.belowNominalIn);
    const system = group.kinds.map(systemKindLabel).join(", ");
    let prevBelow: number | null = null;
    for (const row of ordered) {
      out.push({
        system,
        sizeRange: sizeBandText(prevBelow, row.belowNominalIn),
        thickness: thicknessText(row.thicknessIn),
        material: row.material ? row.material.replace(/\b\w/g, (c) => c.toUpperCase()) : row.thicknessIn > 0 ? "Fiberglass" : "-",
        rValue: rValueText(row.thicknessIn, row.material, row.rValue),
        notes: row.thicknessIn <= 0 ? "Uninsulated per project schedule" : "Continuous vapor-retardant jacket",
      });
      prevBelow = row.belowNominalIn;
    }
  }
  return out;
}

/** Evaluate the live Pipe Insulation Schedule from `plumbing_settings`. */
export function evaluatePipeInsulation(model: Pick<ModelState, "elements">, def: FormScheduleDefinition): EvaluatedForm {
  const settings = projectPlumbingSettings(model.elements);
  const settingsId = catalogElementId("plumbing_settings", PLUMBING_SETTINGS_NAME);
  const ids = model.elements[settingsId] ? [settingsId] : [];
  const rows = expandInsulationRows(settings.pipeInsulation ?? []);
  const value = (row: ExpandedInsulationRow) => (path: string) => {
    switch (path) {
      case "insulation_system":
        return row.system;
      case "insulation_size_range":
        return row.sizeRange;
      case "insulation_thickness":
        return row.thickness;
      case "insulation_material":
        return row.material;
      case "insulation_r_value":
        return row.rValue;
      case "insulation_notes":
        return row.notes;
      default:
        return "";
    }
  };
  const form = listForm(model, def, rows.map((row) => ({ ids, value: value(row) })));
  const sourceNote = settings.pipeInsulationSource ? [`Basis: ${settings.pipeInsulationSource}`] : [];
  return {
    ...form,
    notes: [...sourceNote, ...form.notes],
  };
}

export const PIPE_INSULATION_TEMPLATE: FormTemplate = {
  name: "Pipe insulation",
  title: "PIPE INSULATION SCHEDULE",
  header: { columns: 1, fields: [] },
  body: {
    layout: "rows",
    columns: [
      { heading: "SYSTEM", value: "{insulation_system}", align: "left" },
      { heading: "PIPE SIZE", value: "{insulation_size_range}", align: "center" },
      { heading: "THICKNESS", value: "{insulation_thickness}", align: "center" },
      { heading: "MATERIAL", value: "{insulation_material}", align: "left" },
      { heading: "R-VALUE", value: "{insulation_r_value}", align: "center" },
      { heading: "REMARKS", value: "{insulation_notes}", align: "left" },
    ],
  },
  notes: [],
};

const PIPES: ScheduleSource = { kind: "classes", classes: ["mep.pipe"], includeSubclasses: true };

export const PIPE_INSULATION_FORM_ROWS: readonly FormScheduleDef[] = [
  {
    kind: "pipe_insulation",
    evaluate: evaluatePipeInsulation,
    label: "Pipe insulation schedule",
    template: PIPE_INSULATION_TEMPLATE,
    source: PIPES,
    order: 75,
  },
];
