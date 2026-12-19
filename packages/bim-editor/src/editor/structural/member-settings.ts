import { elementClass, elementValueSource, fieldProviderRegistry, type BimElement, type FieldDef, type ModelState, type ParamValue } from '@permitzip/bim-kernel'
import { convert, type UnitCode } from '@permitzip/bim-units'

/** Structural member values surfaced by the Inspector. Project settings and legacy E are intentionally excluded. */
export const STRUCTURAL_MEMBER_SETTING_KEYS = [
  'struct.section',
  'struct.grade',
  'struct.section_behavior',
  'struct.boundary_condition',
  'struct.top_flange_continuously_restrained',
  'struct.bottom_flange_continuously_restrained',
  'struct.unbraced_length',
  'struct.moment_gradient_factor',
  'struct.serviceability.relative_deflection_limit',
  'struct.serviceability.absolute_deflection_limit',
] as const

/** Only these member defaults are offered from this surface; `struct.elastic_modulus` remains a legacy field. */
export const STRUCTURAL_MEMBER_TYPE_SETTING_KEYS = STRUCTURAL_MEMBER_SETTING_KEYS

export interface StructuralMember {
  readonly element: BimElement
  readonly classId: string
}

export interface StructuralMemberField {
  readonly key: (typeof STRUCTURAL_MEMBER_SETTING_KEYS)[number]
  readonly def: FieldDef
  readonly applicable: readonly StructuralMember[]
}

export interface StructuralFieldAggregate {
  readonly state: 'common' | 'mixed' | 'unset' | 'not_applicable'
  readonly value: ParamValue | undefined
  readonly applicableCount: number
  readonly selectedCount: number
  readonly notApplicableCount: number
  readonly instanceCount: number
  readonly inheritedCount: number
  readonly unsetCount: number
  readonly overrideCount: number
}

const EDITABLE_VALUE_WRITER = (field: FieldDef): boolean => field.writer.kind === 'command' && field.writer.command === 'set_element_values'

/** Structural beam/column selection and the fields registered for its classes. */
export function structuralMembersOf(model: ModelState, selectedIds: readonly string[]): { readonly members: readonly StructuralMember[]; readonly fields: readonly StructuralMemberField[] } {
  const members: StructuralMember[] = []
  const seen = new Set<string>()
  for (const id of selectedIds) {
    if (seen.has(id)) continue
    seen.add(id)
    const element = model.elements[id]
    if (!element || (element.kind !== 'beam' && element.kind !== 'column')) continue
    const classId = elementClass(model.elements, element)
    if (!classId?.startsWith('struct.')) continue
    members.push({ element, classId })
  }

  const registry = fieldProviderRegistry()
  const fields: StructuralMemberField[] = []
  for (const key of STRUCTURAL_MEMBER_SETTING_KEYS) {
    const applicable = members.filter((member) => {
      const field = registry.field(member.classId, key)
      return field !== undefined && EDITABLE_VALUE_WRITER(field)
    })
    if (applicable.length === 0) continue
    const def = registry.field(applicable[0]!.classId, key)
    if (def) fields.push({ key, def, applicable })
  }
  return { members, fields }
}

/** Resolves the instance-over-type contract for one selected value. */
export function aggregateStructuralField(model: ModelState, members: readonly StructuralMember[], selectedCount: number, key: string): StructuralFieldAggregate {
  const registry = fieldProviderRegistry()
  const applicable = members.filter((member) => registry.field(member.classId, key) !== undefined)
  const sources = applicable.map(({ element }) => elementValueSource(model.elements, element, key))
  const values = sources.map((source) => source.value)
  const first = values[0]
  const same = values.every((value) => value === first)
  const hasUnset = values.some((value) => value === undefined)
  const allUnset = values.every((value) => value === undefined)
  const state: StructuralFieldAggregate['state'] = applicable.length === 0
    ? 'not_applicable'
    : allUnset
      ? 'unset'
      : same && !hasUnset
        ? 'common'
        : 'mixed'
  const instanceCount = sources.filter((source) => source.from === 'instance').length
  const inheritedCount = sources.filter((source) => source.from === 'type').length
  const unsetCount = sources.filter((source) => source.from === null).length
  return {
    state,
    value: state === 'common' ? first : undefined,
    applicableCount: applicable.length,
    selectedCount,
    notApplicableCount: selectedCount - applicable.length,
    instanceCount,
    inheritedCount,
    unsetCount,
    overrideCount: sources.filter((source) => source.from === 'instance' && source.overridesType).length,
  }
}

export function aggregateSourceWords(aggregate: StructuralFieldAggregate): string {
  const words = [
    aggregate.instanceCount > 0 ? `${aggregate.instanceCount} member value${aggregate.instanceCount === 1 ? '' : 's'}` : null,
    aggregate.inheritedCount > 0 ? `${aggregate.inheritedCount} inherited` : null,
    aggregate.unsetCount > 0 ? `${aggregate.unsetCount} unset` : null,
  ].filter((v): v is string => v !== null)
  if (words.length === 0) return 'No applicable members'
  if (words.length === 1) {
    if (aggregate.overrideCount > 0) return `${words[0]} (${aggregate.overrideCount} override${aggregate.overrideCount === 1 ? '' : 's'})`
    if (aggregate.inheritedCount > 0) return `${words[0]} from type`
  }
  return `Sources vary: ${words.join(', ')}`
}

export function validateStructuralMemberValue(field: FieldDef, value: ParamValue | null): string | null {
  if (value === null) return null
  if (field.valueType === 'choice') {
    if (typeof value !== 'string' || !(field.choices ?? []).includes(value)) return `Choose a listed ${field.label.toLowerCase()}.`
  } else if (field.valueType === 'boolean') {
    if (typeof value !== 'boolean') return `${field.label} must be Yes or No.`
  } else if (field.valueType === 'quantity') {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return `${field.label} must be a finite positive value${field.unit ? ` in ${field.unit}` : ''}.`
  } else {
    return `${field.label} is not an editable structural setting.`
  }
  return null
}

/** Convert a displayed numeric value to the field's declared stored unit and validate it. */
export function structuralQuantityValue(field: FieldDef, input: string, displayUnit: UnitCode): { readonly value?: number; readonly error?: string } {
  const numeric = Number(input.trim())
  if (input.trim() === '' || !Number.isFinite(numeric)) return { error: `${field.label} needs a finite number.` }
  if (!field.unit) return { error: `${field.label} has no declared unit.` }
  let value: number
  try {
    value = convert(numeric, displayUnit, field.unit as UnitCode)
  } catch {
    return { error: `${displayUnit} is not compatible with ${field.unit}.` }
  }
  const error = validateStructuralMemberValue(field, value)
  return error ? { error } : { value }
}
