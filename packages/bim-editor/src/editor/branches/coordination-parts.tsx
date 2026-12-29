'use client'

import { ArrowRight, Bot, User } from 'lucide-react'
import { bagFields, type ClaimViewItem, type CoordinationView, type DependencyViewItem, type PropertyDelta } from '@permitzip/bim-kernel'

/** What this person has to act on. A change to something the branch depends on counts once, as that dependency. */
export function needsYou(view: CoordinationView) {
  const dependencies = view.dependencies.filter((dep) => dep.status === 'changed' || dep.status === 'unverified')
  const ids = new Set(dependencies.map((dep) => dep.id))
  return {
    dependencies,
    updates: view.relevantChanges.filter((item) => item.unseen && (item.dependencyId === undefined || !ids.has(item.dependencyId))),
    decisions: view.pendingConfirmations.filter((decision) => decision.canConfirm),
  }
}

const NON_DISPLAY_UNITS = new Set(['none', 'dimensionless', 'unitless', 'count'])
const UNIT_SYMBOL_MAP: Readonly<Record<string, string>> = {
  a: 'A',
  v: 'V',
  w: 'W',
  kw: 'kW',
  kva: 'kVA',
  cfm: 'CFM',
  gpm: 'GPM',
  hp: 'HP',
  btuh: 'BTU/h',
  mbh: 'MBH',
  psi: 'psi',
  lb: 'lb',
  lbs: 'lb',
  kg: 'kg',
  mm: 'mm',
  in: 'in.',
  ft: 'ft',
}

function formatDeltaVal(v: unknown, unit?: string): string {
  const cleanUnit = unit?.trim()
  const lower = cleanUnit?.toLowerCase()
  const shownUnit = cleanUnit && lower && !NON_DISPLAY_UNITS.has(lower) ? (UNIT_SYMBOL_MAP[lower] ?? cleanUnit) : undefined
  if (v === undefined || v === null) return 'none'
  if (typeof v === 'number') {
    const num = Number.isInteger(v) ? v.toLocaleString('en-US') : Number(v.toFixed(2)).toLocaleString('en-US')
    return shownUnit ? `${num} ${shownUnit}` : num
  }
  if (typeof v === 'string') {
    if (v.startsWith('obj:')) return 'updated definition'
    return shownUnit ? `${v} ${shownUnit}` : v
  }
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  if (typeof v === 'object' && v !== null) {
    if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? '' : 's'}`
    if ('x' in v && 'y' in v) {
      const pt = v as { x: number; y: number; z?: unknown }
      const coords = typeof pt.z === 'number' ? `(${Math.round(pt.x)}, ${Math.round(pt.y)}, ${Math.round(pt.z)})` : `(${Math.round(pt.x)}, ${Math.round(pt.y)})`
      return `${coords}${shownUnit ? ` ${shownUnit}` : ''}`
    }
    const rec = v as Record<string, unknown>
    if (typeof rec.kind === 'string' && typeof rec.elementId === 'string') {
      const extras: string[] = []
      if (typeof rec.side === 'string') extras.push(rec.side)
      if (typeof rec.stationMm === 'number') extras.push(`${Math.round(rec.stationMm).toLocaleString('en-US')} mm`)
      return `${rec.kind} ${rec.elementId}${extras.length > 0 ? ` (${extras.join(', ')})` : ''}`
    }
    const parts: string[] = []
    for (const k of Object.keys(rec).sort().slice(0, 4)) {
      const item = rec[k]
      if (item === undefined || item === null) continue
      const text =
        typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean'
          ? String(item)
          : Array.isArray(item)
            ? `${item.length} items`
            : '…'
      parts.push(`${k}: ${text}`)
    }
    return parts.length > 0 ? parts.join(', ').slice(0, 64) : 'updated'
  }
  return JSON.stringify(v).slice(0, 64)
}

export function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const diffMin = Math.round((Date.now() - ts) / 60_000)
  if (diffMin < 1) return 'just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.round(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDays = Math.round(diffHr / 24)
  return `${diffDays}d ago`
}

export function DeltaPill({ delta, showElement = false }: { readonly delta: PropertyDelta; readonly showElement?: boolean }) {
  const baseLabel = delta.label ?? delta.field
  const elPrefix = showElement ? (delta.elementLabel ?? delta.elementId) : undefined
  const label = elPrefix && baseLabel.toLowerCase() !== elPrefix.toLowerCase() ? `${elPrefix} · ${baseLabel}` : baseLabel
  const isOpaqueShapeHash =
    typeof delta.previous === 'string' &&
    delta.previous.startsWith('obj:') &&
    typeof delta.next === 'string' &&
    delta.next.startsWith('obj:')
  if (isOpaqueShapeHash) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1 rounded-md border border-(--mutiny-border) bg-(--mutiny-subtle) px-2 py-0.5 text-xs tabular-nums">
        <span className="font-medium text-(--mutiny-text)">{label}:</span>
        <span className="font-semibold text-(--mutiny-text)">Geometry changed</span>
      </span>
    )
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1 rounded-md border border-(--mutiny-border) bg-(--mutiny-subtle) px-2 py-0.5 text-xs tabular-nums">
      <span className="font-medium text-(--mutiny-text)">{label}:</span>
      <span className="text-(--mutiny-muted) line-through">{formatDeltaVal(delta.previous, delta.previousUnit ?? delta.unit)}</span>
      <ArrowRight className="size-3 text-(--mutiny-muted)" aria-hidden />
      <span className="font-semibold text-(--mutiny-text)">{formatDeltaVal(delta.next, delta.unit)}</span>
    </span>
  )
}

export function ActorLabel({ actor }: { readonly actor: ClaimViewItem['actor'] }) {
  const isAgent = actor.kind === 'agent'
  const ownerText = isAgent && actor.personName ? `${actor.name} · for ${actor.personName}` : actor.personName ?? actor.name
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-xs text-(--mutiny-muted)">
      {isAgent ? <Bot className="size-3.5 shrink-0 text-(--mutiny-text)" aria-hidden /> : <User className="size-3.5 shrink-0" aria-hidden />}
      <span className="truncate">{ownerText}</span>
    </span>
  )
}

const FIELD_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  operating_weight: 'Operating weight',
  mca: 'MCA',
  mop: 'MOP',
  mocp: 'MOCP',
  supply_cfm: 'Supply airflow',
  return_cfm: 'Return airflow',
  exhaust_cfm: 'Exhaust airflow',
  outdoor_cfm: 'Outdoor airflow',
  airflow_cfm: 'Airflow',
  chw_loop: 'CHW loop',
  elevationmm: 'Elevation',
  widthmm: 'Width',
  heightmm: 'Height',
  depthmm: 'Depth',
  diametermm: 'Diameter',
  thicknessmm: 'Thickness',
  offsetmm: 'Offset',
  rotationdeg: 'Rotation',
  angledeg: 'Angle',
  areasqm: 'Area',
}

const FIELD_UNIT_OVERRIDES: Readonly<Record<string, string>> = {
  mca: 'A',
  mop: 'A',
  mocp: 'A',
  supply_cfm: 'CFM',
  return_cfm: 'CFM',
  exhaust_cfm: 'CFM',
  outdoor_cfm: 'CFM',
  airflow_cfm: 'CFM',
  elevationmm: 'mm',
  widthmm: 'mm',
  heightmm: 'mm',
  depthmm: 'mm',
  diametermm: 'mm',
  thicknessmm: 'mm',
  offsetmm: 'mm',
  rotationdeg: '°',
  angledeg: '°',
  areasqm: 'm²',
}

export function formatFieldLabel(raw: string): string {
  const shortKey = raw.includes('.') ? raw.slice(raw.indexOf('.') + 1) : raw
  const lower = shortKey.toLowerCase()
  const override = FIELD_LABEL_OVERRIDES[lower]
  if (override) return override
  const spaced = shortKey
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : shortKey
}

export function summarizeBaseline(
  baseline: DependencyViewItem['baseline'],
  fieldMeta?: DependencyViewItem['baselineFieldMeta'],
  limit = 6,
): string[] {
  if (!baseline) return []
  const entries = Object.entries(baseline)
  const multiElement = entries.length > 1
  const items: string[] = []
  const seen = new Set<string>()
  for (const [elId, bag] of entries) {
    for (const k of bagFields(bag)) {
      const v = bag[k]
      const meta = fieldMeta?.[elId]?.[k]
      const shortKey = k.includes('.') ? k.slice(k.indexOf('.') + 1) : k
      const label = meta?.label ?? formatFieldLabel(shortKey)
      const dedupeKey = multiElement ? `${elId}:${label}` : label
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      const fallbackUnit = typeof v === 'number' ? FIELD_UNIT_OVERRIDES[shortKey.toLowerCase()] : undefined
      const unit = meta?.unit ?? fallbackUnit
      const prefix = multiElement ? `${elId} · ${label}` : label
      items.push(`${prefix}: ${formatDeltaVal(v, unit)}`)
      if (items.length >= limit) return items
    }
  }
  return items
}
