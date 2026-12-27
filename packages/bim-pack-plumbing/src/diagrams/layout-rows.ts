import { riserLevels } from "@permitzip/bim-kernel";
import type { DiagramGraphLayoutInput, DiagramGraphLayoutResult, DiagramLayoutRow, RiserLevel } from "@permitzip/bim-kernel";
import type { PackRefusal } from "@permitzip/bim-kernel/packs";
import { filterRiserLevels } from "./crossing-breaks";
import { layoutPipingIsometric, type IsometricOptions } from "./isometric-layout";
import { layoutPipingRiser, type PipingLayout } from "./piping-layout";

/**
 * Plumbing's diagram layout rows (`kernel.diagram_layout`, contract 1.12.0):
 * the plumbing riser and the plumbing isometric, drawn from the graph
 * `plumbingDiagramGraph` builds. Both draw one line across systems (hot water
 * leaving the heater on the cold line), so only the engineer's own section
 * boxes are drawn. The views store only their kind and hints; there is no
 * stored spec for `layout` to read.
 */

const NO_STORED_SPEC = (label: string): PackRefusal => ({ refused: `A ${label.toLowerCase()} is drawn from the model's piping, not from a stored spec` });

function asGraphLayout(layout: PipingLayout): DiagramGraphLayoutResult {
  const { pipes, ...rest } = layout;
  return { ...rest, pieces: pipes };
}

function labelsOf(input: DiagramGraphLayoutInput) {
  return input.hints.pipeLabels ? { labels: input.hints.pipeLabels } : {};
}

function riserOptionsOf(input: DiagramGraphLayoutInput) {
  return {
    ...labelsOf(input),
    showFixtureLoads: input.hints.showLoads ?? input.hints.detail !== "schematic",
    ...(input.hints.pins ? { pins: input.hints.pins } : {}),
    ...(input.hints.showCapacity ? { showCapacity: true } : {}),
    ...(input.hints.highlightCriticalPath ? { highlightCriticalPath: true } : {}),
    ...(input.hints.maxWidthMm !== undefined ? { maxWidthMm: input.hints.maxWidthMm } : {}),
    ...(input.hints.compact ? { compact: true } : {}),
    ...(input.units ? { units: input.units } : {}),
    elements: input.elements,
  };
}

function isometricOptionsOf(input: DiagramGraphLayoutInput): IsometricOptions {
  const { azimuth, showFloorDatums } = input.hints;
  return {
    ...labelsOf(input),
    ...(azimuth ? { azimuth } : {}),
    ...(input.units ? { units: input.units } : {}),
    ...(showFloorDatums ? { levels: filteredRiserLevelsOf(input), showFloorDatums: true } : {}),
    ...(input.hints.maxWidthMm !== undefined ? { maxWidthMm: input.hints.maxWidthMm } : {}),
  };
}

function filteredRiserLevelsOf(input: DiagramGraphLayoutInput): RiserLevel[] {
  const all = riserLevels(input.elements);
  if (input.hints.showCeilingLevels === true) return all;
  const nonStoryIds = new Set<string>();
  for (const el of Object.values(input.elements)) {
    if (el.kind === "level" && el.buildingStory === false && !/\broof\b/i.test(el.name)) {
      nonStoryIds.add(el.id);
    }
  }
  return filterRiserLevels(all, input.roots, nonStoryIds);
}

const RISER_LABEL = "Plumbing riser diagram";
const ISOMETRIC_LABEL = "Plumbing isometric";

export const PLUMBING_DIAGRAM_LAYOUT_ROWS: readonly DiagramLayoutRow[] = [
  {
    kind: "plumbing_riser",
    label: RISER_LABEL,
    serviceSections: false,
    check: () => null,
    layout: () => NO_STORED_SPEC(RISER_LABEL),
    layoutGraph: (input) => asGraphLayout(layoutPipingRiser(input.roots, filteredRiserLevelsOf(input), riserOptionsOf(input))),
  },
  {
    kind: "plumbing_isometric",
    label: ISOMETRIC_LABEL,
    serviceSections: false,
    check: () => null,
    layout: () => NO_STORED_SPEC(ISOMETRIC_LABEL),
    layoutGraph: (input) => asGraphLayout(layoutPipingIsometric(input.roots, input.graph.pipes ?? [], isometricOptionsOf(input))),
  },
];
