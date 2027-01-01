/** @jest-environment jsdom */
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS, asElementId, asRevision, type Command, type DrawingUnderlay, type Level, type ModelState, type UnitSystem } from '@permitzip/bim-kernel'
import { MutinyThemeProvider, useMutinyPortalContainer } from '@permitzip/bim-ui'
import type { ReactNode } from 'react'
import { CeilingToolBar } from '../src/editor/ceilings/CeilingToolBar'
import { ceilingSettingsIn, heightAtCursorText, parseCeilingSettings, startingCeilingSettings, type CeilingToolSettings } from '../src/editor/ceilings/ceiling-tool'
import { useCeilingTool } from '../src/editor/ceilings/use-ceiling-tool'
import { QuantityHandoffButton } from '../src/editor/schedules/QuantityHandoff'
import { CalibrateUnderlayDialog, distanceMm } from '../src/editor/spaces/CalibrateUnderlayDialog'
import { useSpacesTool } from '../src/editor/spaces/use-spaces-tool'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { PortalContainerProvider } from '../src/ui/overlay-boundary'

/**
 * A bare number typed as a length is in the model's units (#659): 5000 in a
 * metric model is 5 m, not 5000 feet. Every metric row has a feet-and-inch
 * control that reads as it always did.
 */

const host = createLocalEditorHost({ authorityUrl: 'ws://localhost:3095/sync' })
const digest = `sha256:${'b'.repeat(64)}`
const level: Level = { kind: 'level', id: asElementId('L1'), version: 1, authoredRev: {}, name: 'Level 1', elevationMm: 0 }
const underlay: DrawingUnderlay = {
  id: asElementId('plan-pdf'),
  kind: 'drawing_underlay',
  version: 1,
  authoredRev: {},
  levelId: level.id,
  source: { format: 'pdf', provider: 'example.synthetic', ref: 'plan', page: 1, name: 'Plan.pdf', sourceDigest: digest },
  calibration: { sourceOrigin: { x: 0, y: 0 }, modelOrigin: { x: 0, y: 0 }, mmPerUnit: 100, rotationDeg: 0, method: 'two_points' },
  vectors: { layers: [{ name: 'A' }], segments: [[0, 0, 400, 0, 0], [400, 0, 400, 300, 0]], texts: [], bounds: { minX: 0, minY: 0, maxX: 400, maxY: 300 } },
}
const verifiedPage = {
  value: { fileId: 'plan', name: 'Plan.pdf', format: 'pdf' as const, width: 400, height: 300, page: 1, pageCount: 1, imageUrl: 'data:image/png;base64,iVBORw0KGgo=', lineworkUrl: null },
  digest,
}
const modelIn = (unitSystem: UnitSystem): ModelState => ({ modelId: 'typed', revision: asRevision(1), elements: { [level.id]: level, [underlay.id]: underlay }, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem } })

function Host({ children }: { readonly children: ReactNode }) {
  const container = useMutinyPortalContainer()
  return <PortalContainerProvider container={container}><EditorHostProvider host={host}>{children}</EditorHostProvider></PortalContainerProvider>
}
const Shell = ({ children }: { readonly children: ReactNode }) => <MutinyThemeProvider colorScheme="light"><Host>{children}</Host></MutinyThemeProvider>

const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } })
const openTab = (tab: HTMLElement) => { fireEvent.mouseDown(tab); fireEvent.click(tab) }
function clickAt(img: HTMLElement, u: number, v: number) {
  Object.defineProperty(img, 'getBoundingClientRect', { configurable: true, value: () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
  fireEvent.click(img, { clientX: u * 800, clientY: v * 600 })
}

const dialog = (units: UnitSystem, submit: (c: Command, l: string) => string | null, open = true) => (
  <Shell>
    <CalibrateUnderlayDialog open={open} onOpenChange={jest.fn()} projectId="demo" underlay={underlay} modelAt={{ x: 0, y: 0 }} units={units} submit={submit} verifiedPage={verifiedPage} />
  </Shell>
)
const sent = (submit: jest.Mock): Command => (submit.mock.calls as unknown as [Command, string][])[0]![0]

describe('the distance typed to set a drawing’s scale', () => {
  it.each([
    ['5000', 'metric', 5000],
    ['5 000', 'metric', 5000],
    ['7.3 m', 'metric', 7300],
    [`24'-0"`, 'metric', 7315.2],
    ['24', 'imperial', 7315.2],
    [`24'-0"`, 'imperial', 7315.2],
    ['5000 mm', 'imperial', 5000],
  ] as const)('%s in a model in %s is %d mm', (text, units, mm) => {
    expect(distanceMm(text, units)).toBeCloseTo(mm, 6)
  })

  it('says what to type in the model’s units', () => {
    expect(distanceMm('', 'metric')).toBe('Type the real distance between the two points, such as 7300 or 7.3 m.')
    expect(distanceMm('wide', 'metric')).toBe('"wide" isn\'t a length this can read. Try 7300 or 7.3 m.')
    expect(distanceMm('0', 'metric')).toBe('The distance has to be more than zero.')
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(distanceMm('', 'imperial')).toBe('Type the real distance between the two points, such as 24\'-0".')
    expect(distanceMm('wide', 'imperial')).toBe('"wide" isn\'t a length this can read. Try 24\'-0" or 7.3 m.')
  })

  it.each([['metric', '5000', 5000], ['imperial', '20', 6096]] as const)('two points in a %s model: %s saves %d mm', (units, typed, mm) => {
    const submit = jest.fn(() => null)
    render(dialog(units, submit))
    const page = screen.getByTestId('calibrate-page')
    clickAt(page, 0, 0.5)
    clickAt(page, 0.5, 0.5)
    expect(screen.getByTestId('calibrate-distance')).toHaveAttribute('placeholder', units === 'metric' ? '7300 or 7.3 m' : `24'-0"`)
    type(screen.getByTestId('calibrate-distance'), typed)
    fireEvent.click(screen.getByTestId('calibrate-save'))
    expect(sent(submit)).toMatchObject({ type: 'calibrate_underlay', calibration: { method: 'two_points', distanceMm: expect.closeTo(mm, 6) } })
  })

  it.each([['metric', '10000', '10400', 10000, 10400], ['imperial', '10', '11', 3048, 3352.8]] as const)('a stretched scan in a %s model reads both boxes', (units, x, y, xMm, yMm) => {
    const submit = jest.fn(() => null)
    render(dialog(units, submit))
    openTab(screen.getByTestId('calibrate-tab-stretched'))
    const page = screen.getByTestId('calibrate-stretched-page')
    clickAt(page, 0, 1)
    clickAt(page, 0.25, 1)
    clickAt(page, 0, 1)
    clickAt(page, 0, 2 / 3)
    type(screen.getByTestId('calibrate-distance-x'), x)
    type(screen.getByTestId('calibrate-distance-y'), y)
    fireEvent.click(screen.getByTestId('calibrate-save'))
    expect(sent(submit)).toMatchObject({ calibration: { distanceMm: expect.closeTo(xMm, 6), calibrationY: { distanceMm: expect.closeTo(yMm, 6) } } })
  })

  it.each([['metric', '1:100', '1:100'], ['imperial', `1/8" = 1'-0"`, '1/8" = 1\'-0" or 1:100']] as const)('the printed scale in a %s model starts as it would be printed', (units, start, example) => {
    render(dialog(units, jest.fn(() => null)))
    openTab(screen.getByRole('tab', { name: 'Printed scale' }))
    expect(screen.getByTestId('calibrate-scale')).toHaveValue(start)
    type(screen.getByTestId('calibrate-scale'), 'big')
    expect(screen.getAllByText(`Write the scale as printed, such as ${example}.`).length).toBeGreaterThan(0)
  })

  it('keeps what a typed number means if the model’s units change while the dialog is open', () => {
    const submit = jest.fn(() => null)
    const { rerender } = render(dialog('imperial', submit))
    const page = screen.getByTestId('calibrate-page')
    clickAt(page, 0, 0.5)
    clickAt(page, 0.5, 0.5)
    type(screen.getByTestId('calibrate-distance'), '20')
    rerender(dialog('metric', submit))
    fireEvent.click(screen.getByTestId('calibrate-save'))
    expect(sent(submit)).toMatchObject({ calibration: { distanceMm: expect.closeTo(6096, 6) } })
    // Opened again, it reads in the model's units now.
    rerender(dialog('metric', submit, false))
    rerender(dialog('metric', submit))
    expect(screen.getByTestId('calibrate-distance')).toHaveAttribute('placeholder', '7300 or 7.3 m')
  })

  it.each([['metric', '1000', 1000], ['imperial', '4', 1219.2]] as const)('a scale region on the takeoff page of a %s model: %s saves %d mm', async (units, typed, mm) => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const submit = jest.fn(() => null)
    render(<Shell><QuantityHandoffButton projectId="demo" model={modelIn(units)} submit={submit} editBlocked={null} /></Shell>)
    fireEvent.click(screen.getByRole('button', { name: 'Quantity handoff' }))
    fireEvent.click(await screen.findByRole('button', { name: 'PDF measurements' }))
    fireEvent.click(await screen.findByTestId('reference-toggle-region-form'))
    for (const [label, value] of [['Region name', 'Detail'], ['Region min X', '10'], ['Region min Y', '10'], ['Region max X', '200'], ['Region max Y', '200'], ['Region X point A x', '20'], ['Region X point A y', '20'], ['Region X point B x', '70'], ['Region X point B y', '20'], ['Region X real distance', typed]] as const) type(screen.getByLabelText(label), value)
    await act(async () => { fireEvent.click(screen.getByTestId('save-scale-region')) })
    expect(sent(submit)).toMatchObject({ type: 'calibrate_reference_region', distanceMm: expect.closeTo(mm, 6) })
    // The same page's own Change scale dialog.
    fireEvent.click(screen.getByTestId('reference-change-scale'))
    expect(await screen.findByTestId('calibrate-distance')).toHaveAttribute('placeholder', units === 'metric' ? '7300 or 7.3 m' : `24'-0"`)
  })

  it.each(['metric', 'imperial'] as const)('the Spaces panel’s Set scale follows a %s model', async (units) => {
    // A PDF from the host: one with its lines in the model has no page to open here.
    const { vectors: _lines, ...pdf } = underlay
    const model = { ...modelIn(units), elements: { [level.id]: level, [pdf.id]: pdf } }
    function Panel() {
      const tool = useSpacesTool({ projectId: 'demo', model, levelId: level.id, levelName: 'Level 1', submit: () => null, planCentre: { x: 0, y: 0 } })
      return <><button type="button" onClick={() => tool.panel.onCalibrate(underlay.id)}>open</button>{tool.dialogs}</>
    }
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<Shell><Panel /></Shell>)
    fireEvent.click(screen.getByRole('button', { name: 'open' }))
    expect(await screen.findByTestId('calibrate-distance')).toHaveAttribute('placeholder', units === 'metric' ? '7300 or 7.3 m' : `24'-0"`)
  })
})

describe('the height typed in the Ceiling tool', () => {
  const settings = (units: UnitSystem, height: string, patch: Partial<CeilingToolSettings> = {}): CeilingToolSettings => ({ ...startingCeilingSettings(units), height, ...patch })
  const heightOf = (s: CeilingToolSettings): number | string => { const p = parseCeilingSettings(s); return p.ok ? p.heightMm : p.message }

  it.each([
    ['metric', '2743', 2743], ['metric', '2 743', 2743], ['metric', '2.7 m', 2700], ['metric', `9'`, 2743],
    ['imperial', '9', 2743], ['imperial', `9'6"`, 2896], ['imperial', '9.5', 2896], ['imperial', '2743 mm', 2743],
  ] as const)('in a %s model %s is %d mm', (units, height, mm) => {
    expect(heightOf(settings(units, height))).toBe(mm)
  })

  it.each(['metric', 'imperial'] as const)('rounds a half millimetre consistently across length suffixes in %s', (units) => {
    for (const text of ['2.3145 m', '231.45 cm', '2314.5 mm']) {
      const typed = settings(units, text, { heightEdited: true })
      expect(heightOf(typed)).toBe(2315)
      expect(heightOf(ceilingSettingsIn(typed, units === 'metric' ? 'imperial' : 'metric'))).toBe(2315)
    }
    expect(heightOf(settings(units, '2.4395 m'))).toBe(2440)
    expect(heightOf(settings(units, '2.3144999 m'))).toBe(2314)
  })

  it('starts at a real ceiling height, and says what to type', () => {
    expect(heightOf(startingCeilingSettings('metric'))).toBe(2700)
    expect(startingCeilingSettings('imperial')).toEqual({ how: 'outline', form: 'flat', units: 'imperial', height: '9', rise: '3', towardDeg: '90' })
    for (const bad of ['', '0', '-2700', '0.2', 'tall']) expect(heightOf(settings('metric', bad))).toBe('Type the ceiling height above the floor in millimetres or metres, like 2700 or 2.7 m.')
    expect(heightOf(settings('imperial', 'tall'))).toBe("Type the ceiling height above the floor in feet, like 9 or 9'6\".")
  })

  it('keeps a typed height when the model’s units change', () => {
    expect(ceilingSettingsIn(settings('imperial', '10'), 'metric')).toMatchObject({ units: 'metric', height: '3048' })
    expect(heightOf(ceilingSettingsIn(settings('metric', '3000'), 'imperial'))).toBe(3000)
    expect(ceilingSettingsIn(settings('imperial', '9'), 'metric').height).toBe('2700')
    for (const bad of ['tall', '0.2', '', '0']) {
      expect(parseCeilingSettings(ceilingSettingsIn(settings('metric', bad), 'imperial')).ok).toBe(false)
    }
    expect(heightOf(ceilingSettingsIn(settings('metric', '2700.5'), 'imperial'))).toBe(2701)
    const same = settings('imperial', '10')
    expect(ceilingSettingsIn(same, 'imperial')).toBe(same)
  })

  it('keeps a height explicitly typed to match the metric default when changing to feet', () => {
    const onChange = jest.fn()
    const s = settings('metric', '2800')
    render(<Shell><CeilingToolBar settings={s} parsed={parseCeilingSettings(s)} onChange={onChange} last={null} onStop={jest.fn()} /></Shell>)
    type(screen.getByLabelText('Height above floor'), '2700')
    const next = ceilingSettingsIn(onChange.mock.calls[0]![0], 'imperial')
    expect(heightOf(next)).toBe(2700)
    expect(heightOf(ceilingSettingsIn(next, 'metric'))).toBe(2700)
    expect(heightOf(ceilingSettingsIn(settings('imperial', '9', { heightEdited: true }), 'metric'))).toBe(2743)
    expect(screen.getByRole('status')).toHaveTextContent('2800 mm. For metres type 2.7 m.')
  })

  it('shows the height at the cursor in the model’s units, and leaves the slope alone', () => {
    const at = (units: UnitSystem, height: string) => {
      const parsed = parseCeilingSettings(settings(units, height, { form: 'sloped', rise: '3', towardDeg: '0' }))
      expect(parsed).toMatchObject({ ok: true, slope: { directionDeg: 0, pitch: 0.25 } })
      return heightAtCursorText(parsed, { x: 0, y: 0 }, { x: 1000, y: 0 }, units)?.replace(/\s/g, ' ')
    }
    expect(at('metric', '2700')).toBe('2 950 mm')
    expect(at('imperial', '9')).toBe(`9'-9.75"`)
  })

  it('the tool takes its units from the model, even one that loads after it', () => {
    const openView = { viewType: 'ceiling_plan', props: { level: 'Level 1' } }
    const onStart = jest.fn()
    const { result, rerender } = renderHook(({ model }: { readonly model: ModelState | null }) => useCeilingTool({ model, openView, editBlocked: null, onStart }), { initialProps: { model: null as ModelState | null } })
    rerender({ model: modelIn('metric') })
    act(() => result.current.ribbon.run?.())
    expect(result.current.canvas).toMatchObject({ settings: { units: 'metric', height: '2700' }, parsed: { ok: true, heightMm: 2700 } })
    rerender({ model: modelIn('imperial') })
    expect(result.current.canvas).toMatchObject({ settings: { units: 'imperial', height: '9' }, parsed: { ok: true, heightMm: 2743 } })
  })

  it.each([['metric', '2743', 2743], ['imperial', '10', 3048]] as const)('typing in the bar on a %s model: %s draws at %d mm', async (units, height, mm) => {
    const seen: number[] = []
    function Tool() {
      const tool = useCeilingTool({ model: modelIn(units), openView: { viewType: 'ceiling_plan', props: { level: 'Level 1' } }, editBlocked: null, onStart: () => undefined })
      if (tool.canvas?.parsed.ok) seen.push(tool.canvas.parsed.heightMm)
      return <><button type="button" onClick={() => tool.ribbon.run?.()}>start</button>{tool.bar}</>
    }
    render(<Shell><Tool /></Shell>)
    fireEvent.click(screen.getByRole('button', { name: 'start' }))
    type(await screen.findByLabelText('Height above floor'), height)
    expect(seen.at(-1)).toBe(mm)
  })

  it.each([['metric', '2900'], ['imperial', `9'6"`]] as const)('the bar’s example in a %s model is %s', (units, example) => {
    const s = settings(units, '')
    render(<Shell><CeilingToolBar settings={s} parsed={parseCeilingSettings(s)} onChange={jest.fn()} last={null} onStop={jest.fn()} /></Shell>)
    expect(screen.getByLabelText('Height above floor')).toHaveAttribute('placeholder', example)
  })
})
