/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS, asElementId, asRevision, executeCommand, organizationOf, type Command, type ModelState, type UnitSystem, type Wall } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { ManageGroupsDialog } from '../src/editor/organization/ManageGroupsDialog'

/** The spacing between a typical unit's copies is shown and typed in the model's units (#659). */
const run = (model: ModelState, command: Command): ModelState => {
  const result = executeCommand(model, command)
  if (!result.ok) throw new Error(result.error.message)
  return result.model
}
const wall: Wall = { kind: 'wall', id: asElementId('w1'), version: 1, authoredRev: {}, start: { x: 0, y: 0 }, end: { x: 3000, y: 0 }, thickness: 100, height: 3000, wallType: 'Test' }
function unitIn(unitSystem: UnitSystem, spacingMm?: { readonly x: number; readonly y: number }): ModelState {
  let m: ModelState = { modelId: 'm', revision: asRevision(0), elements: { [wall.id]: wall }, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem } }
  m = run(m, { type: 'create_group', groupId: 'grp-a', name: 'Unit A' })
  m = run(m, { type: 'assign_elements_to_group', groupId: 'grp-a', ids: [wall.id] })
  return spacingMm ? run(m, { type: 'set_group_typical', groupId: 'grp-a', array: { count: 4, columns: 2, spacingMm } }) : m
}
const dialog = (model: ModelState, submit: (c: Command, l?: string) => string | null) => (
  <MutinyThemeProvider colorScheme="light"><ManageGroupsDialog model={model} canEdit blockedReason="" submit={submit} onClose={() => {}} /></MutinyThemeProvider>
)
function open(model: ModelState) {
  const submit = jest.fn<string | null, [Command, string?]>(() => null)
  const { rerender } = render(dialog(model, submit))
  fireEvent.click(screen.getByTestId('typical-group-grp-a'))
  return { submit, show: (next: ModelState) => rerender(dialog(next, submit)) }
}
const boxes = () => [screen.getByTestId('typical-dx'), screen.getByTestId('typical-dy')] as const
const shown = () => boxes().map((b) => (b as HTMLInputElement).value.replace(/\s/g, ' '))
const type = (across: string, rows: string) => {
  const [dx, dy] = boxes()
  fireEvent.change(dx, { target: { value: across } })
  fireEvent.change(dy, { target: { value: rows } })
}
const apply = () => fireEvent.click(screen.getByTestId('typical-apply'))
const spacing = (x: number, y: number) => expect.objectContaining({ type: 'set_group_typical', array: expect.objectContaining({ spacingMm: { x: expect.closeTo(x, 6), y: expect.closeTo(y, 6) } }) })

it.each([['metric', ['12 000 mm', '-9 000 mm'], 12000, -9000], ['imperial', ["40'", "-30'"], 12192, -9144]] as const)('a new typical in a %s model starts at a spacing in its units', (units, text, x, y) => {
  const { submit } = open(unitIn(units))
  expect(shown()).toEqual(text)
  apply()
  expect(submit).toHaveBeenCalledWith(spacing(x, y), expect.anything())
})

it.each([
  ['metric', '10000', '-8000', 10000, -8000],
  ['metric', '10 m', '7.5 m', 10000, 7500],
  ['metric', "40'", "-30'", 12192, -9144],
  ['imperial', "12.5'", "-10'", 3810, -3048],
  // As it always read here: a bare number in this one dialog is inches in a feet-and-inch model.
  ['imperial', '40', '-30', 1016, -762],
] as const)('in a %s model %s across and %s between rows', (units, across, rows, x, y) => {
  const { submit } = open(unitIn(units))
  type(across, rows)
  apply()
  expect(submit).toHaveBeenCalledWith(spacing(x, y), expect.anything())
})

it.each([['metric', 'Type the spacing as a length, like 12000 or 12 m.'], ['imperial', "Type the spacing as a length, like 40' or 12.5'."]] as const)('says what to type in a %s model', (units, words) => {
  open(unitIn(units))
  type('wide', '0')
  expect(screen.getByTestId('typical-reason')).toHaveTextContent(words)
})

it('a saved spacing left as it was keeps its exact length in a metric model', () => {
  const model = unitIn('metric', { x: 12192.4, y: -9144.4 })
  const offsets = (m: ModelState) => organizationOf(m).groupById.get('grp-a')?.entry.typical?.copies.map((c) => c.offset)
  const { submit } = open(model)
  expect(shown()).toEqual(['12 192 mm', '-9 144 mm'])
  apply()
  // The save leaves out what nobody changed, so read the spacing back from the saved model.
  const [command] = submit.mock.calls[0] ?? []
  if (!command) throw new Error('nothing was saved')
  const copies = offsets(run(model, command))
  expect(copies).toEqual(offsets(model))
  expect(copies?.[0]?.x).toBeCloseTo(12192.4, 6)
})

it('keeps what a typed number means if the model’s units change while the dialog is open', () => {
  const { submit, show } = open(unitIn('metric'))
  type('10000', '-8000')
  show(unitIn('imperial'))
  apply()
  expect(submit).toHaveBeenCalledWith(spacing(10000, -8000), expect.anything())
})

// A typical whose copies aren't on a plain grid, at a spacing neither box can print in full.
const placed = (unitSystem: UnitSystem): ModelState => run(unitIn(unitSystem), {
  type: 'set_group_typical', groupId: 'grp-a', mark: '001',
  copies: [{ mark: '7B', offset: { x: 10000.4, y: 0 }, rotationDeg: 90 }, { mark: '7C', offset: { x: -21000, y: 500.3 }, rotationDeg: 0 }],
})
const edit = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe.each(['metric', 'imperial'] as const)('a saved typical opened in a %s model', (units) => {
  it('keeps its copies when only the label changes, even after a spacing is typed and put back', () => {
    const { submit } = open(placed(units))
    const [dx] = boxes()
    const was = (dx as HTMLInputElement).value
    fireEvent.change(dx, { target: { value: '7 m' } })
    fireEvent.change(dx, { target: { value: was } })
    edit('Each one is a', 'Suite')
    apply()
    expect(submit).toHaveBeenCalledWith({ type: 'set_group_typical', groupId: 'grp-a', label: 'Suite' }, expect.anything())
  })

  it('keeps each copy’s place when a new mark renumbers them', () => {
    const { submit } = open(placed(units))
    edit('This one’s mark', '101')
    apply()
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ mark: '101', copies: [
      { mark: '102', offset: { x: 10000.4, y: 0 }, rotationDeg: 90 },
      { mark: '103', offset: { x: -21000, y: 500.3 }, rotationDeg: 0 },
    ] }), expect.anything())
  })

  it('lays the copies out again at the exact spacing when the count changes', () => {
    const { submit } = open(unitIn(units, { x: 12192.4, y: -9144.4 }))
    edit('How many in all', '6')
    apply()
    expect(submit).toHaveBeenCalledWith(spacing(12192.4, -9144.4), expect.anything())
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ array: expect.objectContaining({ count: 6, columns: 2 }) }), expect.anything())
  })
})
