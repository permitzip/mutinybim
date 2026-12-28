/** Changing a wall from the walk: who may, that it is one edit, and that "saved" waits for the server. */
import { act, render, screen } from '@testing-library/react'
import type { ModelState } from '@permitzip/bim-kernel'
import { hollowMetalWallChange } from '@permitzip/bim-pack-architecture'
import type { ModelViewer3D, WallEditor } from '@permitzip/bim-viewer-3d'
import { ModelSession, modelForEdit, type Settled } from '../src/editor/model-session'
import { SessionChromeStore } from '../src/editor/state/session-chrome-store'
import type { WalkEdit } from '../src/editor/walk/use-wall-pull'
import { useWalk } from '../src/editor/walk/use-walk'
import { WalkShell } from '../src/editor/walk/WalkShell'
import { TooltipProvider } from '../src/ui/tooltip'

const mockToast = jest.fn()
jest.mock('sonner', () => ({ toast: (text: string) => mockToast(text) }))

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

const nothing = () => undefined
/** Long enough for the page to draw once. */
const PAINT_MS = 40
const me = { id: 'ana', name: 'Ana' }
const model = (more: object = {}) => ({ elements: { w: { id: 'w', kind: 'wall', thickness: 124, start: { x: 0, y: 0 }, end: { x: 5000, y: 0 }, values: {}, ...more } }, settings: { unitSystem: 'metric' } }) as unknown as ModelState

function page(wallIs: object = {}) {
  let editor: WallEditor | null = null
  let touched: { wallId: string } | null = null
  let hear: () => void = nothing
  const stop = jest.fn(() => { editor = null })
  const viewer = {
    gameWalking: () => true, onGameWalkChange: () => nothing, onGameFlightChange: () => nothing, walking: () => false, setGameWalk: jest.fn(), setGameWalkProfile: nothing,
    startWalkUse: () => nothing, startWalkCourse: () => nothing, walkSpeed: () => 1, onWalkSpeedChange: () => nothing, avatarChoices: () => [],
    startWallPull: jest.fn((given: WallEditor) => { editor = given; return stop }),
    touchedWall: () => touched, onWallTouch: (listen: () => void) => { hear = listen; return nothing },
  }
  const sent: Parameters<WalkEdit['submit']>[] = []
  const submit = jest.fn((...asked: Parameters<WalkEdit['submit']>): string | null => { sent.push(asked); return null })
  let thickness: number | null = 124
  const watching = new Set<() => void>()
  const edit: WalkEdit = {
    wall: jest.fn((id: string, mm: number) => hollowMetalWallChange(model({ thickness, ...wallIs }), id, mm)), submit,
    thickness: () => thickness, onChange: (listen) => { watching.add(listen); return () => { watching.delete(listen) } },
  }
  const Page = ({ edit }: { edit?: WalkEdit | null }) => {
    const walk = useWalk({ viewer: viewer as unknown as ModelViewer3D, me, view: null, ready: true, showModel: nothing, session: null, branch: null, online: true, denied: false, joinOnOpen: false, onJoined: nothing })
    return <TooltipProvider><WalkShell walk={walk} shown units="metric" {...(edit !== undefined ? { edit } : {})} /></TooltipProvider>
  }
  const page = {
    viewer, stop, sent, submit, edit, Page,
    /** The model has the wall this thick from now on. */
    now: (mm: number | null) => act(() => { thickness = mm; for (const hear of watching) hear() }),
    watching,
    /** They settle on a size, and the page draws. */
    settle: (mm: number, done: () => void = nothing) => act(() => { page.editor().edit('w', mm, done, thickness ?? 124); jest.advanceTimersByTime(PAINT_MS) }),
    editor: () => { if (!editor) throw new Error('nobody may edit'); return editor },
    touch: (on: boolean) => act(() => { touched = on ? { wallId: 'w' } : null; hear() }),
    said: () => screen.queryByTestId('walk-use-hint')?.textContent ?? '',
  }
  return page
}

beforeEach(() => { jest.useFakeTimers() })
afterEach(() => { jest.useRealTimers() })

it('gives the walk no way to edit for a guest or a viewer, and takes it back with the right to edit', () => {
  const { viewer, stop, edit, Page, touch, said } = page()
  const guest = render(<Page />)
  touch(true)
  expect(said()).toBe('')
  guest.rerender(<Page edit={null} />)
  expect(viewer.startWallPull).not.toHaveBeenCalled()
  guest.rerender(<Page edit={edit} />)
  expect(viewer.startWallPull).toHaveBeenCalledTimes(1)
  expect(said()).toMatch(/change this wall/)
  guest.rerender(<Page edit={null} />)
  expect(stop).toHaveBeenCalledTimes(1)
  expect(said()).toBe('')
})

it('drops a queued change if editing ends before the next paint, even if access returns', () => {
  const { edit, Page, editor, sent } = page()
  const { rerender } = render(<Page edit={edit} />)
  const done = jest.fn()
  act(() => editor().edit('w', 134, done, 124))
  rerender(<Page edit={null} />)
  rerender(<Page edit={edit} />)
  act(() => { jest.advanceTimersByTime(PAINT_MS) })
  expect(sent).toHaveLength(0)
  expect(done).toHaveBeenCalledTimes(1)
  expect(mockToast).toHaveBeenCalledWith(expect.stringMatching(/^Not saved/))
})

it('sends one edit, and says saved only when the server has it', () => {
  const { edit, Page, editor, touch, said, sent, settle, now } = page()
  render(<Page edit={edit} />)
  touch(true)
  const done = jest.fn()
  act(() => editor().edit('w', 134, done, 124))
  // The words are up before the page stops to work it in, and the ghost until it has.
  expect(said()).toBe('Saving. Wall to 134 mm.')
  expect([sent.length, done.mock.calls.length]).toEqual([0, 0])
  act(() => { jest.advanceTimersByTime(PAINT_MS) })
  expect([sent.length, done.mock.calls.length]).toEqual([1, 1])
  now(134)
  expect(sent[0]?.[0]).toEqual({ type: 'batch_edits', label: 'Wall to 134 mm', commands: [{ type: 'set_element_thickness', elementIds: ['w'], thicknessMm: 134 }] })
  expect(said()).toBe('Saving. Wall to 134 mm.')
  // The next one is worked out from this one, so it waits.
  settle(144)
  act(() => { jest.advanceTimersByTime(60_000) })
  expect(sent).toHaveLength(1)
  expect(said()).toMatch(/^Still saving/)
  expect(editor().refuses('w', 144)).toMatch(/^Still saving/)
  act(() => sent[0]?.[2](null))
  expect(said()).toBe('Saved. Wall to 134 mm. Ctrl+Z puts it back.')
  act(() => { jest.advanceTimersByTime(10_000) })
  expect(said()).toMatch(/change this wall/)
  touch(false)
  expect(said()).toBe('')
  settle(144)
  expect(sent).toHaveLength(2)
})

it('takes "Saved" down as soon as the wall is no longer that size', () => {
  const { edit, Page, touch, said, sent, settle, now, watching } = page()
  const { unmount } = render(<Page edit={edit} />)
  touch(true)
  settle(190)
  now(190)
  act(() => sent[0]?.[2](null))
  // Somebody changes something else.
  now(190)
  expect(said()).toBe('Saved. Wall to 190 mm. Ctrl+Z puts it back.')
  now(124)
  expect(said()).toMatch(/change this wall/)
  // Also when their finger has left it.
  settle(190)
  now(190)
  act(() => sent[1]?.[2](null))
  touch(false)
  expect(said()).toMatch(/^Saved/)
  now(124)
  expect(said()).toBe('')
  unmount()
  expect(watching.size).toBe(0)
})

it('says who was first in plain words when two people change one wall', () => {
  const { edit, Page, said, sent, settle, now } = page()
  render(<Page edit={edit} />)
  const refused = 'Blake changed showcase-hollow-metal-opening position while you were editing'
  settle(190)
  now(164)
  act(() => sent[0]?.[2](refused))
  expect(said()).toBe('Someone else changed this wall first. It is 164 mm now. Try again.')
  settle(174)
  now(174)
  act(() => sent[1]?.[2](refused))
  expect(said()).toBe('Someone else just made this wall 174 mm.')
  // They take it back.
  now(164)
  expect(said()).toBe('')
  // The wall is as it was, so it was something else.
  settle(190)
  act(() => sent[2]?.[2](refused))
  expect(said()).toBe(`Not saved. ${refused}`)
})

it('offers only a wall that can change, and works that out once', () => {
  const typed = page({ typeId: 'type-1' })
  const first = render(<typed.Page edit={typed.edit} />)
  typed.touch(true)
  expect(typed.said()).toBe('')
  // Asked anyway, it says why.
  typed.settle(134)
  expect(typed.said()).toMatch(/comes from its type/)
  first.unmount()
  const { edit, Page, touch, said, now } = page()
  render(<Page edit={edit} />)
  for (let n = 0; n < 5; n++) {
    touch(true)
    expect(said()).toMatch(/change this wall/)
    touch(false)
  }
  expect(edit.wall).toHaveBeenCalledTimes(1)
  // At its thickest it can still go down.
  now(10_000)
  touch(true)
  expect(said()).toMatch(/change this wall/)
})

it('tells someone who has left the walk how it ended', () => {
  const { edit, Page, sent, settle } = page()
  const { unmount } = render(<Page edit={edit} />)
  settle(134)
  unmount()
  sent[0]?.[2]('This wall is locked.')
  expect(mockToast).toHaveBeenCalledWith('Not saved. This wall is locked.')
})

it('says why in words when it is refused, here or by the server', () => {
  const layered = page({ typeId: 'type-1' })
  const first = render(<layered.Page edit={layered.edit} />)
  layered.settle(134)
  expect(layered.sent).toEqual([])
  expect(layered.said()).toBe("This wall's thickness comes from its type. Change the type, or take the wall off it first.")
  first.unmount()
  const { edit, Page, said, sent, submit, settle } = page()
  render(<Page edit={edit} />)
  settle(134)
  act(() => sent[0]?.[2]('This wall is locked.'))
  expect(said()).toBe('Not saved. This wall is locked.')
  submit.mockReturnValueOnce('You are offline.')
  settle(134)
  expect(said()).toBe('Not saved. You are offline.')
})

it('sends nothing while they pull, for a size it refuses, or for a pull they drop', () => {
  const { edit, Page, editor, touch, said, sent, settle } = page()
  render(<Page edit={edit} />)
  touch(true)
  act(() => editor().pulling(null))
  expect(said()).toMatch(/^Pull or push/)
  const why = editor().refuses('w', 20_000)
  expect(why).toMatch(/no more than 10 m/)
  expect(editor().refuses('w', 190)).toBeNull()
  act(() => editor().pulling(why))
  expect(said()).toBe(why)
  settle(20_000)
  expect(said()).toBe(why)
  act(() => editor().pulling(null))
  act(() => editor().dropped('Left as it was.'))
  expect(said()).toBe('Left as it was.')
  act(() => { jest.advanceTimersByTime(5000) })
  expect(said()).toMatch(/change this wall/)
  expect(sent).toEqual([])
})

const command = { type: 'set_element_thickness', elementIds: ['w'], thicknessMm: 134 } as unknown as Parameters<ModelSession['submitCommand']>[0]
function live() {
  let n = 0
  const onActivity = jest.fn()
  const session = new ModelSession(document.createElement('div'), { id: 'ana', name: 'Ana', kind: 'human' }, { onRefused: nothing, onActivity } as unknown as ConstructorParameters<typeof ModelSession>[2], async () => null)
  const submit = jest.fn((_: unknown) => ({ ok: true, request: { idempotencyKey: `k${++n}` } }))
  Object.assign(session, {
    kernel: { isViewCommand: () => false, isBlockCommand: () => false }, client: { view: () => null, branch: () => null, committed: () => null, dispose: nothing, submit },
  })
  return { session, submit, onActivity }
}

it('hears from the session once how its edit ended, whoever answers', () => {
  const { session, onActivity } = live()
  const heard: (string | null)[] = []
  const settled: Settled = (refused) => heard.push(refused)
  expect(session.submitCommand(command, 'Wall', settled)).toBeNull()
  expect(session.submitCommand(command, 'Wall', settled)).toBeNull()
  expect(heard).toEqual([])
  session['settleOutcome']({ idempotencyKey: 'k2', actor: { id: 'ana' }, command } as unknown as Parameters<ModelSession['settleOutcome']>[0], { status: 'rejected', error: { code: 'locked', message: 'This wall is locked.', elementIds: [] } })
  session['tellHearer']('k2', null)
  expect(heard).toEqual(['This wall is locked.'])
  session['tellHearer']('k1', null)
  session['tellHearer']('k1', null)
  expect(heard).toEqual(['This wall is locked.', null])
  // Who asked says it, so the page doesn't say it too.
  expect(onActivity).not.toHaveBeenCalled()
})

it('undoes nothing while an edit is still saving, and never the edit before it', () => {
  const { session, submit } = live()
  session['undoStack'] = [{ revision: 7, label: 'move the door', seq: 1 }]
  session.submitCommand(command, 'Wall', nothing)
  expect(session.undo()).toMatch(/still saving/)
  expect(session.redo()).toMatch(/still saving/)
  expect(submit).toHaveBeenCalledTimes(1)
  expect(session.undoState().undo).toBe('move the door')
  session['tellHearer']('k1', null)
  expect(session.undo()).toBeNull()
  expect(submit).toHaveBeenLastCalledWith({ type: 'undo', revision: 7 })
  // A line that is closed answers nothing any more.
  session.submitCommand(command, 'Wall', nothing)
  session['closeLine']()
  expect(session.undo()).toBe('Nothing to undo.')
})

it('sends nothing when the same change would do something else by the time the page has drawn', () => {
  const { edit, Page, editor, touch, said, sent, settle } = page()
  render(<Page edit={edit} />)
  touch(true)
  const done = jest.fn()
  const bare = edit.wall('w', 134)
  if (!bare.ok) throw new Error('the wall can change')
  act(() => editor().edit('w', 134, done, 124))
  // Someone sets a door frame in this wall just then. Its throat would have to follow.
  const frame = { type: 'set_element_thickness' as const, elementIds: ['frame'], thicknessMm: 138 }
  jest.mocked(edit.wall).mockReturnValue({ ...bare, command: { ...bare.command, commands: [...bare.command.commands, frame] } })
  act(() => { jest.advanceTimersByTime(PAINT_MS) })
  expect([sent.length, done.mock.calls.length]).toEqual([0, 1])
  expect(said()).toMatch(/^Not saved\. This wall changed/)
  // Trying again sends the wall and its frame.
  settle(134)
  expect(sent[0]?.[0]).toMatchObject({ commands: [{ elementIds: ['w'] }, { elementIds: ['frame'] }] })
})

it('knows someone who may only look, on a host that never asked for a grant first', () => {
  const { session } = live()
  Object.assign(session, { client: null })
  const chrome = new SessionChromeStore()
  chrome.setSource(session)
  expect(chrome.getSnapshot()).toMatchObject({ viewOnly: false, editPaused: null })
  session['copyCanWrite'] = false
  chrome.notify()
  expect(chrome.getSnapshot()).toMatchObject({ viewOnly: true, editPaused: 'View only on this copy' })
})

it('does not overwrite a new bare wall thickness while a proposal waits for paint', () => {
  const { edit, Page, editor, sent, now, said, settle } = page()
  render(<Page edit={edit} />)
  const done = jest.fn()
  act(() => editor().edit('w', 134, done, 124))
  // Both proposals produce the same absolute 134 mm command even though the starting size changed.
  now(160)
  act(() => { jest.advanceTimersByTime(PAINT_MS) })
  expect(sent).toHaveLength(0)
  expect(done).toHaveBeenCalledTimes(1)
  expect(said()).toMatch(/^Not saved\. This wall changed/)
  settle(170)
  expect(sent[0]?.[0]).toMatchObject({ commands: [{ thicknessMm: 170 }] })
})

it('does not overwrite a change between the last wrist frame and the request to edit', () => {
  const { edit, Page, editor, sent, now, said, settle } = page()
  render(<Page edit={edit} />)
  const done = jest.fn()
  now(160)
  act(() => editor().edit('w', 150, done, 124))
  act(() => { jest.advanceTimersByTime(PAINT_MS) })
  expect(sent).toHaveLength(0)
  expect(done).toHaveBeenCalledTimes(1)
  expect(said()).toMatch(/^Not saved\. This wall changed/)
  settle(170)
  expect(sent[0]?.[0]).toMatchObject({ commands: [{ thicknessMm: 170 }] })
  // Even a stale request waits for a change that has already been sent.
  act(() => editor().edit('w', 134, done, 124))
  expect(said()).toMatch(/^Still saving/)
  expect(sent).toHaveLength(1)
})

it('binds the pull to the displayed and confirmed branch even when both copies contain the same wall', () => {
  const main = { ...model(), modelId: 'job' }
  const branch = { ...main, modelId: 'job~study' }
  const switching = { liveModelId: () => branch.modelId, confirmedModel: () => null }
  const open = { ...switching, confirmedModel: () => branch }
  expect(modelForEdit(main.modelId, switching, main)).toBeNull()
  expect(modelForEdit(branch.modelId, switching, branch)).toBeNull()
  expect(modelForEdit(branch.modelId, open, main)).toBeNull()
  expect(modelForEdit(main.modelId, open, branch)).toBeNull()
  expect(modelForEdit(branch.modelId, open, branch)).toBe(branch)
})
