/**
 * @jest-environment jsdom
 *
 * Regression tests for printed-drawing hover hint synchronization between
 * ModelDrawingLayer's deduped hint emitter and child grips (PlanConnectGrip).
 */
import '@testing-library/jest-dom'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { asElementId, type SourceCandidates } from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../../host'
import { createLocalEditorHost } from '../../host/local'
import { PlanConnectGrip } from '../connect-grip/PlanConnectGrip'
import { useDedupedHint } from '../view-input/use-deduped-hint'

const ANSWER: SourceCandidates = {
  sourceWord: 'run',
  prompt: 'Needs a run. Drag to a run',
  candidates: [
    { sourceId: asElementId('duct-1'), label: 'Supply run', distanceMm: 1000 },
  ],
  refused: [],
}

function Harness({ sink }: { readonly sink: (msg: string | null) => void }) {
  const [host] = useState(() => createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' }))
  const [hovered, setHovered] = useState(false)
  const [tool, setTool] = useState<'select' | 'route'>('select')
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([])
  const emitHint = useDedupedHint(sink, tool, selectedIds)

  return (
    <EditorHostProvider host={host}>
      <div>
        <button
          type="button"
          onClick={() => {
            setHovered(true)
            emitHint('Click to select it.')
          }}
        >
          hover-part
        </button>
        <button type="button" onClick={() => setSelectedIds(['duct-1'])}>
          select-duct
        </button>
        <button type="button" onClick={() => setSelectedIds([])}>
          clear-selection
        </button>
        <button type="button" onClick={() => setTool('route')}>
          switch-tool
        </button>
        <svg>
          {hovered && (
            <PlanConnectGrip
              elementId={asElementId('diffuser-1')}
              answer={ANSWER}
              at={{ x: 50, y: 50 }}
              paperMmPerPx={0.25}
              paperOf={() => ({ x: 50, y: 50 })}
              sourceUnder={() => null}
              outlineOf={() => null}
              onDrop={() => null}
              hint={emitHint}
            />
          )}
        </svg>
      </div>
    </EditorHostProvider>
  )
}

describe('useDedupedHint + PlanConnectGrip synchronization', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('restores the hover hint after PlanConnectGrip shows its first-use hint and does not re-fire on re-render', () => {
    const emitted: Array<string | null> = []
    render(<Harness sink={(msg) => emitted.push(msg)} />)

    // First hover over an unconnected part emits "Click to select it.", then
    // mounting PlanConnectGrip writes its first-use hint through the same emitter.
    act(() => {
      fireEvent.click(screen.getByText('hover-part'))
    })
    expect(emitted).toEqual(['Click to select it.', 'Drag the + to a run'])

    // Moving the pointer again on the same part must emit "Click to select it."
    // (previously silently dropped because lastHintRef stayed "Click to select it.")
    // and must NOT re-trigger PlanConnectGrip's first-use effect.
    act(() => {
      fireEvent.click(screen.getByText('hover-part'))
    })
    expect(emitted).toEqual([
      'Click to select it.',
      'Drag the + to a run',
      'Click to select it.',
    ])

    // Consecutive identical hovers are still deduplicated.
    act(() => {
      fireEvent.click(screen.getByText('hover-part'))
    })
    expect(emitted).toHaveLength(3)
  })

  it('resets the dedup cache when selection or tool changes externally', () => {
    const emitted: Array<string | null> = []
    render(<Harness sink={(msg) => emitted.push(msg)} />)

    act(() => {
      fireEvent.click(screen.getByText('hover-part'))
    })
    act(() => {
      fireEvent.click(screen.getByText('hover-part'))
    })
    const countBeforeClear = emitted.length
    expect(emitted[countBeforeClear - 1]).toBe('Click to select it.')

    // External selection change (e.g. Escape clearing selection in BuildingModelSurface)
    // invalidates the dedup cache so the next hover emits even with the same text.
    act(() => {
      fireEvent.click(screen.getByText('select-duct'))
    })
    act(() => {
      fireEvent.click(screen.getByText('clear-selection'))
    })
    act(() => {
      fireEvent.click(screen.getByText('hover-part'))
    })
    expect(emitted.length).toBe(countBeforeClear + 1)
    expect(emitted[emitted.length - 1]).toBe('Click to select it.')
  })

  it('routes every hint write in ModelDrawingLayer through emitHint (no direct bridge.hint bypass)', () => {
    const src = readFileSync(
      resolve(__dirname, '../view-input/ModelDrawingLayer.tsx'),
      'utf8',
    )
    expect(src).not.toMatch(/bridge\.hint\s*\(/)
    expect(src).not.toMatch(/hint=\{bridge\.hint\}/)
    expect(src).toContain('useDedupedHint(bridge.hint')
  })
})
