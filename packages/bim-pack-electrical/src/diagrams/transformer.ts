import { paramValue, type PackParameterSet, type PartInstance, type PartTypeElement } from "@permitzip/bim-kernel";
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
      description: "Automatic flags a four-wire wye for verification. Only an explicit selection places the bond.",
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
  const raw = part.values[conductor];
  const size = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  const label = !size || /\bGEC$/.test(size) ? size : size + " GEC";
  if (choice === "At transformer") return { ground: true, label };
  if (choice === "At first disconnect") {
    return { ground: false, label: [label, "BOND AT FIRST DISCONNECT"].filter(Boolean).join(" - ") };
  }

  // A winding description cannot establish where the system bonding jumper is installed.
  // In a legacy type name, only the output pair at the end can prompt a location check.
  const named = type ? paramValue(type.definition, part.values, "secondary_system") : part.values.secondary_system;
  const system = typeof named === "string" && named.trim() ? named : type?.definition.typeName;
  const pair = /\b(\d+(?:\.\d+)?)\s*Y\s*\/\s*(\d+(?:\.\d+)?)\s*V?(?:\s+3(?:PH|Ø)\s+4W)?\s*$/i.exec(String(system));
  // parseVoltageSystem also accepts the line-to-neutral voltage first.
  const reverse = /\b(\d{3})\s*\/\s*(\d{3})\s*Y\s*V?(?:\s+3(?:PH|Ø)\s+4W)?\s*$/i.exec(String(system));
  const { wires, lineToLine, lineToNeutral } = info.system;
  const namedWye = wires === 4 && Number(pair?.[1] ?? reverse?.[2]) === lineToLine && Number(pair?.[2] ?? reverse?.[1]) === lineToNeutral;
  if (!namedWye && !label) return null;
  return { ground: false, label: [label, "VERIFY BOND LOCATION"].filter(Boolean).join(" - ") };
}
