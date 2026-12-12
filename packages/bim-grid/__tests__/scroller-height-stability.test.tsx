import '@testing-library/jest-dom'
import { act, render } from '@testing-library/react'
import { DataGrid } from '../src/DataGrid'
import type { GridColumn, GridRows } from '../src/types'

const COLUMNS: readonly GridColumn[] = [
  { id: 'mark', heading: 'MARK', width: 120, editor: 'text' },
  { id: 'name', heading: 'NAME', width: 400, editor: 'text' },
  { id: 'cfm', heading: 'CFM', width: 400, editor: 'number' },
]

const ROWS: GridRows = {
  count: 3,
  rowAt(index: number) {
    return { key: `r-${index}`, depth: 0, expandable: false, expanded: false }
  },
  cellAt(index: number, columnId: string) {
    if (columnId === 'mark') return { value: `SD-${index + 1}`, display: `SD-${index + 1}`, state: 'editable' }
    if (columnId === 'name') return { value: `Diffuser ${index + 1}`, display: `Diffuser ${index + 1}`, state: 'editable' }
    return { value: 150, display: '150', state: 'editable' }
  },
}

describe('DataGrid scroller height stability (no ResizeObserver scrollbar collapse)', () => {
  it('keeps style.height fixed at the height prop when clientHeight is smaller due to a horizontal scrollbar', () => {
    const callbacks: Array<() => void> = []
    const origRO = globalThis.ResizeObserver
    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(() => cb([], this as unknown as ResizeObserver))
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver

    try {
      const { container } = render(
        <DataGrid
          columns={COLUMNS}
          rows={ROWS}
          height={640}
          width={500}
          ariaLabel="Air Device Schedule"
        />,
      )
      const scroller = container.querySelector('.mutiny-grid-scroller') as HTMLElement
      expect(scroller).toBeTruthy()
      expect(scroller.style.height).toBe('640px')

      // Simulate classic 15px horizontal scrollbar: clientHeight = parseInt(style.height) - 15
      Object.defineProperty(scroller, 'clientHeight', {
        configurable: true,
        get: () => Math.max(0, Number.parseInt(scroller.style.height || '640', 10) - 15),
      })
      Object.defineProperty(scroller, 'clientWidth', { configurable: true, get: () => 500 })

      // Fire ResizeObserver 10 times; before the fix this collapsed 640 -> 625 -> ... -> 490 -> 0.
      for (let i = 0; i < 10; i++) {
        act(() => {
          for (const cb of callbacks) cb()
        })
      }

      expect(scroller.style.height).toBe('640px')
      expect(scroller.clientHeight).toBe(625)
    } finally {
      globalThis.ResizeObserver = origRO
    }
  })
})
