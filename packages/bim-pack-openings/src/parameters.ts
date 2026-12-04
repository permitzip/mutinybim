/** The door field this add-on owns: the id of a hardware-set record, typed on each door. */
import type { PackParameterSet } from "@permitzip/bim-pack/runtime";
import { HARDWARE_SET_KEY, LIBRARY_KEYS, LIBRARY_PARAMETER_SET_ID, PARAMETER_SET_ID } from "./ids";

export const OPENINGS_PARAMETER_SET: PackParameterSet = {
  id: PARAMETER_SET_ID,
  label: "Door hardware (Openings)",
  parameters: [
    {
      key: HARDWARE_SET_KEY,
      label: "Hardware set (Openings)",
      classes: ["arch.door"],
      valueType: "text",
      maxLength: 40,
      group: "Openings",
      description: "The id of a hardware-set record saved in this model. Separate from the library's free-text Hardware set field.",
    },
  ],
};

const TRI_CHOICES = ["YES", "NO", "UNKNOWN"];
const code = (key: string, label: string, what: string) => ({ key, label, classes: ["arch.door"], valueType: "text" as const, maxLength: 40, group: "Openings library", description: `The code of a ${what} in the Openings library (README, "The opening library").` });
const need = (key: string, label: string, what: string) => ({ key, label, classes: ["arch.door"], valueType: "choice" as const, choices: TRI_CHOICES, group: "Openings library", description: `Whether this opening needs ${what}: Yes, No or Unknown. Left blank, it is unknown, never a no.` });

/** Batch 15: the opening library's door fields. A door that fills any of them is checked against the library. */
export const LIBRARY_PARAMETER_SET: PackParameterSet = {
  id: LIBRARY_PARAMETER_SET_ID,
  label: "Opening library (Openings)",
  parameters: [
    code(LIBRARY_KEYS.doorType, "Door type (Openings library)", "door type"),
    code(LIBRARY_KEYS.frameType, "Frame type (Openings library)", "frame type"),
    code(LIBRARY_KEYS.hardwareSet, "Library hardware set (Openings library)", "hardware set (not a hardware-set record saved in the model)"),
    code(LIBRARY_KEYS.securityType, "Security type (Openings library)", "security type"),
    code(LIBRARY_KEYS.weatheringSet, "Weathering set (Openings library)", "weathering set"),
    code(LIBRARY_KEYS.finishSet, "Finish set (Openings library)", "finish set"),
    need(LIBRARY_KEYS.fire, "Needs fire rating (Openings library)", "a fire rating"),
    { key: LIBRARY_KEYS.fireRating, label: "Fire rating needed (Openings library)", classes: ["arch.door"], valueType: "text", maxLength: 40, group: "Openings library", description: "The fire rating this opening needs, as text (for example 60 min), when it needs one." },
    need(LIBRARY_KEYS.egress, "Needs egress (Openings library)", "egress"),
    need(LIBRARY_KEYS.accessible, "Needs accessibility (Openings library)", "accessibility"),
    need(LIBRARY_KEYS.electrified, "Needs electrification (Openings library)", "electrification"),
    need(LIBRARY_KEYS.securityDevices, "Needs security devices (Openings library)", "security devices"),
    need(LIBRARY_KEYS.weathering, "Needs weathering (Openings library)", "weathering"),
  ],
};
