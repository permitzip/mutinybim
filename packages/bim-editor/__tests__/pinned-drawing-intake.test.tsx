/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { EditorDataAnswer } from '@permitzip/bim-editor-host'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { PinnedDrawingIntake } from '../src/editor/spaces/PinnedDrawingIntake'
import { underlayCorners } from '../src/editor/spaces/trace-geometry'
import { normalizedToSource } from '../src/contracts/bim/underlays/formats'
import { calibrateTwoPoints } from '@permitzip/bim-kernel/spaces'

const answer = (body: unknown): EditorDataAnswer => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })

it.each(['light', 'dark'] as const)('shows both exact receipt hashes and requires a fresh explicit approval in %s', async (scheme) => {
  const dxf = new File(['synthetic DXF'], 'A201.dxf'), pdf = new File(['synthetic PDF'], 'A201.pdf')
  const result = () => answer({ reviewId: 'approved-only-when-clicked', details: [dxf, pdf].map((file) => ({
    receiptId: file.name, source: { name: file.name, digest: `sha256:${file.name}`, revision: '01', byteLength: file.size }, layers: [], warnings: [],
    alignment: { ok: true, message: 'Controls are within tolerance.', controls: [{ id: 'Control 1', horizontalMm: 0.3, verticalMm: 0 }, { id: 'Control 2', horizontalMm: 0, verticalMm: 0.2 }] },
  })) })
  const review = jest.fn(async (_form: FormData) => result())
  const approve = jest.fn(async (_reviewId: string) => answer({ revision: 3 }))
  const done = jest.fn()
  render(<MutinyThemeProvider colorScheme={scheme}><PinnedDrawingIntake port={{ review, approve }} modelId="local-study" levelId="L1" done={done} /></MutinyThemeProvider>)
  const form = screen.getByTestId('pinned-drawing-intake')
  expect(form.closest<HTMLElement>('[data-mutiny-root]')?.dataset.mutinyScheme).toBe(scheme)
  const confirm = screen.getByRole('button', { name: 'Approve and place both' })
  expect(confirm).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Drawing DXF'), { target: { files: [dxf] } })
  fireEvent.change(screen.getByLabelText('Matching PDF sheet'), { target: { files: [pdf] } })
  fireEvent.submit(form)
  expect(await screen.findByText('sha256:A201.pdf')).toBeVisible()
  expect(screen.getByText('sha256:A201.dxf')).toBeVisible()
  expect(screen.getAllByText(/Control 2: 0.00 mm in plan, 0.20 mm vertically/)).toHaveLength(2)
  expect(review.mock.calls[0]?.[0].get('model')).toBe('local-study')
  expect(review.mock.calls[0]?.[0].get('level')).toBe('L1')
  expect(approve).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Corresponding control points'), { target: { value: 'changed controls' } })
  expect(confirm).toBeDisabled()
  expect(screen.queryByTestId('pinned-drawing-review')).toBeNull()
  fireEvent.submit(form)
  await waitFor(() => expect(confirm).toBeEnabled())
  fireEvent.click(confirm)
  await waitFor(() => expect(done).toHaveBeenCalledTimes(1))
  expect(approve).toHaveBeenCalledWith('approved-only-when-clicked')
})

it('keeps negative drawing coordinates aligned in the picture and in the pointer transform', () => {
  const origin = { x: -40, y: -20 }
  const calibration = calibrateTwoPoints({ x: 0, y: 0 }, { x: 10, y: 0 }, 20, { modelAt: { x: 100, y: 50 }, rotationDeg: 90 })
  if (typeof calibration === 'string') throw new Error(calibration)
  const [bl, , , tl] = underlayCorners(calibration, 41, 22, origin)
  expect(bl.x).toBeCloseTo(140)
  expect(bl.y).toBeCloseTo(-30)
  expect(tl.x).toBeCloseTo(96)
  expect(tl.y).toBeCloseTo(-30)
  expect(normalizedToSource({ x: 0, y: 1 }, 41, 22, origin)).toEqual(origin)
  expect(normalizedToSource({ x: 1, y: 0 }, 41, 22, origin)).toEqual({ x: 1, y: 2 })
})
