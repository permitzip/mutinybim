/** @jest-environment jsdom */
/**
 * A confirmation opened from an approval control is drawn in a portal,
 * outside any marked parent, so ConfirmAction's `approval` marks both its
 * trigger and the confirmation with `data-mutiny-approval` (#3449).
 */
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { Button } from '@permitzip/bim-ui'
import { ConfirmAction } from '../src/ui/confirm-action'

const MARKED = '[data-mutiny-approval]'

it('marks the trigger and the confirmation of an approval ConfirmAction', () => {
  render(<ConfirmAction title="Merge into Main?" confirmLabel="Confirm merge" onConfirm={jest.fn()} approval="pull-request-merge">
    <Button>Merge pull request</Button>
  </ConfirmAction>)
  const trigger = screen.getByRole('button', { name: 'Merge pull request' })
  expect(trigger).toHaveAttribute('data-mutiny-approval', 'pull-request-merge')
  fireEvent.click(trigger)
  const confirm = screen.getByRole('button', { name: 'Confirm merge' })
  expect(confirm.closest(MARKED)).toHaveAttribute('data-mutiny-approval', 'pull-request-merge')
  expect(trigger.contains(confirm)).toBe(false)
})

it('leaves an ordinary ConfirmAction unmarked', () => {
  render(<ConfirmAction title="Delete it?" onConfirm={jest.fn()}><Button>Delete</Button></ConfirmAction>)
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(document.querySelector(MARKED)).toBeNull()
})
