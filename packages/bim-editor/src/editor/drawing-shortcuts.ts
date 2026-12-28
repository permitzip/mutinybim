import { useEffect, useRef } from 'react'
import { CHORD_MS } from './create-similar'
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
const reserved = new Set(['TR', 'AL', 'CC', 'CS', 'RW', 'RF', 'T', 'M', 'C', 'A', 'R'])
const names = new Map<string, Action>([
  ['detail line', 'line'], ['detail lines', 'line'], ['text', 'text'], ['text note', 'text'],
  ['tag by category', 'tag'], ['tag all not tagged', 'tagAll'], ['tag all', 'tagAll'],
])
const storageKey = 'mutinybim.drawingShortcuts.v1'

export function available(key: string) {
  return /^[A-Z]{1,2}$/.test(key) && !reserved.has(key) && !key.startsWith('M')
}

export function loadAliases(userId: string): Aliases {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey + ':' + userId) ?? '{}')
    return Object.fromEntries(Object.entries(data).filter(([key, value]) =>
      available(key) && typeof value === 'string' && Object.hasOwn(labels, value))) as Aliases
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

export function useDrawingShortcuts(scope: string | null, aliases: Aliases, run: (action: Action) => boolean) {
  const latest = useRef(run)
  useEffect(() => { latest.current = run })
  useEffect(() => {
    if (!scope) return
    if (!Object.keys(aliases).length) return
    let prefix = ''
    let time = 0
    const reset = () => { prefix = '' }
    const onKey = (e: KeyboardEvent) => {
      const previous = prefix
      reset()
      if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
          typingInField(e.target) || document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      if (!/^[a-z]$/i.test(e.key)) return
      const key = e.key.toUpperCase()
      const pair = previous && e.timeStamp - time <= CHORD_MS && aliases[previous + key]
      const action = pair || aliases[key]
      if (action && latest.current(action)) {
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
      prefix = key
      time = e.timeStamp
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', reset, true)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', reset, true)
      window.removeEventListener('blur', reset)
    }
  }, [scope, aliases])
}
