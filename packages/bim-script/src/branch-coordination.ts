// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import type {
  ClaimViewItem,
  CoordinationPolicy,
  CoordinationView,
  DecisionViewItem,
  DependencyViewItem,
  RelevantChangeItem,
} from "@permitzip/bim-kernel";

/** What `reads.coordination` brings into a script: claims, dependencies, relevant changes, decisions and policy across readable branches. */
export interface SliceBranchCoordination extends CoordinationView {
  readonly policy: CoordinationPolicy;
  /** Number of other lines whose coordination data couldn't be confirmed readable in time. */
  readonly notRead?: number;
}

const actorSchema = z.looseObject({
  personId: z.string().min(1),
  personName: z.string().optional(),
  kind: z.enum(["human", "agent"]),
  agentId: z.string().optional(),
  name: z.string(),
});

const scopeSchema = z.looseObject({
  disciplines: z.array(z.string()).optional(),
  areas: z.array(z.string()).optional(),
  elementIds: z.array(z.string()).optional(),
  systems: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  excludes: z.array(z.string()).optional(),
});

const claimViewSchema: z.ZodType<ClaimViewItem> = z.looseObject({
  id: z.string().min(1),
  line: z.string().min(1),
  lineName: z.string(),
  actor: actorSchema,
  title: z.string(),
  summary: z.string().optional(),
  status: z.enum(["active", "paused", "done"]),
  role: z.enum(["lead", "supporting", "alternative"]),
  leadClaimId: z.string().optional(),
  scope: scopeSchema,
  claimedAt: z.string(),
  updatedAt: z.string(),
  yours: z.boolean(),
  onCurrentLine: z.boolean(),
  stale: z.boolean(),
  overlapsCurrentLine: z.boolean(),
});

const deltaSchema = z.looseObject({
  field: z.string(),
  label: z.string().optional(),
  elementId: z.string().optional(),
  elementLabel: z.string().optional(),
  previous: z.unknown(),
  next: z.unknown(),
  unit: z.string().optional(),
  previousUnit: z.string().optional(),
  sourceLine: z.string().optional(),
  sourceBranchName: z.string().optional(),
});

const eventSchema = z.looseObject({
  seq: z.number().int().min(1),
  id: z.string().min(1),
  sourceLine: z.string().min(1),
  sourceBranchName: z.string().optional(),
  sourceRevision: z.number().int().min(0),
  actor: actorSchema,
  at: z.string(),
  kind: z.enum(["element_changed", "element_removed", "handoff_note", "decision_confirmed"]),
  elementId: z.string().optional(),
  elementLabel: z.string().optional(),
  elementKind: z.string().optional(),
  discipline: z.string().optional(),
  area: z.string().optional(),
  system: z.string().optional(),
  deltas: z.array(deltaSchema),
  connectedIds: z.array(z.string()).optional(),
  affectedDisciplines: z.array(z.string()).optional(),
  affectedAreas: z.array(z.string()).optional(),
  decisionId: z.string().optional(),
  summary: z.string(),
  note: z.string().optional(),
});

const dependencyViewSchema: z.ZodType<DependencyViewItem> = z.looseObject({
  id: z.string().min(1),
  line: z.string().min(1),
  claimId: z.string().optional(),
  actor: actorSchema,
  origin: z.enum(["declared", "auto"]),
  kind: z.enum(["element", "assumption", "question", "decision"]),
  targetLine: z.string().optional(),
  elementIds: z.array(z.string()).optional(),
  fields: z.array(z.string()).optional(),
  questionId: z.string().optional(),
  decisionId: z.string().optional(),
  assumption: z.string(),
  baseline: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  baselineRevision: z.number().int().optional(),
  baselineSeq: z.number().int().min(0).optional(),
  recordedAt: z.string(),
  updatedAt: z.string(),
  status: z.enum(["holds", "changed", "untracked", "unverified"]),
  matchingEvents: z.array(eventSchema),
  baselineDrifts: z.array(deltaSchema).optional(),
  baselineSourceLines: z.array(z.string()).optional(),
  closedBaselineLines: z.array(z.string()).optional(),
  targetClosedUnmerged: z.boolean().optional(),
  recoveryBaseline: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  recoveryPresence: z.record(z.string(), z.boolean()).optional(),
  livePresence: z.record(z.string(), z.boolean()).optional(),
  sources: z
    .array(
      z.looseObject({
        line: z.string(),
        lineName: z.string(),
        revision: z.number().int().optional(),
        drifts: z.array(deltaSchema),
        liveBaseline: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
        livePresence: z.record(z.string(), z.boolean()).optional(),
        notes: z.array(z.looseObject({ seq: z.number().int(), at: z.string(), actor: actorSchema, summary: z.string(), note: z.string().optional(), line: z.string() })).optional(),
        unread: z.literal(true).optional(),
      }),
    )
    .optional(),
  evaluatedAtSeq: z.number().int().min(0).optional(),
  outcome: z.looseObject({ status: z.enum(["confirmed", "rejected", "superseded"]), line: z.string(), questionLine: z.string().optional(), lineName: z.string(), title: z.string(), decision: z.string(), by: z.string().optional(), note: z.string().optional() }).optional(),
});

const relevantChangeSchema: z.ZodType<RelevantChangeItem> = z.looseObject({
  event: eventSchema,
  sourceLineName: z.string(),
  matchKind: z.enum(["declared_dependency", "auto_dependency", "connected_element", "claim_scope", "handoff", "decision"]),
  reason: z.string(),
  dependencyId: z.string().optional(),
  assumption: z.string().optional(),
  unseen: z.boolean(),
});

const decisionViewSchema: z.ZodType<DecisionViewItem> = z.looseObject({
  id: z.string().min(1),
  line: z.string().min(1),
  lineName: z.string(),
  questionId: z.string().optional(),
  questionLine: z.string().optional(),
  questionLineName: z.string().optional(),
  questionText: z.string().optional(),
  title: z.string(),
  decision: z.string(),
  status: z.enum(["proposed", "confirmed", "rejected", "superseded"]),
  source: z.looseObject({
    kind: z.enum(["document", "correspondence", "meeting", "submittal", "specification", "code", "other"]),
    title: z.string(),
    ref: z.string().optional(),
    excerpt: z.string().optional(),
    date: z.string().optional(),
    restricted: z.boolean().optional(),
  }),
  affectsDisciplines: z.array(z.string()).optional(),
  affectsAreas: z.array(z.string()).optional(),
  elementIds: z.array(z.string()).optional(),
  proposedBy: actorSchema,
  proposedAt: z.string(),
  confirmedBy: actorSchema.optional(),
  confirmedAt: z.string().optional(),
  confirmationNote: z.string().optional(),
  shareSource: z.boolean().optional(),
  seq: z.number().int().min(1),
  unseen: z.boolean(),
  sourceRedacted: z.boolean().optional(),
  canConfirm: z.boolean(),
});

export const sliceBranchCoordinationSchema: z.ZodType<SliceBranchCoordination> = z.looseObject({
  note: z.string(),
  currentLine: z.looseObject({ id: z.string(), name: z.string() }),
  policy: z.looseObject({ routine: z.string().min(1) as z.ZodType<SliceBranchCoordination["policy"]["routine"]> }),
  latestSeq: z.number().int().min(0),
  lastSeenSeq: z.number().int().min(0),
  claims: z.array(claimViewSchema),
  dependencies: z.array(dependencyViewSchema),
  relevantChanges: z.array(relevantChangeSchema),
  decisions: z.array(decisionViewSchema),
  pendingConfirmations: z.array(decisionViewSchema),
  updatesPending: z.array(z.string()).optional(),
  elsewhere: z.array(z.looseObject({ line: z.string(), lineName: z.string(), claims: z.number().int(), dependencies: z.number().int(), updatesFrom: z.array(z.looseObject({ line: z.string(), lineName: z.string() })) })).optional(),
  notRead: z.number().int().min(1).optional(),
});
