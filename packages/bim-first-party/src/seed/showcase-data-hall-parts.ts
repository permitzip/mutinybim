// SPDX-License-Identifier: Apache-2.0
import { BUILTIN_LIBRARY_VERSION, type ParamDef, type PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * Cut-sheet-accurate Tier III Data Center equipment parts authored for
 * Building B (Edge/Enterprise Data Center) on the unified MutinyBIM Campus Showcase.
 *
 * Includes IT server cabinets, 2N electrical gear (switchboards, UPS, battery racks),
 * perimeter CRAH & direct-liquid-cooling CDU units, NOC consoles, and outdoor
 * mission-critical yard equipment (2 MW standby diesel generators, 2500 kVA utility
 * transformers, and 250-ton air-cooled chillers).
 */

const IN = 25.4;
const FT = 304.8;

const txt = (name: string, label: string): ParamDef => ({ name, label, kind: "text" });
const num = (name: string, label: string, unit: ParamDef["unit"] = "none", def?: number): ParamDef => ({
  name,
  label,
  kind: "number",
  unit,
  min: 0,
  ...(def !== undefined ? { default: def } : {}),
});
const src = () => ({ kind: "builtin" as const, libraryVersion: BUILTIN_LIBRARY_VERSION });

// =============================================================================
// 1. 42U IT Server Rack Cabinet (24" W × 42" D × 84" H)
// =============================================================================
export const DC_SERVER_RACK_42U: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-server-rack-42u@1",
  definition: {
    familyName: "IT server rack cabinet",
    typeName: "42U High-Density Server Cabinet (24\"×42\"×84\", 20 kW)",
    category: "electrical_equipment",
    description: "Standard 42U perforated steel IT cabinet with dual A/B overhead PDU tap points and fiber waterfall top entry.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      num("rack_units", "Rack units (U)", "none", 42),
      num("it_load_kw", "Design IT load (kW)", "none", 20),
    ],
    typeValues: {
      manufacturer: "APC / Schneider Electric",
      model: "NetShelter SX AR3150 (42U)",
      material_id: "architecture.charcoal_metal",
      rack_units: 42,
      it_load_kw: 20,
    },
    instanceParams: [txt("row", "Row"), txt("aisle", "Aisle"), txt("busway_a", "Busway A Tap"), txt("busway_b", "Busway B Tap")],
    connectors: [],
    geometry: [
      // Leveling plinth base (4" H)
      { kind: "box", center: [0, 0, 50], size: [610, 1067, 100] },
      // Main 42U perforated cabinet body (24" × 42" × 80")
      { kind: "box", center: [0, 0, 100 + 1016], size: [600, 1060, 2032] },
      // Front perforated cold-aisle bezel trim (+Y)
      { kind: "box", center: [0, 540, 100 + 1016], size: [560, 22, 1980] },
      // Top cable-waterfall & busway tap riser hood
      { kind: "box", center: [0, -180, 2132 + 45], size: [520, 320, 90] },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [610, 1067], fill: "mask", pen: "medium" },
      { kind: "line", from: [-305, 420], to: [305, 420], pen: "thin" },
      { kind: "line", from: [-220, -450], to: [220, 350], pen: "thin" },
      { kind: "line", from: [220, -450], to: [-220, 350], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 2. 4000A 480V Main Distribution Switchboard (144" W × 48" D × 90" H)
// =============================================================================
export const DC_SWITCHBOARD_4000A: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-switchboard-4000a@1",
  definition: {
    familyName: "Main distribution switchboard",
    typeName: "4000A 480V/277V 3Ø 4W Switchboard (2N Busway Feeder)",
    category: "electrical_equipment",
    description: "Four-section 4000A drawout main switchgear lineup feeding 2N UPS modules and overhead data hall busways.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      num("voltage", "Voltage (V)", "v", 480),
      num("ampacity_a", "Bus rating (A)", "a", 4000),
    ],
    typeValues: {
      manufacturer: "Eaton",
      model: "Pow-R-Line C 4000A (4-Section)",
      material_id: "architecture.galvanized_steel",
      voltage: 480,
      ampacity_a: 4000,
    },
    instanceParams: [txt("path", "2N Path"), txt("serves", "Serves")],
    connectors: [],
    geometry: [
      // Housekeeping concrete pad curb (4" H)
      { kind: "box", center: [0, 0, 50], size: [3760, 1320, 100] },
      // 4-section steel switchboard enclosure (144" × 48" × 90")
      { kind: "box", center: [0, 0, 100 + 1143], size: [3658, 1219, 2286] },
      // Top busway transition flange throat
      { kind: "box", center: [0, 0, 2386 + 180], size: [1200, 600, 360] },
    ],
    clearances: [
      { id: "nec-110-26", name: "NEC 110.26 Working Space", purpose: "service_access", face: "front", depth: 48 * IN, cite: "NEC 110.26(A)(1)" },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [3658, 1219], fill: "mask", pen: "medium" },
      { kind: "line", from: [-914, -610], to: [-914, 610], pen: "thin" },
      { kind: "line", from: [0, -610], to: [0, 610], pen: "thin" },
      { kind: "line", from: [914, -610], to: [914, 610], pen: "thin" },
      { kind: "line", from: [-1829, 0], to: [1829, 0], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 3. 1000 kVA Modular 2N UPS System (72" W × 40" D × 78" H)
// =============================================================================
export const DC_UPS_1000KVA: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-ups-1000kva@1",
  definition: {
    familyName: "Uninterruptible power supply (UPS)",
    typeName: "1000 kVA Double-Conversion 2N UPS Module (480V/3Ø)",
    category: "electrical_equipment",
    description: "Double-conversion static UPS module with top bus duct exit and front HMI touch panel.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      num("rating_kva", "Rating (kVA)", "none", 1000),
      num("voltage", "Voltage (V)", "v", 480),
    ],
    typeValues: {
      manufacturer: "Vertiv",
      model: "Liebert EXL S1 1000 kVA",
      material_id: "architecture.equipment_enamel",
      rating_kva: 1000,
      voltage: 480,
    },
    instanceParams: [txt("path", "2N Path"), txt("serves", "Serves")],
    connectors: [],
    geometry: [
      { kind: "box", center: [0, 0, 50], size: [1930, 1120, 100] },
      { kind: "box", center: [0, 0, 100 + 990], size: [1829, 1016, 1981] },
      // Top exhaust plenum hood
      { kind: "box", center: [0, 0, 2081 + 110], size: [1520, 760, 220] },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [1829, 1016], fill: "mask", pen: "medium" },
      { kind: "line", from: [-914, -508], to: [914, 508], pen: "thin" },
      { kind: "rect", center: [0, 0], size: [600, 360], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 4. Backup Battery Cabinet Bank (48" W × 36" D × 78" H)
// =============================================================================
export const DC_BATTERY_RACK: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-battery-rack@1",
  definition: {
    familyName: "UPS battery cabinet",
    typeName: "Li-Ion / VRLA Backup Battery Cabinet (48\"×36\"×78\")",
    category: "electrical_equipment",
    description: "15-minute full-load ride-through battery cabinet paired with 2N UPS modules.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      num("runtime_min", "Full-load runtime (min)", "none", 15),
    ],
    typeValues: {
      manufacturer: "Vertiv",
      model: "EnergyCore Li-Ion Cabinet",
      material_id: "architecture.charcoal_metal",
      runtime_min: 15,
    },
    instanceParams: [txt("path", "2N Path")],
    connectors: [],
    geometry: [
      { kind: "box", center: [0, 0, 50], size: [1320, 1016, 100] },
      { kind: "box", center: [0, 0, 100 + 990], size: [1219, 914, 1981] },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [1219, 914], fill: "mask", pen: "medium" },
      { kind: "line", from: [-420, 0], to: [420, 0], pen: "thin" },
      { kind: "line", from: [-150, -240], to: [-150, 240], pen: "medium" },
      { kind: "line", from: [150, -140], to: [150, 140], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 5. Chilled-Water Perimeter CRAH Unit (96" W × 40" D × 84" H)
// =============================================================================
export const DC_CRAH_UNIT: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-crah-unit@1",
  definition: {
    familyName: "Computer room air handler (CRAH)",
    typeName: "Chilled-Water Perimeter CRAH (150 kW Sensible, EC Fans)",
    category: "mechanical_equipment",
    description: "Perimeter chilled-water computer room air handler with EC plug fans and chilled-water coil headers.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      num("sensible_kw", "Sensible cooling (kW)", "none", 150),
      num("supply_cfm", "Airflow (CFM)", "cfm", 24000),
    ],
    typeValues: {
      manufacturer: "Vertiv",
      model: "Liebert CW 150 kW",
      material_id: "architecture.galvanized_steel",
      sensible_kw: 150,
      supply_cfm: 24000,
    },
    instanceParams: [txt("serves", "Serves"), txt("chw_loop", "Chilled-Water Loop")],
    connectors: [],
    geometry: [
      { kind: "box", center: [0, 0, 50], size: [2540, 1120, 100] },
      { kind: "box", center: [0, 0, 100 + 1067], size: [2438, 1016, 2134] },
      // Top return air hood plenum
      { kind: "box", center: [0, 0, 2234 + 225], size: [2360, 940, 450] },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [2438, 1016], fill: "mask", pen: "medium" },
      { kind: "circle", center: [-600, 0], radius: 340, pen: "thin" },
      { kind: "circle", center: [600, 0], radius: 340, pen: "thin" },
      { kind: "line", from: [-1219, -508], to: [1219, 508], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 6. Direct-Liquid-Cooling Coolant Distribution Unit — CDU (48" W × 48" D × 84" H)
// =============================================================================
export const DC_CDU_LIQUID: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-cdu-liquid@1",
  definition: {
    familyName: "Coolant distribution unit (CDU)",
    typeName: "Liquid-to-Liquid CDU (600 kW Direct-to-Chip Manifold)",
    category: "mechanical_equipment",
    description: "600 kW stainless-steel brazed-plate heat exchanger CDU with redundant N+1 pumps feeding row liquid cooling headers.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      num("capacity_kw", "Thermal capacity (kW)", "none", 600),
      num("flow_gpm", "Secondary flow (GPM)", "gpm", 180),
    ],
    typeValues: {
      manufacturer: "Vertiv",
      model: "CoolChip CDU 600",
      material_id: "architecture.equipment_enamel",
      capacity_kw: 600,
      flow_gpm: 180,
    },
    instanceParams: [txt("serves", "Serves")],
    connectors: [],
    geometry: [
      { kind: "box", center: [0, 0, 50], size: [1320, 1320, 100] },
      { kind: "box", center: [0, 0, 100 + 1067], size: [1219, 1219, 2134] },
      // Top supply & return stainless manifold risers
      { kind: "cylinder", center: [-260, -180, 2234 + 190], radius: 65, height: 380, axis: "z" },
      { kind: "cylinder", center: [260, -180, 2234 + 190], radius: 65, height: 380, axis: "z" },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [1219, 1219], fill: "mask", pen: "medium" },
      { kind: "circle", center: [-260, 0], radius: 180, pen: "thin" },
      { kind: "circle", center: [260, 0], radius: 180, pen: "thin" },
      { kind: "line", from: [-610, 420], to: [610, 420], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 7. Outdoor 2.0 MW Standby Diesel Generator Enclosure (24' L × 9' W × 11' H)
// =============================================================================
export const DC_GENERATOR_2MW: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-generator-2mw@1",
  definition: {
    familyName: "Standby diesel generator",
    typeName: "2.0 MW Standby Diesel Generator (Acoustic Enclosure + Belly Tank)",
    category: "electrical_equipment",
    description: "Outdoor 2000 kW / 480V Tier 4F standby generator with 24-hour UL-2085 sub-base fuel tank and vertical acoustic exhaust stack.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      num("rating_kw", "Standby rating (kW)", "none", 2000),
      num("voltage", "Voltage (V)", "v", 480),
      num("fuel_gal", "Belly tank capacity (gal)", "none", 3600),
    ],
    typeValues: {
      manufacturer: "Caterpillar",
      model: "Cat 3516C (2000 kW / 2500 kVA)",
      material_id: "architecture.equipment_enamel",
      rating_kw: 2000,
      voltage: 480,
      fuel_gal: 3600,
    },
    instanceParams: [txt("path", "2N Path"), txt("serves", "Serves")],
    connectors: [],
    geometry: [
      // Concrete inertia equipment pad (8" H)
      { kind: "box", center: [0, 0, 100], size: [Math.round(25 * FT), Math.round(10 * FT), 200] },
      // Sub-base UL-2085 double-wall diesel belly tank (30" H)
      { kind: "box", center: [0, 0, 200 + 381], size: [Math.round(23.5 * FT), Math.round(8.8 * FT), 762] },
      // Acoustic steel generator enclosure (23' × 8.5' × 8.5')
      { kind: "box", center: [0, 0, 962 + 1295], size: [Math.round(23 * FT), Math.round(8.5 * FT), 2590] },
      // Top acoustic exhaust silencer housing
      { kind: "box", center: [-900, 0, 3552 + 240], size: [2600, 1400, 480] },
      // Vertical exhaust stack pipe (18" Ø × 6'-0" tall above enclosure)
      { kind: "cylinder", center: [-1800, 0, 3552 + 915], radius: 229, height: 1830, axis: "z" },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [Math.round(24 * FT), Math.round(9 * FT)], fill: "mask", pen: "medium" },
      { kind: "circle", center: [-1800, 0], radius: 340, pen: "medium" },
      { kind: "line", from: [-3650, -1370], to: [3650, 1370], pen: "thin" },
      { kind: "line", from: [-3650, 1370], to: [3650, -1370], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 8. Outdoor 2500 kVA Pad-Mount Utility Transformer (8' W × 7' D × 8' H)
// =============================================================================
export const DC_TRANSFORMER_2500KVA: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-transformer-2500kva@1",
  definition: {
    familyName: "Pad-mount utility transformer",
    typeName: "2500 kVA Oil-Filled Pad-Mount Transformer (13.8kV → 480V/277V)",
    category: "electrical_equipment",
    description: "Outdoor dead-front utility step-down transformer with cooling radiator fin banks on concrete containment pad.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      num("rating_kva", "Rating (kVA)", "none", 2500),
      num("primary_kv", "Primary voltage (kV)", "none", 13.8),
      num("secondary_v", "Secondary voltage (V)", "v", 480),
    ],
    typeValues: {
      manufacturer: "ABB / Hitachi Energy",
      model: "2500 kVA KNAN Pad-Mount",
      material_id: "architecture.galvanized_steel",
      rating_kva: 2500,
      primary_kv: 13.8,
      secondary_v: 480,
    },
    instanceParams: [txt("path", "2N Path"), txt("serves", "Serves")],
    connectors: [],
    geometry: [
      { kind: "box", center: [0, 0, 100], size: [Math.round(9 * FT), Math.round(8 * FT), 200] },
      // Main transformer tank
      { kind: "box", center: [0, 0, 200 + 1143], size: [Math.round(7.5 * FT), Math.round(6.5 * FT), 2286] },
      // Left & right radiator cooling fin banks
      { kind: "box", center: [-Math.round(4.0 * FT), 0, 200 + 1143], size: [260, Math.round(5.4 * FT), 1950] },
      { kind: "box", center: [Math.round(4.0 * FT), 0, 200 + 1143], size: [260, Math.round(5.4 * FT), 1950] },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [Math.round(8 * FT), Math.round(7 * FT)], fill: "mask", pen: "medium" },
      { kind: "circle", center: [-450, 0], radius: 380, pen: "thin" },
      { kind: "circle", center: [450, 0], radius: 380, pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 9. Outdoor 250-Ton Air-Cooled Chiller w/ 6 Top Condenser Fans (18' L × 8' W × 8.5' H)
// =============================================================================
export const DC_CHILLER_AIR: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-chiller-air@1",
  definition: {
    familyName: "Air-cooled chiller",
    typeName: "250-Ton Air-Cooled Magnetic-Bearing Chiller (Free Cooling)",
    category: "mechanical_equipment",
    description: "Outdoor 250-ton air-cooled data center chiller with V-bank microchannel coils, economizer, and 6 top EC condenser fans.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
      num("cooling_tons", "Cooling capacity (tons)", "none", 250),
      num("flow_gpm", "Chilled-water flow (GPM)", "gpm", 600),
      num("voltage", "Voltage (V)", "v", 480),
    ],
    typeValues: {
      manufacturer: "Trane",
      model: "Ascend ACR 250T (Free-Cooling)",
      material_id: "architecture.galvanized_steel",
      cooling_tons: 250,
      flow_gpm: 600,
      voltage: 480,
    },
    instanceParams: [txt("serves", "Serves")],
    connectors: [],
    geometry: [
      // Concrete yard pad
      { kind: "box", center: [0, 0, 100], size: [Math.round(19 * FT), Math.round(9 * FT), 200] },
      // Lower structural frame + insulated evaporator barrel base
      { kind: "box", center: [0, 0, 200 + 520], size: [Math.round(17.5 * FT), Math.round(7.6 * FT), 1040] },
      // Upper V-bank condenser coil housing
      { kind: "box", center: [0, 0, 1240 + 660], size: [Math.round(17.5 * FT), Math.round(7.8 * FT), 1320] },
      // 6 Top cylindrical condenser fan shrouds (2 rows × 3 columns)
      { kind: "cylinder", center: [-1700, -560, 2560 + 160], radius: 420, height: 320, axis: "z" },
      { kind: "cylinder", center: [0, -560, 2560 + 160], radius: 420, height: 320, axis: "z" },
      { kind: "cylinder", center: [1700, -560, 2560 + 160], radius: 420, height: 320, axis: "z" },
      { kind: "cylinder", center: [-1700, 560, 2560 + 160], radius: 420, height: 320, axis: "z" },
      { kind: "cylinder", center: [0, 560, 2560 + 160], radius: 420, height: 320, axis: "z" },
      { kind: "cylinder", center: [1700, 560, 2560 + 160], radius: 420, height: 320, axis: "z" },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [Math.round(18 * FT), Math.round(8 * FT)], fill: "mask", pen: "medium" },
      { kind: "circle", center: [-1700, -560], radius: 420, pen: "thin" },
      { kind: "circle", center: [0, -560], radius: 420, pen: "thin" },
      { kind: "circle", center: [1700, -560], radius: 420, pen: "thin" },
      { kind: "circle", center: [-1700, 560], radius: 420, pen: "thin" },
      { kind: "circle", center: [0, 560], radius: 420, pen: "thin" },
      { kind: "circle", center: [1700, 560], radius: 420, pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 10. NOC Operator Console & Video Wall Desk (120" W × 36" D × 48" H)
// =============================================================================
export const DC_NOC_CONSOLE: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-noc-console@1",
  definition: {
    familyName: "NOC operator console",
    typeName: "3-Seat Mission-Critical NOC Console & Monitor Array",
    category: "generic",
    description: "Network Operations Center monitoring console with ergonomic work surface and triple telemetry displays.",
    typeParams: [
      txt("manufacturer", "Manufacturer"),
      txt("model", "Model"),
      txt("material_id", "Material"),
    ],
    typeValues: {
      manufacturer: "Evans Consoles",
      model: "Strategy Air 3-Seat NOC",
      material_id: "architecture.charcoal_metal",
    },
    instanceParams: [txt("room", "Room")],
    connectors: [],
    geometry: [
      // Console base pedestal
      { kind: "box", center: [0, -80, 355], size: [2900, 620, 710] },
      // Worksurface desktop (30" AFF)
      { kind: "box", center: [0, 0, 735], size: [3048, 914, 50] },
      // 3 angled telemetry displays above console
      { kind: "box", center: [-900, -260, 1060], size: [760, 55, 440] },
      { kind: "box", center: [0, -260, 1060], size: [760, 55, 440] },
      { kind: "box", center: [900, -260, 1060], size: [760, 55, 440] },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [3048, 914], fill: "mask", pen: "medium" },
      { kind: "rect", center: [-900, -260], size: [760, 120], pen: "thin" },
      { kind: "rect", center: [0, -260], size: [760, 120], pen: "thin" },
      { kind: "rect", center: [900, -260], size: [760, 120], pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 11. Architectural Vertical Cedar / Bronze Facade Fin Screen (16'-0" W × 12'-0" H)
//     Rhythmic vertical architectural fins inspired by Northridge / Stratos data centers
// =============================================================================
export const DC_ARCH_LOUVER_SCREEN: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-arch-louver-screen@1",
  definition: {
    familyName: "Architectural vertical fin screen",
    typeName: "Vertical Cedar & Dark-Bronze Louver Fin Assembly (16'×12')",
    category: "generic",
    description: "12'-0\" tall architectural vertical timber/bronze solar & visual fin screen mounted ahead of data hall facade.",
    typeParams: [txt("material_id", "Material")],
    typeValues: { material_id: "architecture.cedar_siding" },
    instanceParams: [txt("facade", "Facade")],
    connectors: [],
    geometry: [
      // Top & bottom dark carrier channels
      { kind: "box", center: [0, 0, 120], size: [Math.round(15.5 * FT), 220, 120] },
      { kind: "box", center: [0, 0, Math.round(11.8 * FT)], size: [Math.round(15.5 * FT), 220, 120] },
      // 11 deep vertical architectural timber fins (3" wide × 10" deep × 11'-6" tall, 18" o.c.)
      ...Array.from({ length: 11 }, (_, i) => ({
        kind: "box" as const,
        center: [Math.round((-7.5 + i * 1.5) * FT), 0, Math.round(6.0 * FT)] as [number, number, number],
        size: [76, 260, Math.round(11.6 * FT)] as [number, number, number],
      })),
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [Math.round(15.5 * FT), 260], fill: "mask", pen: "thin" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

// =============================================================================
// 12. Architectural Limestone & Dark-Bronze Campus Monument Sign (12' W × 5' H)
// =============================================================================
export const DC_ARCH_MONUMENT_SIGN: { readonly id: string; readonly definition: PartTypeDefinition } = {
  id: "showcase:dc-arch-monument-sign@1",
  definition: {
    familyName: "Campus monument sign",
    typeName: "Architectural Limestone & Corten Campus Monument Sign",
    category: "generic",
    description: "Low-profile illuminated limestone & corten campus identification monument at central boulevard.",
    typeParams: [txt("material_id", "Material")],
    typeValues: { material_id: "architecture.limestone" },
    instanceParams: [txt("text", "Signage")],
    connectors: [],
    geometry: [
      { kind: "box", center: [0, 0, 180], size: [Math.round(12 * FT), Math.round(2.2 * FT), 360] },
      { kind: "box", center: [0, 0, 360 + 680], size: [Math.round(10.5 * FT), Math.round(1.4 * FT), 1360] },
      { kind: "box", center: [Math.round(-4.6 * FT), 0, 360 + 760], size: [420, Math.round(1.6 * FT), 1520] },
    ],
    symbol: [
      { kind: "rect", center: [0, 0], size: [Math.round(12 * FT), Math.round(2.2 * FT)], fill: "mask", pen: "medium" },
    ],
    tagFields: ["mark"],
    source: src(),
  },
};

export const SHOWCASE_DATA_HALL_PART_TYPES = [
  DC_SERVER_RACK_42U,
  DC_SWITCHBOARD_4000A,
  DC_UPS_1000KVA,
  DC_BATTERY_RACK,
  DC_CRAH_UNIT,
  DC_CDU_LIQUID,
  DC_GENERATOR_2MW,
  DC_TRANSFORMER_2500KVA,
  DC_CHILLER_AIR,
  DC_NOC_CONSOLE,
  DC_ARCH_LOUVER_SCREEN,
  DC_ARCH_MONUMENT_SIGN,
] as const;
