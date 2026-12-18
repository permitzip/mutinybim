import '@testing-library/jest-dom'
import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { builtinPartTypes, partGroupName, type Level } from '@permitzip/bim-kernel'
import type { CatalogEntry } from '../src/editor/model-session'
import { PartsPanel } from '../src/editor/PartsPanel'

jest.mock('../src/editor/parts-list/PartPreview', () => ({ PartPreview: () => null }))

const LEVELS: readonly Level[] = [{ id: 'lvl-1', name: 'Level 1', elevationMm: 0 }]

function catalogEntries(): readonly CatalogEntry[] {
  return builtinPartTypes().map((entry) => ({
    typeId: entry.id,
    definition: entry.definition,
    categoryLabel: entry.definition.category,
    inModel: false,
  }))
}

function StatefulPartsPanel({ entries, onEditPart }: { entries: readonly CatalogEntry[]; onEditPart: (entry: CatalogEntry) => void }) {
  const [selected, setSelected] = useState<CatalogEntry | null>(null)
  return (
    <PartsPanel
      catalog={entries}
      levels={LEVELS}
      selectedTypeId={selected?.typeId ?? null}
      selectedPart={selected}
      onSelectType={setSelected}
      levelId="lvl-1"
      onLevel={jest.fn()}
      heightFt="9"
      onHeight={jest.fn()}
      onAddLevel={jest.fn(() => null)}
      onStop={jest.fn()}
      onEditPart={onEditPart}
    />
  )
}

describe('PartsPanel stable selection slot', () => {
  const entries = catalogEntries()

  test.each([
    'builtin:supply-diffuser-24@1',
    'builtin:water-closet-floor@1',
  ])('selecting and double-clicking %s keeps the slot height fixed and opens the editor', (typeId) => {
    const entry = entries.find((e) => e.typeId === typeId)
    expect(entry).toBeDefined()
    const onEditPart = jest.fn()
    render(<StatefulPartsPanel entries={entries} onEditPart={onEditPart} />)

    const slotBefore = screen.getByTestId('placing-part-slot')
    expect(slotBefore).toHaveClass('h-16', 'shrink-0')
    expect(screen.queryByTestId('placing-part')).toBeNull()

    const query = `${partGroupName(entry!.definition)} ${entry!.definition.typeName}`
    fireEvent.change(screen.getByRole('textbox', { name: 'Search parts' }), { target: { value: query } })

    const row = screen.getByTestId(`part-type-${typeId}`)
    fireEvent.click(row)
    expect(screen.getByTestId('placing-part-slot')).toBe(slotBefore)
    expect(screen.getByTestId('placing-part')).toBeInTheDocument()

    fireEvent.doubleClick(row)
    expect(onEditPart).toHaveBeenCalledTimes(1)
    expect(onEditPart.mock.calls[0]?.[0]?.typeId).toBe(typeId)
  })
})
