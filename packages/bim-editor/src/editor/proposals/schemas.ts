import { z } from 'zod'
import type { BimElement, ElementRecordDiff } from '@permitzip/bim-kernel'
import type { QueuedAgentProposal } from './use-agent-proposal-queue'

/** What the review queue's answer must hold before a proposal is counted, listed or drawn. */

const id = z.string().regex(/\S/)
const ids = z.array(z.string())
const revision = z.number().int().nonnegative()
const count = z.number().int().nonnegative()

/** The element as it was or will be, or null where it doesn't exist. Its trade's own fields aren't looked into. */
const snapshots = z.record(z.string(), z.custom<BimElement | null>((v) => v === null || z.looseObject({ id, kind: id }).safeParse(v).success, 'not an element'))

function rows(status: ElementRecordDiff['status']) {
  return z.array(z.looseObject({
    id,
    kind: z.string(),
    label: z.string(),
    status: z.literal(status),
    fields: z.array(z.looseObject({ path: z.string(), before: z.string(), after: z.string() })),
  }))
}

const proposalSchema: z.ZodType<QueuedAgentProposal> = z.looseObject({
  id,
  title: z.string(),
  summary: z.string(),
  agent: z.string(),
  modelId: id,
  baseRevision: revision,
  currentRevision: revision,
  stale: z.boolean(),
  rebaseStatus: z.enum(['clean', 'rebased', 'conflict']).optional(),
  diffBasis: z.enum(['head', 'base']).optional(),
  conflicts: z.array(z.looseObject({
    stepIndex: count,
    commandType: z.string(),
    code: z.string(),
    message: z.string(),
    elementIds: ids,
    blockingDeterminationIds: ids,
    canResolveWithOverride: z.boolean(),
    fieldConflicts: z.array(z.looseObject({ path: z.string(), base: z.unknown(), ours: z.unknown(), theirs: z.unknown() })),
  })).optional(),
  canAutoRebaseWithOverrides: z.boolean().optional(),
  blockingDeterminationIds: ids.optional(),
  createdAt: z.string(),
  status: z.enum(['pending', 'approved', 'returned', 'declined']),
  landedRevision: revision.optional(),
  feedback: z.looseObject({ note: z.string(), elementId: id.optional(), at: z.string() }).optional(),
  stepCount: count,
  diff: z.looseObject({
    added: rows('added'),
    modified: rows('modified'),
    removed: rows('removed'),
    counts: z.looseObject({ added: count, modified: count, removed: count, total: count }),
    changedIds: ids,
    settingsChanged: z.boolean().optional(),
    connectionsChanged: z.boolean().optional(),
    connectionEndpointIds: ids.optional(),
  }),
  beforeElements: snapshots,
  afterElements: snapshots,
}).refine(drawsEveryChange, { path: ['diff'], message: 'the listed changes and their before and after records do not match' })

/** A change with no row or no record would be approved without anyone seeing it. */
function drawsEveryChange({ diff, beforeElements, afterElements }: Pick<QueuedAgentProposal, 'diff' | 'beforeElements' | 'afterElements'>): boolean {
  const { added, modified, removed, counts, changedIds } = diff
  if (counts.added !== added.length || counts.modified !== modified.length || counts.removed !== removed.length || counts.total !== changedIds.length) return false
  const listed = new Set([...added, ...modified, ...removed].map((row) => row.id))
  const shows = (records: Readonly<Record<string, BimElement | null>>, changed: string) => Object.hasOwn(records, changed) && (records[changed]?.id ?? changed) === changed
  return listed.size === changedIds.length && changedIds.every((changed) => listed.has(changed) && shows(beforeElements, changed) && shows(afterElements, changed))
}

export const proposalQueueSchema = z.looseObject({ proposals: z.array(proposalSchema) })
