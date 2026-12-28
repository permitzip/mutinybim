import { useEffect, useRef } from 'react'
import { CHORD_CONSUMED } from './input/chord-consumed'
import { CHORD_MS } from './create-similar'
import { keyOwnedByPicker } from './input/key-owned-by-picker'
import { typingInField } from './input/typing-in-field'

export const labels = { line: 'Detail line', text: 'Text', tag: 'Tag', tagAll: 'Tag all',
  dimension: 'Dimension', rect: 'Rectangle', circle: 'Circle', arc: 'Arc', polyline: 'Lines (chain)',
  polygon: 'Polygon', spline: 'Spline', cloud: 'Revision cloud', keynote: 'Keynote' }
export type Action = keyof typeof labels
export type Aliases = Record<string, Action>
const commandIds = new Map<string, Action>([
  ['ID_OBJECTS_TEXT_NOTE', 'text'], ['ID_OBJECTS_DETAIL_CURVES', 'line'],
  ['ID_BUTTON_TAG', 'tag'], ['ID_BUTTON_TAG_ALL', 'tagAll'],
])
const reservedPairs = new Set(['TR', 'AL', 'CC', 'CS', 'RW', 'RF'])
// Fit, Marker and Highlighter act on the first letter. Text can wait for a second key.
const reservedSingles = new Set(['T', 'C', 'A', 'R'])
const names = new Map<string, Action>([
  ['detail line', 'line'], ['detail lines', 'line'], ['text', 'text'], ['text note', 'text'],
  ['tag by category', 'tag'], ['tag all not tagged', 'tagAll'], ['tag all', 'tagAll'],
])
const storageKey = 'mutinybim.drawingShortcuts.v1'

export function available(key: string) {
  return /^[A-Z]{1,2}$/.test(key) && !reservedSingles.has(key) && !reservedPairs.has(key) && !/^[FMH]/.test(key)
}

export function overlaps(key: string, aliases: Aliases) {
  return Object.keys(aliases).some(other => key.startsWith(other) || other.startsWith(key))
}

function isAction(value: unknown): value is Action {
  return typeof value === 'string' && Object.hasOwn(labels, value)
}

export function loadAliases(userId: string): Aliases {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(storageKey + ':' + userId) ?? '{}')
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    const aliases: Aliases = {}
    for (const [key, value] of Object.entries(data)) {
      if (!available(key) || !isAction(value)) continue
      // Never activate ambiguous assignments that the preferences dialog would reject.
      if (overlaps(key, aliases) || Object.values(aliases).includes(value)) return {}
      aliases[key] = value
    }
    return aliases
  } catch {
    return {}
  }
}

export function saveAliases(userId: string, aliases: Aliases) {
  localStorage.setItem(storageKey + ':' + userId, JSON.stringify(aliases))
}

export function previewXml(xml: string) {
  if (/<!DOCTYPE/i.test(xml)) throw new Error('Choose a shortcut file without a document type declaration.')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const items = doc.getElementsByTagName('ShortcutItem')
  if (!items.length || doc.querySelector('parsererror')) throw new Error('Choose a Revit keyboard shortcuts XML export.')
  const matches: Aliases = {}
  const seen = new Set<string>()
  let skipped = 0
  for (const item of Array.from(items)) {
    const action = commandIds.get(item.getAttribute('CommandId') ?? '') ?? names.get(item.getAttribute('CommandName')?.trim().toLowerCase() ?? '')
    for (const raw of (item.getAttribute('Shortcuts') ?? '').split('#')) {
      const key = raw.trim().toUpperCase()
      if (!key) continue
      if (action && available(key) && !seen.has(key)) matches[key] = action
      else {
        if (matches[key]) {
          delete matches[key]
          skipped++
        }
        skipped++
      }
      seen.add(key)
    }
  }
  return { matches, skipped }
}

export function useDrawingShortcuts(scope: string | null, aliases: Aliases | undefined, run: (action: Action) => boolean) {
  const latest = useRef(run)
  useEffect(() => { latest.current = run })
  useEffect(() => {
    if (!scope || !aliases) return
    const waitForText = Object.keys(aliases).some(key => key.startsWith('T'))
    let prefix: { key: string; time: number; shifted: boolean } | undefined
    let timer: number | undefined
    const reset = () => {
      prefix = undefined
      window.clearTimeout(timer)
    }
    const blocked = (target: EventTarget | null) => typingInField(target) || keyOwnedByPicker(target) ||
      document.querySelector('[role="dialog"], [role="alertdialog"]') !== null
    const onKey = (e: KeyboardEvent) => {
      // Canvas chords ignore auto-repeat. Keep the original prefix and deadline.
      if (e.repeat) return
      const previous = prefix
      reset()
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey ||
          !/^[a-z]$/i.test(e.key) || blocked(e.target)) return

      const key = e.key.toUpperCase()
      const pair = previous && e.timeStamp - previous.time <= CHORD_MS ? previous.key + key : ''
      // Shifted letters can start canvas chords (e.g. Create Similar) but never personal ones.
      if (reservedPairs.has(pair)) return
      if (e.shiftKey) {
        prefix = { key, time: e.timeStamp, shifted: true }
        return
      }
      const action = (previous?.shifted ? undefined : aliases[pair]) ?? aliases[key]
      if (action) {
        if (latest.current(action)) {
          e.preventDefault()
          e.stopImmediatePropagation()
        }
        return
      }
      prefix = { key, time: e.timeStamp, shifted: false }
      if (key === 'T') {
        // Leave the first key visible to the existing TR listener.
        if (waitForText) {
          timer = window.setTimeout(() => {
            prefix = undefined
            if (!blocked(document.activeElement)) latest.current('text')
          }, CHORD_MS)
        } else if (latest.current('text')) e.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener(CHORD_CONSUMED, reset)
    window.addEventListener('pointerdown', reset, true)
    window.addEventListener('focusin', reset, true)
    window.addEventListener('blur', reset)
    return () => {
      reset()
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener(CHORD_CONSUMED, reset)
      window.removeEventListener('pointerdown', reset, true)
      window.removeEventListener('focusin', reset, true)
      window.removeEventListener('blur', reset)
    }
  }, [scope, aliases])
}
