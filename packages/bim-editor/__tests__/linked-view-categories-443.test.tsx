/**
 * @jest-environment jsdom
 *
 * #443: the canvas leaves a linked file's doors and windows out when the open
 * view hides that category, as the printed plan does. The link's own settings,
 * and what the linked model's card shows of them, don't change.
 */
import { renderHook, waitFor } from '@testing-library/react'
import type { ReferenceDisplay, ViewElement } from '@permitzip/bim-kernel'
import { useLinkedDisplay } from '../src/editor/linked-display/use-linked-display'

const LINK = 'arch'
const view = (props: ViewElement['props']): ViewElement => ({ id: 'v-plan', kind: 'view', version: 1, authoredRev: {}, name: 'Plan', viewType: 'floor_plan', props }) as unknown as ViewElement
const hiddenClasses = (tone: { overrides: readonly { category: string; visible: boolean }[] }) => tone.overrides.filter((o) => !o.visible).map((o) => o.category).sort()

it('hides linked doors and windows with the category, and shows them again with it', async () => {
  const setReferenceTone = jest.fn(async (_id: string, _tone: Parameters<typeof hiddenClasses>[0]) => undefined)
  const viewer = { setReferenceTone } as never
  const references = [{ id: LINK, discipline: 'architecture' as const }]
  const submit = jest.fn(() => null)
  const { result, rerender } = renderHook(({ openView }) => useLinkedDisplay({
    viewer, references, openView, views: [], userId: 'u', userName: 'U', canEdit: true, blockedReason: '', submit, notify: jest.fn(),
  }), { initialProps: { openView: view({}) } })
  const last = () => hiddenClasses(setReferenceTone.mock.lastCall![1])
  await waitFor(() => expect(setReferenceTone).toHaveBeenCalled())
  expect(last()).toEqual([])

  rerender({ openView: view({ hiddenCategories: ['doors_windows'] }) })
  await waitFor(() => expect(last()).toEqual(['IFCDOOR', 'IFCDOORSTANDARDCASE', 'IFCWINDOW', 'IFCWINDOWSTANDARDCASE']))
  expect(result.current.entry(LINK).stored).toBeUndefined()

  const keepsWindows: ReferenceDisplay = { visible: true, halftone: true, categories: { IFCWINDOW: { visible: true } } }
  rerender({ openView: view({ hiddenCategories: ['doors_windows'], references: { [LINK]: keepsWindows } }) })
  await waitFor(() => expect(last()).toEqual(['IFCDOOR', 'IFCDOORSTANDARDCASE']))

  rerender({ openView: view({}) })
  await waitFor(() => expect(last()).toEqual([]))
  expect(submit).not.toHaveBeenCalled()
})
