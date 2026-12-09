/** IFC 4.3's property for an explicitly authored, unitless solar heat gain coefficient. */
export const GLAZING_PSET = "Pset_DoorWindowGlazingType";
/** The home used by the registry and by older opening exports. Curtain walls keep their existing exchange path. */
export const LEGACY_GLAZING_PSET = "Pset_GlazingProperties";
export const SHGC_PROPERTY = "SolarHeatGainTransmittance";
export const OPTICAL_PROPERTIES: ReadonlySet<string> = new Set([
  "VisibleLightTransmittance", "VisibleLightReflectance", "SolarAbsorption", "SolarReflectance", "SolarTransmittance", "ShadingCoefficient",
]);
export const SEASONAL_U_PROPERTIES: ReadonlySet<string> = new Set(["ThermalTransmittanceSummer", "ThermalTransmittanceWinter"]);

export function opticalFraction(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value + 0 : null;
}
/** The registry's historic IFC home for an overall envelope U-value. */
export const ENVELOPE_THERMAL_PSET = "Pset_WallCommon";
export const THERMAL_TRANSMITTANCE = "ThermalTransmittance";
export const OPENING_GLAZING_AREA = "GlazingAreaFraction";
export const OPENING_GLAZING_AREA_HOME = "Pset_WindowCommon";

type GlazingAuxiliaryKind = "count" | "length" | "text" | "boolean";
export const GLAZING_AUXILIARY: ReadonlyMap<string, GlazingAuxiliaryKind> = new Map([
  ["GlassLayers", "count"],
  ["GlassThickness1", "length"], ["GlassThickness2", "length"], ["GlassThickness3", "length"],
  ["FillGas", "text"], ["GlassColour", "text"],
  ["IsTempered", "boolean"], ["IsLaminated", "boolean"], ["IsCoated", "boolean"], ["IsWired", "boolean"],
]);

export const glassLayerCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
export const glassLabel = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 255;
export const positiveGlassLength = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

export const THERMAL_UNIT_TYPE = "THERMALTRANSMITTANCEUNIT";

/** An overall opening U-value includes its frame. It is not a seasonal, glazing-only U-value. */
export function openingThermalPset(entity: string | undefined): string | undefined {
  if (entity === "IfcWindow" || entity === "IfcWindowType") return "Pset_WindowCommon";
  if (entity === "IfcDoor" || entity === "IfcDoorType") return "Pset_DoorCommon";
  return undefined;
}

export function glazingEntity(entity: string | undefined): boolean {
  return entity === "IfcWindow" || entity === "IfcDoor" || entity === "IfcWindowType" || entity === "IfcDoorType";
}

/** The model stores a decimal fraction, sometimes as text. Never interpret a percent, expression, or blank as a number. */
export function shgcFraction(value: unknown): number | null {
  const parsed = typeof value === "number" ? value
    : typeof value === "string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim()) ? Number(value)
    : NaN;
  return opticalFraction(parsed);
}
