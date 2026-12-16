/** @jest-environment node */
import { oneLineSpecFromModel } from '@permitzip/bim-pack-electrical'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { createShowcaseDemoModel } from '@permitzip/bim-first-party/seed'
import { formatParam, previewPartReloadImpact, resolveField, type PartInstance, type PartTypeElement } from '@permitzip/bim-kernel'
import { displayText, inspectorSections, planParameterEdit } from '../src/editor/inspector/parameter-model'

test('the live transformer offers grounding controls, keeps kVA precision and saves only edited values', () => {
  installFirstPartyAddOns()
  const { elements } = createShowcaseDemoModel()
  const part = elements['t-1'] as PartInstance
  const { definition } = elements[part.typeId] as PartTypeElement
  const fields = inspectorSections(definition, [], { part, elements }).flatMap((s) => s.parameters)
  const rating = fields.find((f) => f.name === 'kva')!
  const rated = { ...(elements[part.typeId] as PartTypeElement), definition: { ...definition, typeValues: { ...definition.typeValues, kva: 112.625 } } }
  expect(resolveField({ ...elements, [part.typeId]: rated }, part.id, 'kva')).toMatchObject({ value: 112.625, text: '112.625' })
  expect(resolveField({ ...elements, [part.typeId]: rated }, part.id, 'param.kva').text).toBe('112.625')
  expect(displayText(rating, 112.5)).toBe('112.5')
  expect(rating.displayUnit).toBe('kVA')
  expect(formatParam(rating.def, 112.5)).toBe('112.5 kVA')
  expect(fields.find((f) => f.name === 'electrical.secondary_bond')?.choices).toEqual(['Automatic', 'At transformer', 'At first disconnect', 'Hide'])
  const edits = { 'electrical.secondary_bond': 'At transformer', 'electrical.grounding_electrode_conductor': '#4 Cu' }
  expect(planParameterEdit(definition, part, fields, edits, 'instance')).toEqual({ packValues: edits, values: {}, declare: [] })
})

test('the model-based one-line does not infer a secondary bond from a primary wye or voltage alone', () => {
  installFirstPartyAddOns()
  const model = createShowcaseDemoModel()
  const part = model.elements['t-1'] as PartInstance
  const type = model.elements[part.typeId] as PartTypeElement
  const state = (typeName: string) => ({
    ...model,
    elements: { [part.id]: part, [type.id]: { ...type, definition: { ...type.definition, typeName } } },
  })
  const node = (name: string) => oneLineSpecFromModel(state(name)).spec?.roots.find((r) => r.name === 'T-1')
  expect(node('480D-208Y/120V')?.ground).toBeUndefined()
  expect(node('480D-208Y/120V')?.ratings).toContain('VERIFY BOND LOCATION')
  for (const name of ['480Y/277V-208V', '480V-208V', '208Y/120V primary - 208 delta secondary', '208Y/120V-208Δ', '208Y/120V-208V']) {
    const transformer = node(name)
    expect(transformer).toBeDefined()
    expect(transformer?.ground).toBeUndefined()
    expect(transformer?.ratings?.join(' ')).not.toMatch(/GEC|BOND/)
  }
})

test('explicit secondary system takes priority over the winding name in either notation', () => {
  installFirstPartyAddOns()
  const model = createShowcaseDemoModel()
  const part = model.elements['t-1'] as PartInstance
  const type = model.elements[part.typeId] as PartTypeElement
  const node = (secondary: string) => {
    const t = { ...type, definition: { ...type.definition, typeValues: { ...type.definition.typeValues, secondary_system: secondary } } }
    return oneLineSpecFromModel({ ...model, elements: { [part.id]: part, [type.id]: t } }).spec?.roots.find((r) => r.name === 'T-1')
  }
  for (const system of ['120/208Y 3PH 4W', '208Y/120V 3PH 4W']) {
    expect(node(system)?.ground).toBeUndefined()
    expect(node(system)?.ratings).toContain('VERIFY BOND LOCATION')
  }
  for (const system of ['208V 3PH 3W', '208V 3PH 4W']) {
    expect(node(system)).toBeDefined()
    expect(node(system)?.ratings?.join(' ')).not.toMatch(/GEC|BOND/)
  }
})

test('reloading the legacy transformer rating as kVA preserves its default', () => {
  installFirstPartyAddOns()
  const model = createShowcaseDemoModel()
  const part = model.elements['t-1'] as PartInstance
  const { definition } = model.elements[part.typeId] as PartTypeElement
  const typeParams = definition.typeParams.map(p => p.name === 'kva' ? { ...p, unit: 'kVA' as const } : p)
  const impact = previewPartReloadImpact(model, part.typeId, part.id, { ...definition, typeParams })
  expect(impact).toMatchObject({ status: 'review', defaults: { total: 0 } })
})
