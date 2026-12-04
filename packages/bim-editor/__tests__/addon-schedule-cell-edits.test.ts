/** @jest-environment node */
import { FIELD_PROVIDER_POINT, PARAMETER_SET_POINT, type ScheduleDefinitionV2 } from '@permitzip/bim-kernel'
import { bindModelPacks, contribute, definePack, PackSet, unbindModelPacks } from '@permitzip/bim-kernel/packs'
import { V1_SCHEDULE_PROFILE_ID } from '@permitzip/bim-kernel/schedules'
import { kernelScheduleEvaluator } from '@permitzip/bim-sync'
import { commit, levelRecord, modelOf, openingRecord, wallRecord } from '../../bim-kernel/__tests__/q7-fixtures'
import { KernelCellPlanner } from '../src/editor/schedules/schedule-planner'

const MODEL_ID = 'provider-door-schedule'
const finish = 'doorqa.finish'
const trim = 'doorqa.trim'
const inspected = 'doorqa.inspected'
const viewId = 'door-review'

const addon = definePack({ id: 'doorqa', name: 'Synthetic door review', version: '1.0.0', kernel: '^1.0.0' }, [
  contribute(PARAMETER_SET_POINT, [{ id: 'doorqa.parameters', label: 'Synthetic values', parameters: [
    { key: finish, label: 'Fixture finish', classes: ['arch.door'], valueType: 'text' },
  ] }]),
  contribute(FIELD_PROVIDER_POINT, [{ id: 'doorqa.fields', provider: { id: 'doorqa.fields', fields: [
    { path: trim, label: 'Fixture trim', classes: ['arch.door'], valueType: 'text',
      writer: { kind: 'command', command: 'set_element_values', argument: finish },
      read: (el) => el.kind === 'opening' ? String(el.values?.[finish] ?? '') : null },
    { path: inspected, label: 'Inspection', classes: ['arch.door'], valueType: 'text',
      writer: { kind: 'none', reason: 'Reviewed separately.' }, read: () => 'Fixture' },
  ] } }]),
])

const definition: ScheduleDefinitionV2 = {
  name: 'Door review', source: { kind: 'classes', classes: ['arch.door'], includeSubclasses: false },
  columns: [{ id: 'trim', kind: 'field', path: trim }, { id: 'inspection', kind: 'field', path: inspected }],
  filters: [], sort: [], groups: [], grandTotals: false, itemize: true, presentation: { kind: 'list' }, display: { textSizeMm: 2.5, emptyText: 'NONE' },
}

function model(def: ScheduleDefinitionV2 = definition) {
  const start = modelOf([
    levelRecord(), wallRecord('host', { x: 0, y: 0 }, { x: 5000, y: 0 }),
    openingRecord('door', 'host', 'door', 900, 2100), openingRecord('other-door', 'host', 'door', 900, 2100, 3300),
  ], MODEL_ID)
  const marked = commit(start, { type: 'set_element_values', elementIds: ['door'], values: { [finish]: 'Satin' } })
  return commit(marked, { type: 'create_view', viewId, name: def.name, viewType: 'schedule', props: { scheduleV2: def } })
}

beforeEach(() => bindModelPacks(MODEL_ID, PackSet.create([addon])))
afterEach(() => unbindModelPacks(MODEL_ID))

it('plans and saves the add-on value the server advertised as editable but keeps its read-only column locked', () => {
  const before = model()
  const evaluator = kernelScheduleEvaluator()
  const opened = evaluator.open(before, { viewId })
  if (!opened.ok) throw new Error(opened.message)
  const rows = opened.instance.rows()
  expect(rows.columns.map(({ id, writer }) => ({ id, writer }))).toEqual([
    { id: 'trim', writer: { scope: 'instance' } }, { id: 'inspection', writer: null },
  ])
  const planner = new KernelCellPlanner({ model: () => before })
  const edit = { rowKey: 'door', columnId: 'trim', value: 'Brushed' }
  const planned = planner.plan(rows, { source: 'type', edits: [edit] })
  expect(planned.refusals).toEqual([])
  expect(planned.command).toEqual({ type: 'set_element_values', elementIds: ['door'], values: { [finish]: 'Brushed' } })
  if (!planned.command) throw new Error('No schedule edit planned')
  const after = commit(before, planned.command)
  expect(after.elements.door).toMatchObject({ values: { [finish]: 'Brushed' } })
  expect(after.elements['other-door']).toBe(before.elements['other-door'])
  const reopened = evaluator.open(after, { viewId })
  if (!reopened.ok) throw new Error(reopened.message)
  const updatedRows = reopened.instance.rows()
  const cells = updatedRows.values.get('trim')
  expect(cells?.values[updatedRows.rowKeys.indexOf('door')]).toBe('Brushed')

  const locked = planner.plan(rows, { source: 'type', edits: [{ ...edit, columnId: 'inspection' }] })
  expect(locked).toMatchObject({ command: null, refusals: [{ reason: 'Reviewed separately.' }] })
})

it('invalidates the edit session when the same model loses its add-on', () => {
  const before = model()
  const opened = kernelScheduleEvaluator().open(before, { viewId })
  if (!opened.ok) throw new Error(opened.message)
  const rows = opened.instance.rows()
  const planner = new KernelCellPlanner({ model: () => before })
  const batch = { source: 'type', edits: [{ rowKey: 'door', columnId: 'trim', value: 'Brushed' }] } as const
  expect(planner.plan(rows, batch).command).not.toBeNull()
  bindModelPacks(MODEL_ID, PackSet.create([]))
  expect(planner.plan(rows, batch)).toMatchObject({ command: null, refusals: [{ reason: expect.stringContaining(trim) }] })
  expect(kernelScheduleEvaluator().open(before, { viewId }).ok).toBe(false)
})

it('does not reinterpret a legacy-profile schedule or another model with the opt-in provider', () => {
  const modelWithPack = model()
  const evaluator = kernelScheduleEvaluator()
  const open = evaluator.open(modelWithPack, { viewId })
  if (!open.ok) throw new Error(open.message)
  const rows = open.instance.rows()
  const cases = [model({ ...definition, display: { ...definition.display, profile: V1_SCHEDULE_PROFILE_ID } }), { ...modelWithPack, modelId: 'without-provider' }]
  const batch = { source: 'type', edits: [{ rowKey: 'door', columnId: 'trim', value: 'Brushed' }] } as const
  for (const other of cases) {
    expect(evaluator.open(other, { viewId }).ok).toBe(false)
    const planner = new KernelCellPlanner({ model: () => other })
    expect(planner.plan(rows, batch)).toMatchObject({ command: null, refusals: [{ reason: expect.stringContaining(trim) }] })
  }
})

it('saves a first-party Loads quantity alongside its computed status column', () => {
  const loadId = 'load-FD-1'
  const otherId = 'load-FD-2'
  const loadsViewId = 'loads-grid'
  const loadsDefinition: ScheduleDefinitionV2 = {
    ...definition,
    name: 'Loads',
    source: { kind: 'classes', classes: ['mep.load_point'], includeSubclasses: true },
    columns: [{ id: 'dfu', kind: 'field', path: 'load.dfu' }, { id: 'status', kind: 'field', path: 'load.status' }],
  }
  const start = modelOf([levelRecord()], 'first-party-loads-grid')
  const loads = commit(start, { type: 'create_load', loads: [
    { id: loadId, mark: 'FD-1', values: { dfu: 3 } },
    { id: otherId, mark: 'FD-2', values: { dfu: 4 } },
  ] })
  const before = commit(loads, { type: 'create_view', viewId: loadsViewId, name: loadsDefinition.name, viewType: 'schedule', props: { scheduleV2: loadsDefinition } })
  const evaluator = kernelScheduleEvaluator()
  const opened = evaluator.open(before, { viewId: loadsViewId })
  if (!opened.ok) throw new Error(opened.message)
  const rows = opened.instance.rows()
  expect(rows.columns.map(({ id, writer }) => ({ id, writer }))).toEqual([
    { id: 'dfu', writer: { scope: 'instance' } }, { id: 'status', writer: null },
  ])
  expect(rows.values.get('dfu')?.values[rows.rowKeys.indexOf(loadId)]).toBe(3)

  const planner = new KernelCellPlanner({ model: () => before })
  const planned = planner.plan(rows, { source: 'type', edits: [{ rowKey: loadId, columnId: 'dfu', value: 5 }] })
  expect(planned.refusals).toEqual([])
  expect(planned.command).toMatchObject({ type: 'edit_load_point', loadId, values: { dfu: 5 } })
  if (!planned.command) throw new Error('No load edit planned')
  const after = commit(before, planned.command)
  expect(after.elements[loadId]).toMatchObject({ values: { dfu: 5 } })
  expect(after.elements[otherId]).toBe(before.elements[otherId])
  const reopened = evaluator.open(after, { viewId: loadsViewId })
  if (!reopened.ok) throw new Error(reopened.message)
  const updatedRows = reopened.instance.rows()
  expect(updatedRows.values.get('dfu')?.values[updatedRows.rowKeys.indexOf(loadId)]).toBe(5)
  expect(planner.plan(rows, { source: 'type', edits: [{ rowKey: loadId, columnId: 'status', value: 'Placed' }] }))
    .toMatchObject({ command: null, refusals: [{ columnId: 'status' }] })
})
