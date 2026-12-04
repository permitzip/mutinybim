import {
  asRevision, federationAt, FederationError, readModelSettings,
  type FederationFrame, type FederationFrameMode, type FederationMilestone,
  type FederationTimelineRow, type ModelState,
} from '@permitzip/bim-kernel'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** Snapshot parsing is deliberately limited to the native file, not a local server store or URL. */
export function readPlaybackSnapshot(bytes: Uint8Array): ModelState {
  const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (!isRecord(raw) || typeof raw.modelId !== 'string' || typeof raw.revision !== 'number'
    || !Number.isSafeInteger(raw.revision) || raw.revision < 0
    || !isRecord(raw.elements) || !isRecord(raw.settings) || !Array.isArray(raw.connections)) {
    throw new FederationError('Choose a native .model.json snapshot, not a saved server, IFC, or schedule file.')
  }
  return { ...(raw as unknown as ModelState), revision: asRevision(raw.revision), settings: readModelSettings(raw.settings) }
}

export function federationPlaybackDates(milestone: FederationMilestone): readonly string[] {
  return [...new Set([milestone.plan.reviewedOn,
    ...milestone.plan.activities.flatMap((activity) => [activity.start, activity.finish]),
    ...milestone.plan.observations.map((observation) => observation.date),
  ])].sort()
}

const allowed = (row: FederationTimelineRow, mode: FederationFrameMode) => mode === 'coordination'
  || (mode === 'planned' && (row.planned === 'planned-in-progress' || row.planned === 'planned-complete'))
  || (mode === 'observed' && (row.observed === 'in-progress' || row.observed === 'complete'))

/** Playback rerenders the pinned mesh, never recalculates geometry or changes observations. */
export function selectPlaybackFrame(base: FederationFrame, milestone: FederationMilestone, asOf: string, mode: FederationFrameMode) {
  if (base.milestoneSha256 !== milestone.sha256 || base.mode !== 'coordination') throw new FederationError('Use the exact base coordination frame for this milestone.')
  const geometryByMember = new Map(base.rows.map((row) => [row.member.id, row]))
  const nodeIds = new Set<string>()
  const rows = federationAt(milestone, asOf).map((row) => {
    const geometry = geometryByMember.get(row.member.id)!
    const selected = allowed(row, mode)
    if (selected) for (const id of geometry.nodeIds) nodeIds.add(id)
    return { ...row, geometry: selected ? geometry.geometry : 'outside-date-filter' as const }
  })
  return { rows, nodeIds }
}
