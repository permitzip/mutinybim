/** @jest-environment jsdom */
import { fireEvent, renderHook, render, screen } from '@testing-library/react'
import { loadAliases, previewXml, useDrawingShortcuts } from '../src/editor/drawing-shortcuts'
import { ShortcutDialog } from '../src/editor/ShortcutDialog'

const xml = `<Shortcuts>
  <ShortcutItem CommandName="Detail Line" Shortcuts="DL#AL"/>
  <ShortcutItem CommandName="Text" Shortcuts="TX#DL#TR"/>
  <ShortcutItem CommandName="Model Line" Shortcuts="LI"/>
  <ShortcutItem CommandName="Tag by Category; Tag by Category" CommandId="ID_BUTTON_TAG" Shortcuts="GT"/>
  <ShortcutItem CommandName="Tag All Not Tagged" Shortcuts="AT"/>
</Shortcuts>`

test('only offers supported, unambiguous drawing shortcuts', () => {
  expect(previewXml(xml)).toEqual({ matches: { TX: 'text', GT: 'tag', AT: 'tagAll' }, skipped: 5 })
  expect(() => previewXml('<invalid>')).toThrow()
  expect(() => previewXml('<!DOCTYPE x><x/>')).toThrow()
})

test('imports selectively, checks conflicts and keeps users separate', async () => {
  const apply = jest.fn()
  const { unmount } = render(<ShortcutDialog userId="one" current={{}} apply={apply} close={jest.fn()} />)
  const file = { size: xml.length, arrayBuffer: async () => Buffer.from(xml) }
  fireEvent.change(screen.getByLabelText('Revit shortcuts XML'), { target: { files: [file] } })
  fireEvent.click(await screen.findByText('Use TX'))
  expect(loadAliases('one')).toEqual({})
  fireEvent.click(screen.getByText('Save shortcuts'))
  expect(loadAliases('one')).toEqual({ TX: 'text' })
  unmount()
  render(<ShortcutDialog userId="one" current={loadAliases('one')} apply={apply} close={jest.fn()} />)
  expect(loadAliases('two')).toEqual({})
  fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'tx' } })
  expect(screen.getByRole('alert').textContent).toContain('overlaps')
  fireEvent.change(screen.getByLabelText('Text'), { target: { value: '' } })
  fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'tt' } })
  fireEvent.click(screen.getByText('Save shortcuts'))
  expect(loadAliases('one')).toEqual({ TT: 'tag' })
})

test('preserves standalone T, handles enabled drawing chords and skips typing, modifiers and inactive views', () => {
  const run = jest.fn(() => true)
  const aliases = { DL: 'line', TG: 'tag', TA: 'tagAll' } as const
  const { rerender } = renderHook((scope: string | null) => useDrawingShortcuts(scope, aliases, run), { initialProps: 'plan' as string | null })
  const press = (key: string) => fireEvent.keyDown(window, { key })
  expect(press('t')).toBe(true)
  expect(press('g')).toBe(false)
  press('t')
  press('a')
  press('d')
  press('l')
  press('t')
  fireEvent.keyDown(window, { key: 'g', ctrlKey: true })
  const input = document.body.appendChild(document.createElement('input'))
  fireEvent.keyDown(input, { key: 't' })
  fireEvent.keyDown(input, { key: 'a' })
  input.remove()
  rerender(null)
  press('t')
  press('g')
  expect(run.mock.calls).toEqual([['tag'], ['tagAll'], ['line']])
})

test('no default tag keys and different users can choose different pairs', () => {
  const run = jest.fn(() => true)
  const { rerender } = renderHook((bindings: ReturnType<typeof loadAliases>) => useDrawingShortcuts('plan', bindings, run), { initialProps: {} })
  const press = (key: string) => fireEvent.keyDown(window, { key })
  press('t')
  press('g')
  expect(run).not.toHaveBeenCalled()
  rerender({ TT: 'tag' })
  press('t')
  press('t')
  expect(run).toHaveBeenCalledWith('tag')
})
