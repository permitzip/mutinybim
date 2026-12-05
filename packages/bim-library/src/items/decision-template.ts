import { z } from "zod";
import { isRegistryIdShape, KNOWN_DETERMINATION_CONFIDENCES, KNOWN_DETERMINATION_SUBJECTS, type DeterminationBody } from "@permitzip/bim-kernel";
import { ITEM_ID_PATTERN, itemBase, text } from "../item-base";

/**
 * Reusable Firm Library Decision & 4D Stage Program Templates:
 *
 * - `decision_template`: lets a firm maintain its own versioned library of
 *   Basis-of-Design determinations (e.g. Data Hall Tier III 2N Busway Basis,
 *   ASHRAE 90.1 Economizer Exception, Seismic Brace Factor) with public
 *   project rationale AND firm-private QA checklists. Stamped determinations
 *   pin `libraryTemplateRef: { id, revision, contentHash }` so projects see
 *   when the firm publishes an updated standard.
 * - `stage_program_template`: lets a firm or GC reuse standardized 4D WBS
 *   construction stage sequences with CPM predecessor logic across projects.
 */

const scalar = z.union([z.string().max(400), z.number().finite(), z.boolean()]);
const disciplineId = z.string().refine(isRegistryIdShape, "a discipline id such as mechanical, electrical, structural, or firm:commissioning");

export const decisionTemplateInputSpecSchema = z
  .object({
    key: text(200),
    label: text(160),
    defaultValue: scalar.optional(),
    unit: text(40).optional(),
    required: z.boolean().optional(),
  })
  .strict();

export const decisionTemplateItemSchema = z
  .object({
    ...itemBase,
    /** Stable determination key this template records (e.g. `firm:data_hall.power_topology`). */
    key: z.string().regex(ITEM_ID_PATTERN, "a determination key such as firm:data_hall.power_topology"),
    /** Display name shown in the Firm Decision Library picker. */
    name: text(160),
    discipline: disciplineId,
    subjectKind: z.enum(KNOWN_DETERMINATION_SUBJECTS).default("model"),
    defaultValue: scalar,
    unit: text(40).optional(),
    /** Author-written engineering basis (never third-party code book text). */
    reasoning: text(2000),
    /** Default public rationale stamped onto the project Storybook. */
    publicNote: text(1000).optional(),
    /** Optional firm-internal QA note stamped ONLY as a party-scoped private note for the applying firm. */
    firmPrivateNote: text(2000).optional(),
    confidence: z.enum(KNOWN_DETERMINATION_CONFIDENCES).default("high"),
    edition: text(80).optional(),
    codeCitations: z.array(text(160)).max(20).optional(),
    expectedInputs: z.array(decisionTemplateInputSpecSchema).max(30).optional(),
    tags: z.array(text(60)).max(20).optional(),
  })
  .strict();

export type DecisionTemplateItem = z.infer<typeof decisionTemplateItemSchema>;

export const stageProgramTemplateStageSchema = z
  .object({
    code: text(60),
    name: text(80),
    kind: z.enum(["task", "milestone"]).default("task"),
    phaseName: text(80).optional(),
    durationDays: z.number().int().min(0).max(3650),
    predecessors: z
      .array(
        z
          .object({
            predecessorCode: text(60),
            type: z.enum(["FS", "SS", "FF", "SF"]).default("FS"),
            lagDays: z.number().int().min(-3650).max(3650).optional(),
          })
          .strict(),
      )
      .max(20)
      .optional(),
    publicNote: text(500).optional(),
  })
  .strict();

export const stageProgramTemplateItemSchema = z
  .object({
    ...itemBase,
    key: z.string().regex(ITEM_ID_PATTERN, "a stage program template key such as firm:data_hall_commissioning"),
    name: text(160),
    discipline: disciplineId.optional(),
    stages: z.array(stageProgramTemplateStageSchema).min(1).max(200),
    tags: z.array(text(60)).max(20).optional(),
  })
  .strict();

export type StageProgramTemplateItem = z.infer<typeof stageProgramTemplateItemSchema>;

/** Extracts a reusable `DecisionTemplateItem` from a live project Storybook determination. */
export function decisionTemplateFromDetermination(
  det: DeterminationBody,
  meta: {
    readonly id?: string;
    readonly name?: string;
    readonly discipline: string;
    readonly revision?: number;
    readonly firmPrivateNote?: string;
    readonly codeCitations?: readonly string[];
    readonly tags?: readonly string[];
  },
): DecisionTemplateItem {
  const key = det.key.replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, 200) || "firm:decision";
  return {
    id: (meta.id ?? `decision_template:${key}`).slice(0, 200),
    key,
    revision: meta.revision ?? 1,
    name: meta.name?.trim() || det.title?.trim() || det.key.replace(/[._-]+/g, " "),
    discipline: meta.discipline,
    subjectKind: (KNOWN_DETERMINATION_SUBJECTS as readonly string[]).includes(det.subject.kind)
      ? (det.subject.kind as DecisionTemplateItem["subjectKind"])
      : "model",
    defaultValue: det.value,
    ...(det.unit ? { unit: det.unit } : {}),
    reasoning: det.reasoning,
    ...(det.publicNote ? { publicNote: det.publicNote } : {}),
    ...(meta.firmPrivateNote ? { firmPrivateNote: meta.firmPrivateNote } : {}),
    confidence: (KNOWN_DETERMINATION_CONFIDENCES as readonly string[]).includes(det.confidence)
      ? (det.confidence as DecisionTemplateItem["confidence"])
      : "high",
    ...(det.edition ? { edition: det.edition } : {}),
    ...(meta.codeCitations && meta.codeCitations.length > 0 ? { codeCitations: [...meta.codeCitations] } : {}),
    ...(det.inputs.length > 0
      ? {
          expectedInputs: det.inputs.map((i) => ({
            key: i.key,
            label: i.key.replace(/[._-]+/g, " "),
            ...(i.value !== undefined ? { defaultValue: i.value } : {}),
            ...(i.unit ? { unit: i.unit } : {}),
          })),
        }
      : {}),
    ...(meta.tags && meta.tags.length > 0 ? { tags: [...meta.tags] } : {}),
  };
}

/** Starter firm-standard decision templates illustrating reusable multi-trade decision libraries. */
export const BUILTIN_FIRM_DECISION_TEMPLATES: readonly DecisionTemplateItem[] = Object.freeze([
  {
    id: "decision_template:firm:data_hall.tier3_2n_busway",
    key: "firm:data_hall.tier3_2n_busway",
    revision: 1,
    name: "Tier III 2N Overhead Busway Topology",
    discipline: "electrical",
    subjectKind: "model",
    defaultValue: "2N concurrently maintainable",
    reasoning: "Dual independent A/B overhead busway paths with 24 in vertical clearance above hot-aisle containment allow full feeder maintenance without IT load interruption.",
    publicNote: "Basis of design: 2N overhead 4000A busway distribution per Tier III concurrent maintainability criteria.",
    firmPrivateNote: "Internal QA: verify CRAH top-plenum submittal height before locking busway trapeze elevation on Sheet E-152.",
    confidence: "high",
    edition: "NFPA 70 (NEC) 2023",
    codeCitations: ["NEC 2023 Art. 368", "Uptime Tier III"],
    tags: ["data-hall", "busway", "tier-iii"],
  },
  {
    id: "decision_template:firm:mechanical.n_plus_1_chilled_water",
    key: "firm:mechanical.n_plus_1_chilled_water",
    revision: 1,
    name: "N+1 Chilled-Water CRAH & Thermal Storage Basis",
    discipline: "mechanical",
    subjectKind: "model",
    defaultValue: "N+1 continuous cooling",
    reasoning: "Size chilled-water CRAH gallery and buffer tanks for N+1 unit outage with >= 6 min ride-through during generator transfer.",
    publicNote: "Basis of design: N+1 CRAH cooling loop with chilled-water buffer ride-through.",
    firmPrivateNote: "Internal QA: cross-check structural pad weight with vendor alternate submittals before IFC issue.",
    confidence: "high",
    edition: "ASHRAE 90.1-2022",
    codeCitations: ["ASHRAE 90.1-2022 §6.5", "ASHRAE TC 9.9"],
    tags: ["data-hall", "cooling", "crah"],
  },
  {
    id: "decision_template:firm:fire_protection.clean_agent_preaction",
    key: "firm:fire_protection.clean_agent_preaction",
    revision: 1,
    name: "Double-Interlock Pre-Action + Clean Agent Protection",
    discipline: "fire_protection",
    subjectKind: "space",
    defaultValue: "Double-interlock pre-action",
    reasoning: "Protect mission-critical white space with double-interlock pre-action sprinklers and cross-zoned smoke detection to eliminate single-fault water discharge.",
    publicNote: "Basis of design: double-interlock pre-action suppression with cross-zoned early-warning smoke detection.",
    firmPrivateNote: "Internal QA: confirm AHJ accepts NFPA 75 equipment-disconnect interlock exception prior to permit submittal.",
    confidence: "high",
    edition: "NFPA 13 / NFPA 75 (2022)",
    codeCitations: ["NFPA 13-2022 §8.3", "NFPA 75-2020"],
    tags: ["fire-protection", "mission-critical"],
  },
  {
    id: "decision_template:firm:structural.equipment_seismic_anchor",
    key: "firm:structural.equipment_seismic_anchor",
    revision: 1,
    name: "Mission-Critical Nonstructural Seismic Anchorage (Ip = 1.5)",
    discipline: "structural",
    subjectKind: "model",
    defaultValue: 1.5,
    unit: "Ip",
    reasoning: "Assign Component Importance Factor Ip = 1.5 for life-safety, emergency power, and critical cooling equipment anchorage per ASCE 7 Ch. 13.",
    publicNote: "Seismic anchorage design basis: Ip = 1.5 for critical MEP equipment and busway supports.",
    firmPrivateNote: "Internal QA: require PE-sealed delegated-design anchor calculations with equipment submittals.",
    confidence: "high",
    edition: "ASCE 7-22 / IBC 2024",
    codeCitations: ["ASCE 7-22 §13.1.3", "IBC 2024 §1613"],
    tags: ["structural", "seismic", "delegated-design"],
  },
]);
