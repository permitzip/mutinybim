import { IFC_SYSTEM, importedClassesNamed, type DisciplineDef, type DisciplineGroup, type ImportedClass } from "@permitzip/bim-kernel";

const MEP: DisciplineGroup = { id: "mep", label: "MEP" };

/** The IFC classes this trade draws. A class it shares with another (a pipe, a pump) is in both lists, but for the subtypes that say whose it is. */
const PLUMBING_CLASSES: readonly ImportedClass[] = [
  // What it wraps its pipes in.
  { entity: "IfcCovering", only: ["INSULATION", "SLEEVING", "WRAPPING"] },
  ...importedClassesNamed("IfcSanitaryTerminal", "IfcWasteTerminal", "IfcInterceptor", "IfcStackTerminal"),
  ...importedClassesNamed("IfcPipeFitting", "IfcValve", "IfcPump", "IfcTank", "IfcBoiler", "IfcHeatExchanger", "IfcMedicalDevice"),
  { entity: "IfcPipeSegment", except: ["CULVERT"] },
  { entity: "IfcLiquidTerminal", except: ["HOSEREEL"] },
  { entity: "IfcFilter", except: ["AIRPARTICLEFILTER", "ODORFILTER"] },
  { entity: "IfcFlowMeter", except: ["ENERGYMETER"] },
  { entity: "IfcFlowInstrument", except: ["AMMETER", "FREQUENCYMETER", "PHASEANGLEMETER", "POWERFACTORMETER", "VOLTMETER", "VOLTMETER_PEAK", "VOLTMETER_RMS"] },
  { entity: "IfcSolarDevice", except: ["SOLARPANEL"] },
  // The appliances that take water.
  { entity: "IfcElectricAppliance", only: ["DISHWASHER", "FREESTANDINGWATERCOOLER", "FREESTANDINGWATERHEATER", "WASHINGMACHINE"] },
  { entity: "IfcDistributionChamberElement", except: ["MANHOLE"] },
  // The systems of a file that are its work.
  { entity: IFC_SYSTEM, only: ["COMPRESSEDAIR", "DOMESTICCOLDWATER", "DOMESTICHOTWATER", "DRAINAGE", "GAS", "RAINWATER", "SEWAGE", "STORMWATER", "VACUUM", "VENT", "WASTEWATER", "WATERSUPPLY"] },
  // The classes older files use for any service: the object's type or system says whose (`ifcObjectDisciplines`).
  ...importedClassesNamed("IfcFlowSegment", "IfcFlowFitting", "IfcFlowTerminal", "IfcFlowController", "IfcFlowMovingDevice", "IfcFlowTreatmentDevice", "IfcFlowStorageDevice", "IfcEnergyConversionDevice"),
  ...importedClassesNamed("IfcDistributionElement", "IfcDistributionFlowElement", "IfcEquipmentElement"),
];

/** What a view's own switches also cover in a linked file: each class under the category this add-on draws its own under. Older files' shared classes are named by every trade they may be, so they go only with all of them. */
const LINKED_VIEW_CATEGORIES: NonNullable<DisciplineDef["linkedViewCategories"]> = {
  pipe: ["IfcPipeSegment", "IfcPipeFitting", "IfcValve", "IfcFlowMeter", "IfcFlowSegment", "IfcFlowFitting", "IfcFlowController", "IfcFlowTerminal"],
  equipment: ["IfcInterceptor", "IfcPump", "IfcSanitaryTerminal", "IfcTank", "IfcWasteTerminal", "IfcFlowTerminal"],
};

/** The Plumbing and gas add-on's discipline row (stored id frozen since round 1). Its default responsible role only suggests whom to name; who is responsible is the model's responsibility record. */
export const PLUMBING_DISCIPLINES: readonly DisciplineDef[] = [{ id: "plumbing", label: "Plumbing", group: MEP, display: { colour: "#2563eb" }, defaultResponsibleRole: "Plumbing engineer of record", ifc: { systemType: "PLUMBING" }, sheetPrefixes: ["P", "PD"], importedClasses: PLUMBING_CLASSES, linkedViewCategories: LINKED_VIEW_CATEGORIES }];
