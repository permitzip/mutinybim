import { act, fireEvent, render, screen } from '@testing-library/react'
import { asRevision, DEFAULT_SETTINGS, opaqueName, type ModelState } from '@permitzip/bim-kernel'
import type { WalkEdit } from '../src/editor/walk/use-wall-pull'
import { PresentedSlide, WalkDeckButton } from '../src/editor/walk/WalkDeck'

test('Walk pauses for slides, keeps the same scope after exploring, and releases navigation on Escape', () => {
  const model: ModelState = { modelId: 'deck', revision: asRevision(7), elements: {}, settings: DEFAULT_SETTINGS, connections: [] }
  const source = { model: () => model, selection: [], subscribe: () => () => {} }
  const viewer = {
    walkCanvasElement: () => null, pickNativeInWalk: () => null, walkNavigationPaused: () => false,
    setWalkNavigationPaused: jest.fn(), setWalkSelectedElement: jest.fn(),
  }
  render(<WalkDeckButton viewer={viewer} source={source} room={null} />)
  fireEvent.click(screen.getByText('Deck'))
  expect(viewer.setWalkNavigationPaused).toHaveBeenLastCalledWith(true)
  fireEvent.click(screen.getByText('Show project deck'))
  expect(screen.getByText('No matching slides')).toBeTruthy()
  fireEvent.click(screen.getByText('Explore 3D'))
  expect(viewer.setWalkNavigationPaused).toHaveBeenLastCalledWith(false)
  fireEvent.click(screen.getByText('Return to Deck'))
  expect(screen.getByLabelText('Deck scope')).toHaveProperty('value', 'project')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByLabelText('Walk deck')).toBeNull()
  expect(viewer.setWalkNavigationPaused).toHaveBeenLastCalledWith(false)
})

test('print copies preserve sources and treat slide markup as literal text', async () => {
  const { publishDeck, compareText } = await import('../src/editor/walk/DeckReview')
  const download = jest.spyOn(await import('../src/editor/download'), 'triggerBlobDownload').mockImplementation(() => {})
  try {
    publishDeck([{ title: '<script>work()</script>', text: '0 kW', source: 'M-01', number: 1, total: 1, revision: 42, id: 'basis', incomplete: false }])
    const blob = download.mock.calls[0]?.[0]
    if (!blob) throw new Error('Missing print copy')
    const html = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsText(blob)
    })
    expect(html).toContain('Revision 42')
    expect(html).toContain('M-01 · basis')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
    expect(compareText('Flow\n0 L/s', 'Flow\n20 L/s')).toBe('− 0 L/s\n+ 20 L/s')
  } finally {
    download.mockRestore()
  }
})

test('long reports share in bounded parts without dropping rows or splitting a character', async () => {
  const { meetingPages } = await import('../src/editor/walk/WalkDeck')
  const report = 'Results\n' + 'a'.repeat(3199) + '🌡' + 'z'.repeat(3500)
  const pages = meetingPages(report)
  expect(pages.join('')).toBe(report)
  expect(pages.every(part => part.length <= 3200)).toBe(true)
  expect(pages[2]?.startsWith('🌡')).toBe(true)
})

test('public design notes keep a refused draft and wait for the editor to confirm the record', async () => {
  const { DesignNote } = await import('../src/editor/walk/DeckReview')
  const saved = jest.fn()
  const edit = { submit: jest.fn<ReturnType<WalkEdit['submit']>, Parameters<WalkEdit['submit']>>()
    .mockReturnValueOnce('Permission changed').mockImplementation((_command, _label, settled) => { settled(null); return null }) }
  render(<DesignNote edit={edit} author="Lead" subjectId="rtu-1" onSaved={saved} />)
  fireEvent.click(screen.getByText('Add design intent'))
  fireEvent.change(screen.getByLabelText('Slide title'), { target: { value: 'Setback' } })
  fireEvent.change(screen.getByLabelText('Public design note'), { target: { value: 'Screen the rooftop unit.' } })
  fireEvent.click(screen.getByText('Save public note'))
  expect(screen.getByRole('alert').textContent).toBe('Permission changed')
  expect(saved).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Save public note'))
  expect(edit.submit.mock.calls[1]?.[0]).toMatchObject({
    type: 'record_determination', subject: { kind: 'element', id: 'rtu-1' },
    publicNote: 'Screen the rooftop unit.', decidedBy: 'Lead', status: 'recorded',
  })
  expect(saved).toHaveBeenCalledTimes(1)
  expect(screen.getByLabelText('Public design note')).toHaveProperty('value', '')
})

test('attendees can explore, rejoin on the latest slide, and discuss the shown revision until handoff', async () => {
  const { MeetRoom } = await import('../src/editor/meet/room')
  const send = jest.fn(() => true)
  const room = new MeetRoom({ send, hear: () => null, over: jest.fn(), gather: jest.fn() })
  room.receive({ kind: 'state', you: 'listener', host: 'lead', people: [], canEnd: false, startedAt: 1 })
  const slide = { title: 'Entry', text: 'Courtyard', revision: 8, number: 1, total: 2, source: 'A-01' }
  room.receive({ kind: 'deck', slide })
  render(<PresentedSlide room={room} />)
  expect(screen.getByText('Courtyard')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('Expand slide'))
  expect(screen.getByLabelText('Shrink slide')).toBeTruthy()
  fireEvent.click(screen.getByText('Explore 3D'))
  act(() => room.receive({ kind: 'deck', slide: { ...slide, title: 'Roof', text: 'Parapet', number: 2 } }))
  expect(screen.queryByText('Parapet')).toBeNull()
  fireEvent.click(screen.getByText('Follow slides'))
  expect(screen.getByText('Parapet')).toBeTruthy()
  fireEvent.click(screen.getByText(/Discuss in Meet/))
  fireEvent.change(screen.getByLabelText('Response'), { target: { value: 'Action' } })
  fireEvent.change(screen.getByLabelText('Meeting note'), { target: { value: 'Lead to confirm height' } })
  fireEvent.click(screen.getByText('Send to meeting'))
  const id = opaqueName(JSON.stringify(['Roof', 'A-01', 'Parapet']))
  const note = '[Deck · r8 · 2 · Roof · ' + id + '] Action · Lead to confirm height'
  expect(send).toHaveBeenCalledWith({ kind: 'chat', text: note })
  act(() => room.receive({ kind: 'chat', from: 'lead', text: note }))
  expect(screen.getByText(/Action · Lead to confirm height$/)).toBeTruthy()
  const draft = 'Still checking parapet'
  fireEvent.change(screen.getByLabelText('Meeting note'), { target: { value: draft } })
  const roof = { ...slide, title: 'Roof', text: 'Parapet', number: 2 }
  for (const other of [{ source: 'A-02' }, { text: 'Drainage' }, { revision: 9 }]) {
    act(() => room.receive({ kind: 'deck', slide: { ...roof, ...other } }))
    expect(screen.queryByText(/Action · Lead to confirm height$/)).toBeNull()
    expect(screen.getByLabelText('Meeting note')).toHaveProperty('value', '')
    expect(screen.getByText('Send to meeting')).toHaveProperty('disabled', true)
  }
  act(() => room.receive({ kind: 'deck', slide: roof }))
  expect(screen.getByLabelText('Meeting note')).toHaveProperty('value', draft)
  act(() => room.receive({ kind: 'host', id: 'listener' }))
  expect(screen.queryByText('Parapet')).toBeNull()
})
