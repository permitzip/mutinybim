/** IFC 4.3's property for an explicitly authored, unitless solar heat gain coefficient. */
export const GLAZING_PSET = "Pset_DoorWindowGlazingType";
/** The home used by the registry and by older opening exports. Curtain walls keep their existing exchange path. */
export const LEGACY_GLAZING_PSET = "Pset_GlazingProperties";
export const SHGC_PROPERTY = "SolarHeatGainTransmittance";

export function glazingEntity(entity: string | undefined): boolean {
  return entity === "IfcWindow" || entity === "IfcDoor" || entity === "IfcWindowType" || entity === "IfcDoorType";
}

/** The model stores a decimal fraction, sometimes as text. Never interpret a percent, expression, or blank as a number. */
export function shgcFraction(value: unknown): number | null {
  const parsed = typeof value === "number" ? value
    : typeof value === "string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim()) ? Number(value)
    : NaN;
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1 ? parsed : null;
}
