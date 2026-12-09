/**
 * @jest-environment node
 *
 * Edit definition is blocked for parts made by a script (#521): the Properties button,
 * the right-click menu and the ribbon all use partTypeEditBlockedReason.
 */
import { exampleFoldingLeaves, type PartTypeDefinition } from '@permitzip/bim-kernel'
import { blankDraft, draftFromDefinition, editableInPartEditor } from '../src/editor/part-editor/draft'
import { partTypeEditBlockedReason } from '../src/editor/parts-list/part-edit'

describe('partTypeEditBlockedReason', () => {
  const drawn = blankDraft('Drawn box').definition

  it('lets a part drawn in the part editor open', () => {
    expect(partTypeEditBlockedReason(drawn)).toBeNull()
    expect(editableInPartEditor(drawn)).toBe(true)
    expect(draftFromDefinition(drawn).definition.model).toEqual(drawn.model)
  })

  it.each([
    ['schema 2', { ...drawn, source: { kind: 'script' }, model: { ...drawn.model, schema: 2 } } as unknown as PartTypeDefinition],
    ['schema 3', exampleFoldingLeaves()],
  ])('blocks a %s part made by a script', (_version, scripted) => {
    expect(editableInPartEditor(scripted)).toBe(false)
    expect(() => draftFromDefinition(scripted)).toThrow(/is made by a script/)
    expect(partTypeEditBlockedReason(scripted)).toMatch(/is made by a script/)
  })

  it('blocks a part with no drawn shape', () => {
    const plain = { ...drawn, model: undefined } as unknown as PartTypeDefinition
    expect(partTypeEditBlockedReason(plain)).toMatch(/no drawn shape/)
    expect(partTypeEditBlockedReason(null)).toMatch(/no drawn shape/)
  })
})
