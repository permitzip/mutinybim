import LampCeiling from 'lucide-react/icons/lamp-ceiling'
import { containsPoint, planeHeightAt, spaceAt, spaceLabel, spaceOutlines, type CeilingSlope, type Command, type ElementId, type ModelState, type UnitSystem, type Vec2 } from '@permitzip/bim-kernel'
import { feetInches, MM_PER_FT } from '../placement'
import { parseLengthMm } from '../parse-feet'
import type { RibbonCommand } from '../ribbon/types'

/**
 * The ceiling plan's Ceiling tool, without React: what the person typed, read
 * into a height and a slope; the command a drawn outline or a clicked space
 * makes; and why the tool is off. Every write goes through the model's one
 * undoable edit path (`create_ceiling`, `make_ceiling_from_space_height`).
 */

export const CEILING_TOOL_FORMS = [
  { id: 'flat', label: 'Flat' },
  { id: 'sloped', label: 'Sloped' },
  { id: 'cloud', label: 'Cloud' },
  { id: 'soffit', label: 'Soffit' },
  { id: 'open_to_structure', label: 'Open to structure' },
] as const

export type CeilingToolForm = (typeof CEILING_TOOL_FORMS)[number]['id']

/** How the tool makes a ceiling: draw its outline, or click a space to fill it. */
export type CeilingToolHow = 'outline' | 'space'

/** What the person typed in the tool bar, as typed. */
export interface CeilingToolSettings {
  readonly how: CeilingToolHow
  readonly form: CeilingToolForm
  /** The units the height was typed in: a bare number is feet, or millimetres in a metric model. */
  readonly units: UnitSystem
  /** Height above the floor, as typed (`9`, `9'6"`; `2700`, `2.7 m` in a metric model). */
  readonly height: string
  /** An explicit height can equal the tool's starting value. */
  readonly heightEdited?: true
  /** Rise in inches per 12 of run, for a sloped or tilted ceiling. */
  readonly rise: string
  /** Direction it rises toward, degrees counter-clockwise from east (0 east, 90 north). */
  readonly towardDeg: string
}

const START_HEIGHT: Record<UnitSystem, string> = { imperial: '9', metric: '2700' }

/** What the tool starts with, its height in the model's units. */
export function startingCeilingSettings(units: UnitSystem): CeilingToolSettings {
  return { how: 'outline', form: 'flat', units, height: START_HEIGHT[units], rise: '3', towardDeg: '90' }
}

/** The same rounding rule for placement and a mid-edit change of display units. */
function placedHeight(s: CeilingToolSettings): number | null {
  const mm = parseLengthMm(s.height, s.units)
  if (mm === null || !Number.isFinite(mm) || mm <= 0) return null
  // Converting metres to mm can put a half millimetre just below the rounding threshold.
  const rounded = Math.round(mm + Math.min(2 * mm * Number.EPSILON, 1e-7))
  return rounded > 0 ? rounded : null
}

/** Untouched defaults follow the model. A typed height keeps the same elevation, and an incomplete edit must still block placement. */
export function ceilingSettingsIn(s: CeilingToolSettings, units: UnitSystem): CeilingToolSettings {
  if (s.units === units) return s
  if (!s.heightEdited && s.height.trim() === START_HEIGHT[s.units]) return { ...s, units, height: START_HEIGHT[units] }
  const mm = placedHeight(s)
  if (mm === null) return { ...s, units, height: '' }
  return { ...s, units, height: String(units === 'metric' ? mm : Math.round((mm / MM_PER_FT) * 1e4) / 1e4), heightEdited: true }
}

/** Forms whose plane may slope (the kernel refuses a slope on the others). */
export function formSlopes(form: CeilingToolForm): boolean {
  return form === 'sloped' || form === 'cloud'
}

/** Forms that show their height at the cursor while drawing. */
export function showsHeightAtCursor(form: CeilingToolForm): boolean {
  return form === 'sloped' || form === 'cloud'
}

export type ParsedCeilingSettings =
  | { readonly ok: true; readonly heightMm: number; readonly slope: CeilingSlope | null }
  | { readonly ok: false; readonly message: string }

/** The typed values as a height and a slope, or what to fix in words. A cloud slopes only when a rise is typed; a sloped ceiling must have one. */
export function parseCeilingSettings(s: CeilingToolSettings): ParsedCeilingSettings {
  const heightMm = placedHeight(s)
  if (heightMm === null) {
    return { ok: false, message: s.units === 'metric' ? 'Type the ceiling height above the floor in millimetres or metres, like 2700 or 2.7 m.' : "Type the ceiling height above the floor in feet, like 9 or 9'6\"." }
  }
  if (!formSlopes(s.form)) return { ok: true, heightMm, slope: null }
  const riseText = s.rise.trim()
  if (riseText === '' && s.form === 'cloud') return { ok: true, heightMm, slope: null }
  const rise = Number(riseText)
  if (!Number.isFinite(rise) || rise === 0) {
    return { ok: false, message: s.form === 'sloped' ? 'A sloped ceiling needs its rise in inches per foot of run, like 3 (3 in 12). Choose Flat for no slope.' : 'Type the cloud’s rise in inches per 12, like 2, or clear it for a level cloud.' }
  }
  const toward = Number(s.towardDeg.trim() === '' ? '0' : s.towardDeg)
  if (!Number.isFinite(toward)) return { ok: false, message: 'Type which way it rises as degrees: 0 east, 90 north, 180 west, 270 south.' }
  return { ok: true, heightMm, slope: { directionDeg: toward, pitch: rise / 12 } }
}

/** The height at the cursor while drawing, in words (`9'-6"`, or `2 900 mm` in a metric model): the first corner is where the typed height is. */
export function heightAtCursorText(parsed: ParsedCeilingSettings, firstCorner: Vec2 | undefined, cursor: Vec2, units: UnitSystem): string | null {
  if (!parsed.ok) return null
  return feetInches(planeHeightAt(parsed.heightMm, firstCorner ?? cursor, parsed.slope, cursor), units)
}

/** Why the Ceiling tool is off, in words; null when it can be used. */
export function ceilingToolReason(o: { readonly ceilingPlanOpen: boolean; readonly levelId: ElementId | null; readonly editBlocked: string | null }): string | null {
  if (!o.ceilingPlanOpen) return 'Open a ceiling plan to draw ceilings: Views › New › Ceiling plan, or open one from the Views and sheets panel.'
  if (!o.levelId) return 'This ceiling plan isn’t on a level yet. Choose its level in the view’s properties first.'
  return o.editBlocked
}

/** A drawn outline as one new ceiling at the typed height and slope (the height is at the first corner). */
export function outlineCeilingCommand(o: { readonly ceilingId: string; readonly levelId: ElementId; readonly outline: readonly Vec2[]; readonly form: CeilingToolForm; readonly parsed: Extract<ParsedCeilingSettings, { ok: true }>; readonly spaceId?: ElementId }): Command {
  const outline = o.outline.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
  const first = outline[0]
  return {
    type: 'create_ceiling',
    ceilings: [
      {
        ceilingId: o.ceilingId,
        levelId: o.levelId,
        ...(o.spaceId ? { spaceId: o.spaceId } : {}),
        outline,
        form: o.form,
        heightMm: o.parsed.heightMm,
        ...(o.parsed.slope && first ? { slope: o.parsed.slope, reference: first } : {}),
      },
    ],
  }
}

export type FillSpace = { readonly ok: true; readonly command: Command; readonly label: string; readonly spaceName: string } | { readonly ok: false; readonly message: string }

/** Clicking a space fills the part of it under the click (a space of several rooms fills one room) with a ceiling at the typed height. */
export function fillSpaceCommand(o: { readonly model: ModelState; readonly levelId: ElementId; readonly point: Vec2; readonly ceilingId: string; readonly form: CeilingToolForm; readonly parsed: Extract<ParsedCeilingSettings, { ok: true }> }): FillSpace {
  const space = spaceAt(o.model.elements, o.levelId, o.point)
  if (!space) return { ok: false, message: 'There’s no space here. Click inside a space, or choose Draw outline.' }
  const outline = spaceOutlines(o.model.elements, space).find((poly) => poly.length >= 3 && containsPoint(poly, o.point))
  if (!outline) return { ok: false, message: `${spaceLabel(space)} has no outline here to fill. Redraw it in the Spaces panel, or choose Draw outline.` }
  return { ok: true, command: outlineCeilingCommand({ ceilingId: o.ceilingId, levelId: o.levelId, outline, form: o.form, parsed: o.parsed, spaceId: space.id }), label: 'Fill space with a ceiling', spaceName: spaceLabel(space) }
}

/** The Model tab's Build › Ceiling command: on while the tool is, and greyed with the reason when no ceiling plan is open. */
export function ceilingRibbonCommand(o: { readonly active: boolean; readonly disabledReason: string | null; readonly toggle: () => void }): RibbonCommand {
  return {
    id: 'ceiling',
    label: 'Ceiling',
    icon: LampCeiling,
    description: 'Draw a ceiling on this ceiling plan (flat, sloped, a cloud, a soffit or open to structure), or click a space to fill it. Esc stops',
    keywords: ['ceiling', 'rcp', 'reflected ceiling', 'cloud', 'soffit', 'sloped ceiling', 'open to structure', 'ceiling height'],
    pressed: o.active,
    disabledReason: o.disabledReason,
    run: o.toggle,
    testId: 'ribbon-ceiling',
  }
}