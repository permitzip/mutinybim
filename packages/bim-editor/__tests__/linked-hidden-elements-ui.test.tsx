/**
 * @jest-environment jsdom
 *
 * The editor's way to hide one linked IFC element and bring it back:
 * right-click opens the selection menu in 3D and on a saved plan's live model
 * (the plan's menu has no crop), Hide in this view saves the same
 * `set_view_properties` references record `documents.hideLinkedElements`
 * writes, and the linked model's card counts what the view hides with Show
 * all to bring them back.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { withHiddenLinkedElements, withReferenceDisplay, type Command, type ReferenceDisplay } from '@permitzip/bim-kernel'
import { LinkedHiddenElementsNote, linkedHiddenElementsWords } from '../src/editor/linked-display/LinkedModelDisplayControls'
import { linkedPickVisibility } from '../src/editor/linked-display/linked-pick-visibility'
import { makeLinkedDisplay } from '../src/editor/linked-display/use-linked-display'
import { contextMenuSurface } from '../src/editor/views-sheets/context-menu-surface'
import { SelectionContextMenu } from '../src/editor/views-sheets/SelectionContextMenu'

const LINK = 'showcase-rooms'
const WALL = '200000000000000000000E'
const OTHER = '200000000000000000000f'

/** A plan view's linked display that saves the way the hook does: one `set_view_properties` of the whole references map. */
function planDisplay(stored: Record<string, ReferenceDisplay> = {}) {
  const sent: Command[] = []
  const d = makeLinkedDisplay({
    targetLabel: 'this view',
    surface: 'drawing',
    discipline: () => 'architecture',
    stored: (id) => stored[id],
    save: (id, next) => sent.push({ type: 'set_view_properties', viewId: 'view-plan', props: { references: withReferenceDisplay(stored, id, next) } } as Command),
  })
  return { d, sent }
}

describe('where right-click opens the selection menu', () => {
  it('opens the 3D menu in 3D, the plan menu on a saved plan, and nothing with a tool armed or no view to save to', () => {
    expect(contextMenuSurface({ crop3dActive: true, planViewOpen: false, tool: 'select' })).toBe('3d')
    expect(contextMenuSurface({ crop3dActive: false, planViewOpen: true, tool: 'select' })).toBe('plan')
    expect(contextMenuSurface({ crop3dActive: false, planViewOpen: true, tool: 'wall' })).toBeNull()
    expect(contextMenuSurface({ crop3dActive: true, planViewOpen: false, tool: 'duct' })).toBeNull()
    expect(contextMenuSurface({ crop3dActive: false, planViewOpen: false, tool: 'select' })).toBeNull()
  })

  it("on a plan, offers Hide in this view for a linked element and no crop actions", () => {
    const { d, sent } = planDisplay({ [LINK]: { visible: true, halftone: true } })
    const visibility = linkedPickVisibility({ referenceLabel: 'Linked classrooms', referenceId: LINK, globalId: WALL, properties: { ifcClass: 'IFCWALL' } }, d, jest.fn(), jest.fn())
    render(<SelectionContextMenu at={{ x: 10, y: 10 }} onClose={jest.fn()} selectionLabel="Linked classrooms" visibility={visibility} />)
    expect(screen.queryByTestId('context-crop-3d-to-selection')).toBeNull()
    expect(screen.queryByTestId('context-new-3d-view-of-selection')).toBeNull()
    expect(screen.getByTestId('context-hide-category-in-view').textContent).toContain('Hide category (IFCWALL) in this view')
    fireEvent.click(screen.getByTestId('context-hide-element-in-view'))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toEqual({ type: 'set_view_properties', viewId: 'view-plan', props: { references: { [LINK]: { visible: true, halftone: true, hiddenElements: [WALL] } } } })
  })
})

describe('the record the menu saves is the one the script writes', () => {
  it('matches documents.hideLinkedElements: the same display with the GlobalId added', () => {
    const before: ReferenceDisplay = { visible: true, halftone: true, categories: { IFCSLAB: { visible: false } } }
    const { d, sent } = planDisplay({ [LINK]: before })
    linkedPickVisibility({ referenceLabel: 'Linked classrooms', referenceId: LINK, globalId: WALL, properties: { ifcClass: 'IFCWALL' } }, d, jest.fn(), jest.fn()).hideElement.run()
    // The kit's hideLinkedElements stores withHiddenLinkedElements(stored, ids, true, …) under the same link.
    const kit = withHiddenLinkedElements(before, [WALL], true, { surface: 'drawing', discipline: 'architecture' })
    expect((sent[0] as { props: { references: Record<string, ReferenceDisplay> } }).props.references[LINK]).toEqual(kit)
  })
})

describe("the linked model's card", () => {
  it('counts what the view hides one by one and shows them all again', () => {
    expect(linkedHiddenElementsWords(0)).toBeNull()
    expect(linkedHiddenElementsWords(1)).toBe('1 element hidden one by one')
    const { d, sent } = planDisplay({ [LINK]: { visible: true, halftone: true, hiddenElements: [OTHER, WALL] } })
    render(<LinkedHiddenElementsNote display={d} referenceId={LINK} label="Linked classrooms" />)
    expect(screen.getByTestId('linked-hidden-elements-note').textContent).toContain('2 elements hidden one by one')
    fireEvent.click(screen.getByTestId('linked-hidden-elements-show-all'))
    expect((sent[0] as { props: { references: Record<string, ReferenceDisplay> } }).props.references[LINK]).toEqual({ visible: true, halftone: true })
  })

  it('says nothing when none are hidden, and is disabled without edit access', () => {
    const none = planDisplay({ [LINK]: { visible: true, halftone: true } })
    const { container } = render(<LinkedHiddenElementsNote display={none.d} referenceId={LINK} label="Linked classrooms" />)
    expect(container.textContent).toBe('')
    const some = planDisplay({ [LINK]: { visible: true, halftone: true, hiddenElements: [WALL] } })
    render(<LinkedHiddenElementsNote display={some.d} referenceId={LINK} label="Linked classrooms" disabledReason="You can view this model but not change it." />)
    expect((screen.getByTestId('linked-hidden-elements-show-all') as HTMLButtonElement).disabled).toBe(true)
  })
})
