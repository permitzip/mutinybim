import type { PackParameterSet, PartInstance, PartTypeElement } from "@permitzip/bim-kernel";
import type { DistributionInfo } from "../connections/systems";

const location = "electrical.secondary_bond";
const conductor = "electrical.grounding_electrode_conductor";
const classes = ["electrical.transformer"] as const;
const group = "Transformer grounding";

/** Stored on the equipment so every live diagram reads the same location. */
export const TRANSFORMER_PARAMETERS: PackParameterSet = {
  id: "electrical.transformer_grounding",
  label: group,
  parameters: [
    {
      key: location, label: "Secondary bond on one-line", classes, group,
      valueType: "choice", choices: ["Automatic", "At transformer", "At first disconnect", "Hide"],
      description: "Automatic shows a source bond for a named wye secondary. Confirm the actual bonding point before issue.",
    },
    {
      key: conductor, label: "GEC size and material", classes, group, valueType: "text", maxLength: 24,
      description: "Optional grounding electrode conductor label, such as #2 Cu. Verify from the secondary conductors.",
    },
  ],
};

/** Presentation only. Never size a conductor from kVA or infer a neutral from voltage alone. */
export function secondaryBond(part: PartInstance, type: PartTypeElement | null, info: DistributionInfo | null) {
  const choice = part.values[location] ?? "Automatic";
  if (choice === "Hide" || info?.kind !== "transformer" || info.system.lineToNeutral === null) return null;
  const system = part.values.secondary_system ?? type?.definition.typeValues?.secondary_system ?? type?.definition.typeName;
  if (choice === "Automatic") {
    const { wires, lineToLine, lineToNeutral } = info.system;
    // Match the output pair. A wye on the primary alone does not identify the secondary.
    const pairs = String(system).matchAll(/(\d+(?:\.\d+)?)\s*Y\s*\/\s*(\d+(?:\.\d+)?)/gi);
    if (wires !== 4 || !Array.from(pairs).some(([, ll, ln]) => Number(ll) === lineToLine && Number(ln) === lineToNeutral)) return null;
  }
  const raw = part.values[conductor];
  const size = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  const label = size ? size + " GEC" : "";
  return choice === "At first disconnect"
    ? { ground: false, label: [label, "BOND AT FIRST DISCONNECT"].filter(Boolean).join(" - ") }
    : { ground: true, label };
}
