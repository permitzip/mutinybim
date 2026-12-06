import { fireEvent, render, screen } from '@testing-library/react'
import type { ConstructionStageElement, StageDependency } from '@permitzip/bim-kernel'
import { InteractiveGantt } from '../src/editor/hub/InteractiveGantt'

function makeStage(
  id: string,
  order: number,
  plannedStart: string,
  plannedFinish: string,
  dependencies: readonly StageDependency[] = [],
): ConstructionStageElement {
  return {
    id,
    kind: 'construction_stage',
    stage: { name: id.toUpperCase(), order, kind: 'task', plannedStart, plannedFinish, dependencies },
    version: 1,
    authoredRev: {},
  } as ConstructionStageElement
}

const baseProps = {
  model: null,
  phases: [],
  elementIdsByStage: new Map<string, readonly string[]>(),
  canEdit: true,
  blockedReason: '',
  selectedIds: [],
  onShowInModel: jest.fn(),
}

test('drops a cascade preview when its dependency inputs change', () => {
  const initialStages = [
    makeStage('x', 0, '2026-06-01', '2026-06-10'),
    makeStage('y', 1, '2026-06-10', '2026-06-20', [{ predecessorId: 'x', type: 'FS' }]),
    makeStage('z', 2, '2026-06-20', '2026-06-30', [{ predecessorId: 'y', type: 'FS' }]),
  ]
  const submit = jest.fn(() => null)
  const { rerender } = render(<InteractiveGantt {...baseProps} stages={initialStages} submit={submit} />)

  fireEvent(screen.getByTitle(/^X: 2026-06-01/), new MouseEvent('pointerdown', { bubbles: true, clientX: 0 }))
  fireEvent(window, new MouseEvent('pointermove', { bubbles: true, clientX: 5 }))
  fireEvent(window, new MouseEvent('pointerup', { bubbles: true, clientX: 5 }))

  expect(submit).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('gantt-cascade-banner')).toBeInTheDocument()

  const afterRootMove = [
    makeStage('x', 0, '2026-06-02', '2026-06-11'),
    initialStages[1]!,
    initialStages[2]!,
  ]
  rerender(<InteractiveGantt {...baseProps} stages={afterRootMove} submit={submit} />)
  expect(screen.getByRole('button', { name: 'Cascade downstream stages' })).toBeEnabled()

  const withNewCycle = [
    makeStage('x', 0, '2026-06-02', '2026-06-11', [{ predecessorId: 'y', type: 'FS' }]),
    afterRootMove[1]!,
    afterRootMove[2]!,
  ]
  rerender(<InteractiveGantt {...baseProps} stages={withNewCycle} submit={submit} />)

  expect(screen.queryByTestId('gantt-cascade-banner')).not.toBeInTheDocument()
  expect(screen.queryByTestId('gantt-cascade-blocked')).not.toBeInTheDocument()
  expect(submit).toHaveBeenCalledTimes(1)
})
