/** @jest-environment node */
import { measuredRuns } from '@permitzip/bim-kernel'
import { docToParagraphs, paragraphsToDoc } from '../src/editor/views-sheets/notes/note-doc'

it('keeps unchanged measured text editable and treats an overwritten dimension as literal text', () => {
  const runs = measuredRuns`Supply ${{ sizeMm: 508 }} by ${{ sizeMm: 254 }}.`
  const doc = paragraphsToDoc([{ runs }])
  expect(docToParagraphs(doc)).toEqual([{ runs }])
  const word = doc.content?.[0]?.content?.[0]
  const width = doc.content?.[0]?.content?.[1]
  if (!word || !width) throw new Error('Missing runs')
  word.text = 'Return '
  expect(docToParagraphs(doc)[0]?.runs[1]?.lengthLabel?.mm).toBe(508)
  width.text = 'TBD'
  const edited = docToParagraphs(doc)[0]?.runs
  expect(edited?.[0]).toEqual({ text: 'Return TBD by ' })
  expect(edited?.[1]?.lengthLabel?.mm).toBe(254)
})
