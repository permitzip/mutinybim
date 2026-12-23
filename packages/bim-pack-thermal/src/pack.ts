// SPDX-License-Identifier: Apache-2.0

import { CHART_KIND_POINT } from "@permitzip/bim-kernel";
import { EXPORT_TARGET_POINT } from "@permitzip/bim-kernel/formats";
import { PACK_CONTRACT_VERSION, contribute, definePack, type Pack, type PackManifest } from "@permitzip/bim-pack/runtime";
import { THERMAL_EPJSON_EXPORT_TARGET } from "./epjson/compiler";
import { UNIT_VENTILATION_CHART } from "./ventilation-record";

/**
 * Optional `@permitzip/bim-pack-thermal` add-on pack (permitzip/mutinybim#306).
 *
 * Contributes the deterministic `thermal.epjson` writer to `EXPORT_TARGET_POINT`
 * and the chart of a unit's simulated CO2 and outdoor airflow to `CHART_KIND_POINT`,
 * with zero cross-pack coupling (depends only on `@permitzip/bim-kernel`,
 * `@permitzip/bim-pack`, and `@permitzip/bim-units`).
 */

export const THERMAL_PACK_ID = "thermal";

export const THERMAL_MANIFEST: PackManifest = {
  id: THERMAL_PACK_ID,
  name: "Thermal & Energy",
  version: "0.2.0",
  kernel: `^${PACK_CONTRACT_VERSION}`,
  description:
    'Deterministic epJSON 26.1 export for "EnergyPlus version 26.x" software, structural epJSON validation, pluggable WASM/HTTP EnergyPlus solvers, a built-in quick estimate of design-day loads, and calculated HVAC load_point writeback.',
};

export const THERMAL_PACK: Pack = definePack(THERMAL_MANIFEST, [
  contribute(EXPORT_TARGET_POINT, [THERMAL_EPJSON_EXPORT_TARGET]),
  contribute(CHART_KIND_POINT, [UNIT_VENTILATION_CHART]),
]);
