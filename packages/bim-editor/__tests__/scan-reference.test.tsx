/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { webcrypto } from 'node:crypto'
import { writeLas12 } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { readLocalScan, ScanReference } from '../src/editor/ScanReference'

beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= () => {}
})

function fileFrom(bytes = writeLas12([[1, 2, 3], [3, 4, 5]])) {
  const f = new File([new Uint8Array(bytes)], 'sample.las')
  Object.defineProperty(f, 'arrayBuffer', { value: () => Promise.resolve(new Uint8Array(bytes).buffer) })
  return f
}

test('the local LAS uses the same placement and sample as an authorized scan', async () => {
  const scan = await readLocalScan(fileFrom(), 'm', ['1000', '-500', '100', '90'])
  expect(scan.points).toHaveLength(6)
  expect(scan.points[0]).toBeCloseTo(-1000)
  expect(scan.points[1]).toBeCloseTo(500)
  expect(scan.points[2]).toBeCloseTo(3100)
  expect(scan.digest).toMatch(/^sha384:[0-9a-f]{96}$/)
  await expect(readLocalScan(fileFrom(), 'm', ['0', '', '0', '0'])).rejects.toThrow(/offsets/)
  await expect(readLocalScan(fileFrom(new Uint8Array(224)), 'm', ['0', '0', '0', '0'])).rejects.toThrow(/LAS file/)
  const large = fileFrom()
  Object.defineProperty(large, 'size', { value: 9 * 1024 * 1024 })
  await expect(readLocalScan(large, 'ft', ['0', '0', '0', '0'])).rejects.toThrow(/8 MiB/)
})

test('explicit units, hide, resume and scope changes never modify a shared model', async () => {
  const viewer = { setScanOverlay: jest.fn() }
  const rail = (scope: string, active = true) => <MutinyThemeProvider><ScanReference viewer={active ? viewer : null} surface="rail" key={scope} /></MutinyThemeProvider>
  const { rerender } = render(rail('a'))
  fireEvent.click(screen.getByText('Point cloud'))
  fireEvent.change(screen.getByLabelText('Local LAS file'), { target: { files: [fileFrom()] } })
  expect(screen.getByText('Load points')).toBeDisabled()
  fireEvent.keyDown(screen.getByLabelText('LAS units'), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('option', { name: 'Meters' }))
  fireEvent.click(screen.getByText('Load points'))
  await screen.findByText('Hide points')
  expect(viewer.setScanOverlay).toHaveBeenLastCalledWith(expect.objectContaining({ pointsMm: [1000,2000,3000,3000,4000,5000], xray: false }))
  fireEvent.click(screen.getByText('Hide points'))
  expect(viewer.setScanOverlay).toHaveBeenLastCalledWith(null)
  fireEvent.click(screen.getByText('Show points'))
  fireEvent.click(screen.getByText('See through surfaces'))
  expect(viewer.setScanOverlay).toHaveBeenLastCalledWith(expect.objectContaining({ xray: true }))
  rerender(rail('a', false))
  expect(viewer.setScanOverlay).toHaveBeenLastCalledWith(null)
  rerender(rail('a'))
  expect(viewer.setScanOverlay).toHaveBeenLastCalledWith(expect.objectContaining({ xray: true }))
  rerender(rail('b'))
  expect(viewer.setScanOverlay).toHaveBeenLastCalledWith(null)
  expect(screen.queryByText('Hide points')).toBeNull()
})
