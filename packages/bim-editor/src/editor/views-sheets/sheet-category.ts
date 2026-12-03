import { disciplineLabel, listDisciplines } from '@permitzip/bim-kernel'

/** Select value for a sheet with no discipline. The kernel stores that as an absent field (`null` on edit). */
export const SHEET_DISCIPLINE_NONE = '__none__'

/**
 * The word a view or sheet discipline shows in the browser.
 * Architecture and structure keep the headings the sidebar already uses;
 * every registered discipline uses its registry label (`disciplineLabel`),
 * and an id this model does not know is read from its own words.
 */
export function disciplineDisplayLabel(raw: string | undefined): string {
  const d = raw?.trim().toLowerCase()
  if (!d) return 'Coordination / All'
  if (d === 'architecture' || d === 'architectural') return 'Architectural'
  if (d === 'structure') return 'Structural'
  return disciplineLabel(d)
}

/** Sheets sidebar heading: a browser group wins, then the discipline, then Other. */
export function sheetGroupLabel(group: string | undefined, discipline: string | undefined): string {
  const heading = group?.trim()
  if (heading) return heading
  const d = discipline?.trim()
  if (!d) return 'Other'
  return disciplineDisplayLabel(d)
}

/** Standard sheet-number prefixes, longest first so ED is electrical and not just E. */
const SHEET_NUMBER_PREFIXES: readonly { readonly prefix: string; readonly discipline: string }[] = [
  { prefix: 'ED', discipline: 'electrical' },
  { prefix: 'MD', discipline: 'mechanical' },
  { prefix: 'PD', discipline: 'plumbing' },
  { prefix: 'FP', discipline: 'fire_protection' },
  { prefix: 'AD', discipline: 'architecture' },
  { prefix: 'E', discipline: 'electrical' },
  { prefix: 'M', discipline: 'mechanical' },
  { prefix: 'P', discipline: 'plumbing' },
  { prefix: 'A', discipline: 'architecture' },
  { prefix: 'S', discipline: 'structure' },
]

/** Discipline implied by a sheet number (`E-101`, `ED1.0`, `FP-201`). Null when the prefix is not a standard one. */
export function suggestSheetDiscipline(number: string): string | null {
  const letters = number.trim().toUpperCase().match(/^[A-Z]+/)?.[0]
  if (!letters) return null
  return SHEET_NUMBER_PREFIXES.find((row) => letters === row.prefix || letters.startsWith(row.prefix))?.discipline ?? null
}

export interface SheetDisciplineChoice {
  readonly value: string
  readonly label: string
}

function choiceLabel(row: { readonly id: string; readonly parent?: string }): string {
  const own = disciplineDisplayLabel(row.id)
  return row.parent ? `${disciplineDisplayLabel(row.parent)} › ${own}` : own
}

/**
 * Disciplines a person can put a sheet under. Same list as a new view
 * (registered rows except documentation and general), plus architecture and
 * structure when this model has not registered them, plus any id already
 * stored on the sheet so editing it still shows the current category.
 */
export function sheetDisciplineChoices(extraIds: readonly string[] = []): readonly SheetDisciplineChoice[] {
  const registered = listDisciplines().filter((d) => d.id !== 'documentation' && d.id !== 'general')
  const seen = new Set<string>()
  const options: SheetDisciplineChoice[] = []
  const push = (id: string, label?: string) => {
    const value = id.trim()
    if (!value || value === SHEET_DISCIPLINE_NONE || seen.has(value)) return
    seen.add(value)
    options.push({ value, label: label ?? disciplineDisplayLabel(value) })
  }
  for (const id of ['architecture', 'structure']) {
    if (!registered.some((d) => d.id === id)) push(id)
  }
  for (const row of registered) push(row.id, choiceLabel(row))
  for (const id of extraIds) push(id)
  return options
}

/**
 * Fields the sheet dialog adds to a kernel command.
 * `create_sheet` takes `string | undefined` (omit a blank). `set_sheet_properties` takes `null` to clear.
 */
export function sheetCategoryCommandFields(
  input: { readonly discipline: string | null; readonly group: string | null },
  mode: 'create',
): { discipline?: string; group?: string }
export function sheetCategoryCommandFields(
  input: { readonly discipline: string | null; readonly group: string | null },
  mode: 'edit',
): { discipline: string | null; group: string | null }
export function sheetCategoryCommandFields(
  input: { readonly discipline: string | null; readonly group: string | null },
  mode: 'create' | 'edit',
): { discipline?: string | null; group?: string | null } {
  if (mode === 'edit') return { discipline: input.discipline, group: input.group }
  return {
    ...(input.discipline ? { discipline: input.discipline } : {}),
    ...(input.group ? { group: input.group } : {}),
  }
}
