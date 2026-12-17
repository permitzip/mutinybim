/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { asElementId } from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost, jsonAnswer } from '../src/host/local'
import { ProposeMergeDialog } from '../src/editor/merge/ProposeMergeDialog'

const part = { discipline: 'mechanical', elementIds: [asElementId('ahu')], responsibilityIds: [], approvers: ['Rao'], lastChangedRevision: 2, deltaDigest: 'd'.repeat(64) }
const preview = { branchId: 'b', branchName: 'Option', baseRevision: 1, branchHead: 2, mainHead: 1, parts: [part], conflicts: [], alreadyOnMain: 0 }
function review(digest: string) {
  const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const proposal = { ...preview, id: 'p', status: 'open', proposedBy: 'u', proposedByLabel: 'Rao',
    parts: [{ discipline: part.discipline, deltaDigest: digest, waiting: null, elementCount: 1, approvers: [] }] }
  const recordLanded = jest.fn(async () => jsonAnswer({ ok: true }))
  const host = { ...local, data: { ...local.data, responsibilities: { ...local.data.responsibilities!,
    merges: async () => jsonAnswer({ proposals: [{ ...proposal, id: 'old', status: 'merged' }, proposal], viewerId: 'u' }),
    recordLanded,
  } } }
  const requestPreview = jest.fn(async () => preview)
  const requestApply = jest.fn(async () => ({ allLanded: true, landed: [{ ...part, revision: 3 }], waiting: [] }))
  const onMain = jest.fn()
  render(
    <EditorHostProvider host={host}>
      <ProposeMergeDialog open onOpenChange={jest.fn()} projectId="site" branchId="b" blockedReason={null} requestPreview={requestPreview} requestApply={requestApply} onMain={onMain} />
    </EditorHostProvider>,
  )
  return { requestPreview, requestApply, onMain, recordLanded }
}

test('an approval for a same-sized previous edit cannot enable merging a different part', async () => {
  const { requestApply } = review('a'.repeat(64))
  expect(await screen.findByTestId('propose-merge-merge')).toBeDisabled()
  expect(screen.getByTestId('propose-merge-waiting-for')).toHaveTextContent('Update the proposal')
  expect(screen.queryByText('Approved')).toBeNull()
  expect(requestApply).not.toHaveBeenCalled()
})

test('a successful merge keeps its receipt and returns to Main without re-previewing the closed branch', async () => {
  const { requestPreview, requestApply, recordLanded, onMain } = review(part.deltaDigest)
  fireEvent.click(await screen.findByTestId('propose-merge-merge'))
  expect(await screen.findByTestId('propose-merge-result')).toHaveTextContent('Merged into Main')
  expect(requestApply).toHaveBeenCalledWith('p')
  expect(recordLanded).toHaveBeenCalledTimes(1)
  expect(requestPreview).toHaveBeenCalledTimes(1)
  expect(screen.queryByTestId('propose-merge-merge')).toBeNull()
  fireEvent.click(screen.getByText('Back to Main'))
  expect(onMain).toHaveBeenCalledTimes(1)
})
