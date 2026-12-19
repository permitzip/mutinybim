/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_SETTINGS, asElementId, asRevision, elementTypeValue, withUpgradePolicy, type BimElement, type ModelState, type ParamValue } from '@permitzip/bim-kernel'
import { PackSet, withPackSet } from '@permitzip/bim-kernel/packs'
import { executeCommand } from '@permitzip/bim-kernel/commands'
import { FIRST_PARTY_ADDONS } from '@permitzip/bim-first-party'
import { StructuralMemberDesignSettings } from '../src/editor/structural/StructuralMemberDesignSettings'
import { aggregateStructuralField, structuralMembersOf } from '../src/editor/structural/member-settings'
import type { SubmitCommand } from '../src/editor/views-sheets/types'

const ALL_PACKS = PackSet.create(FIRST_PARTY_ADDONS)
const inPacks = <T,>(fn: () => T): T => withPackSet(ALL_PACKS, fn)

beforeAll(() => {
  if (typeof globalThis.PointerEvent === 'undefined') {
    ;(globalThis as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = MouseEvent
  }
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.setPointerCapture ??= () => undefined
  Element.prototype.releasePointerCapture ??= () => undefined
  Element.prototype.scrollIntoView ??= () => undefined
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

function modelOf(options: { readonly unitSystem?: 'imperial' | 'metric'; readonly count?: number; readonly overrides?: Readonly<Record<string, Readonly<Record<string, ParamValue>>>> } = {}): ModelState {
  const elements: Record<string, BimElement> = {}
  const steelTypeId = asElementId('type-steel-beam')
  const precastTypeId = asElementId('type-precast-beam')
  elements[steelTypeId] = {
    id: steelTypeId, kind: 'element_type', name: 'W16×26 type', classId: 'struct.beam_steel', forKinds: ['beam'],
    version: 1, authoredRev: {}, values: {
      'struct.section': 'W16X26',
      'struct.grade': 'A992',
      'struct.section_behavior': 'Non-composite',
      'struct.boundary_condition': 'Pinned–Pinned',
      'struct.unbraced_length': 3048,
      'struct.moment_gradient_factor': 1,
      'struct.serviceability.relative_deflection_limit': 360,
    },
  }
  elements[precastTypeId] = {
    id: precastTypeId, kind: 'element_type', name: '12DT34 type', classId: 'struct.beam_precast', forKinds: ['beam'],
    version: 1, authoredRev: {}, values: {
      'struct.section': '12DT34',
      'struct.section_behavior': 'Non-composite',
      'struct.boundary_condition': 'Pinned–Pinned',
    },
  }

  const count = options.count ?? 1
  for (let i = 0; i < count; i++) {
    const id = asElementId(`beam-${i + 1}`)
    const precast = count === 10 && i >= 8
    const values = options.overrides?.[id] ?? (i === 0 ? { 'struct.moment_gradient_factor': 1.25, 'struct.top_flange_continuously_restrained': true } : i === 1 ? { 'struct.top_flange_continuously_restrained': false } : {})
    elements[id] = {
      id, kind: 'beam', classId: precast ? 'struct.beam_precast' : 'struct.beam_steel',
      typeId: precast ? precastTypeId : steelTypeId, sectionName: precast ? '12DT34' : 'W16X26',
      start: { x: 0, y: i * 3000 }, end: { x: 6000, y: i * 3000 }, widthMm: 200, depthMm: 400,
      version: 1, authoredRev: {}, values,
    }
  }
  return {
    modelId: 'structural-member-settings-test',
    revision: asRevision(1),
    settings: { ...DEFAULT_SETTINGS, unitSystem: options.unitSystem ?? 'imperial' },
    elements,
    connections: [],
  }
}

function renderSettings(model: ModelState, selectedIds: readonly string[], submit: SubmitCommand = jest.fn(() => null)) {
  return inPacks(() => render(<StructuralMemberDesignSettings model={model} selectedIds={selectedIds} canEdit onSubmit={submit} />))
}

describe('StructuralMemberDesignSettings', () => {
  it('shows one member’s inherited values, member overrides and source, then exposes only structural fields in the existing type editor', () => {
    const model = modelOf()
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    renderSettings(model, ['beam-1'], submit)
    expect(screen.getByTestId('structural-member-design-settings')).toHaveTextContent('1 selected · 1 structural beam/column included')
    expect(screen.getByTestId('structural-setting-struct-section')).toHaveAttribute('data-state', 'common')
    expect(screen.getByTestId('structural-setting-struct-section-source')).toHaveTextContent('1 inherited from type')
    expect(screen.getByTestId('structural-setting-struct-moment-gradient-factor')).toHaveAttribute('data-state', 'common')
    expect(screen.getByTestId('structural-setting-struct-moment-gradient-factor-source')).toHaveTextContent('1 member value (1 override)')
    expect(screen.getByLabelText('Unbraced length (Lb) (ft)')).toHaveValue('10')

    inPacks(() => fireEvent.click(screen.getByRole('button', { name: 'Edit W16×26 type defaults' })))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByLabelText('Section')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).queryByLabelText(/Elastic modulus/)).toBeNull()
    expect(within(screen.getByRole('dialog')).getByTestId('edit-type-used-by')).toHaveTextContent('Used by 1 beam')
    inPacks(() => fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Unbraced length (Lb) (mm)'), { target: { value: '6000' } }))
    inPacks(() => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' })))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      type: 'set_element_values', elementIds: ['type-steel-beam'], values: { 'struct.unbraced_length': 6000 },
    }), 'Edit the type W16×26 type')
  })

  it('shows common, mixed, unset and not-applicable states for a ten-member selection and bulk edits only applicable selected members', () => {
    const model = modelOf({ count: 10 })
    const selectedIds = Array.from({ length: 10 }, (_, i) => `beam-${i + 1}`)
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    renderSettings(model, selectedIds, submit)

    expect(screen.getByTestId('structural-member-design-settings')).toHaveTextContent('10 selected · 10 structural beam/columns included')
    expect(screen.getByTestId('structural-setting-struct-section-behavior')).toHaveAttribute('data-state', 'common')
    expect(screen.getByTestId('structural-setting-struct-section')).toHaveAttribute('data-state', 'mixed')
    expect(screen.getByTestId('structural-setting-struct-serviceability-absolute-deflection-limit')).toHaveAttribute('data-state', 'unset')
    expect(screen.getByTestId('structural-setting-struct-top-flange-continuously-restrained')).toHaveAttribute('data-state', 'mixed')
    expect(screen.getByTestId('structural-setting-struct-top-flange-continuously-restrained-source')).toHaveTextContent('Not applicable to 2 selected elements')

    const cb = screen.getByLabelText('Moment gradient factor (Cb)')
    expect(cb).toHaveValue('')
    inPacks(() => fireEvent.change(cb, { target: { value: '1.1' } }))
    inPacks(() => fireEvent.click(within(screen.getByTestId('structural-setting-struct-moment-gradient-factor')).getByRole('button', { name: 'Apply to 8 members' })))

    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      type: 'set_element_values',
      elementIds: selectedIds.slice(0, 8),
      values: { 'struct.moment_gradient_factor': 1.1 },
    }), expect.stringContaining('Moment gradient factor'))

    const summary = inPacks(() => structuralMembersOf(model, selectedIds))
    const aggregate = inPacks(() => aggregateStructuralField(model, summary.members, selectedIds.length, 'struct.moment_gradient_factor'))
    expect(aggregate).toMatchObject({ state: 'mixed', applicableCount: 8, notApplicableCount: 2, inheritedCount: 7, overrideCount: 1 })
  })

  it('converts displayed metric length into the field’s stored millimetres and rejects nonpositive numeric values', () => {
    const model = modelOf({ unitSystem: 'metric' })
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    renderSettings(model, ['beam-1'], submit)
    const input = screen.getByLabelText('Unbraced length (Lb) (mm)')
    expect(input).toHaveValue('3048')
    inPacks(() => fireEvent.change(input, { target: { value: '6000' } }))
    inPacks(() => fireEvent.click(within(screen.getByTestId('structural-setting-struct-unbraced-length')).getByRole('button', { name: 'Apply to 1 member' })))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ values: { 'struct.unbraced_length': 6000 } }), expect.any(String))

    inPacks(() => fireEvent.change(input, { target: { value: '0' } }))
    inPacks(() => fireEvent.click(within(screen.getByTestId('structural-setting-struct-unbraced-length')).getByRole('button', { name: 'Apply to 1 member' })))
    expect(screen.getByRole('alert')).toHaveTextContent('must be a finite positive value')
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('keeps unselected structural members and all nonstructural selection entries out of a bulk write', () => {
    const model = modelOf({ count: 10 })
    const selectedIds = Array.from({ length: 10 }, (_, i) => `beam-${i + 1}`)
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    renderSettings(model, [...selectedIds, 'not-in-model'], submit)
    expect(screen.getByTestId('structural-member-design-settings')).toHaveTextContent('11 selected · 10 structural beam/columns included')
    const boundary = screen.getByLabelText('Boundary condition')
    inPacks(() => {
      fireEvent.keyDown(boundary, { key: 'Enter' })
      fireEvent.keyDown(screen.getByRole('option', { name: 'Cantilever' }), { key: 'Enter' })
      fireEvent.click(within(screen.getByTestId('structural-setting-struct-boundary-condition')).getByRole('button', { name: 'Apply to 10 members' }))
    })
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ elementIds: selectedIds, values: { 'struct.boundary_condition': 'Cantilever' } }), expect.any(String))
  })

  it('does not render settings for a selection without a registered structural beam or column', () => {
    const model = modelOf()
    expect(renderSettings(model, ['missing-id']).container.firstChild).toBeNull()
  })

  it('uses the existing kernel type inheritance contract when a member override is cleared', () => {
    const model = modelOf()
    const initial = elementTypeValue(model.elements, model.elements['beam-1']!, 'struct.moment_gradient_factor')
    expect(initial).toBe(1.25)
    const beam = model.elements['beam-1']!
    const type = model.elements['type-steel-beam']!
    expect(beam.kind).toBe('beam')
    expect(type.kind).toBe('element_type')
    if (beam.kind !== 'beam' || type.kind !== 'element_type') throw new Error('Test fixture invalid')
    const next = inPacks(() => withUpgradePolicy(() => true, () => executeCommand(model, {
      type: 'set_element_values', elementIds: ['beam-1'], values: { 'struct.moment_gradient_factor': null },
    })))
    expect(next.ok).toBe(true)
    if (!next.ok) throw new Error(next.error.message)
    expect(elementTypeValue(next.model.elements, next.model.elements[beam.id]!, 'struct.moment_gradient_factor')).toBe(1)
  })
})
