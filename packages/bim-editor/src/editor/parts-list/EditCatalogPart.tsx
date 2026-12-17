'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, Copy, FlipVertical2, Plus, Redo2, RotateCcw, RotateCw, Save, Trash2, Undo2 } from 'lucide-react'
import {
  CLEARANCE_FACES, CONNECTOR_ROLES, ELECTRICAL_LOAD_CLASSES, allMaterials, connectorEndTypeTable, localBounds, materialOf,
  partTypeDefinitionSchema, partTypeImportReport, partTypeIssues, resolveDim, resolveGeometry, routeServiceChoices,
  type Dim, type ParamDef, type PartConnector, type PartPrimitive, type PartTypeDefinition as Definition,
} from '@permitzip/bim-kernel'
import { Button } from '../../ui/button'
import type { CatalogEntry } from '../model-session'
import { paramKey } from '../part-editor/draft'
import { newId } from '../views-sheets/types'
import { PartPreview } from './PartPreview'

const tabs = ['Parameters', 'Solids', 'Ports', 'Access'] as const
type Tab = typeof tabs[number]
type Change = (patch: Partial<Definition>) => void
const field = 'h-8 min-w-0 w-full rounded-md border bg-background px-2 text-xs text-foreground tabular-nums outline-none focus:border-ring focus:ring-2 focus:ring-ring/25'
const pair = 'grid grid-cols-2 gap-2'
const triple = 'grid grid-cols-3 gap-2'
const words = (text: string) => text.replaceAll('_', ' ')
const replace = <T,>(list: T[], index: number, item: T) => list.map((old, i) => i === index ? item : old)
const omit = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index)
const numberText = (n: number) => +n.toFixed(3)

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <label className="block min-w-0 space-y-1"><span className="block truncate text-muted-foreground" title={name}>{name}</span>{children}</label>
}

function Options<T extends string>({ name, value, choices, change }: {
  name: string; value: T; choices: readonly T[]; change: (v: T) => void
}) {
  return <Field name={name}><select className={field} value={value} onChange={e => change(e.target.value as T)}>
    {choices.map(v => <option value={v} key={v}>{v ? words(v) : 'Default'}</option>)}
  </select></Field>
}

function Material({ name, value, change }: { name: string; value: string; change: (v: string) => void }) {
  const materials = useMemo(() => [...allMaterials()].sort((a,b) => a.name.localeCompare(b.name)), [])
  const swatch = materialOf(value)
  return <Field name={name}><span className="flex items-center gap-2">
    <span className="size-5 shrink-0 rounded border" style={{ background: swatch?.color }} />
    <select className={field} value={value} onChange={e => change(e.target.value)}>
      <option value="">Default</option>
      {value && !swatch && <option value={value}>{value}</option>}
      {materials.map(m => <option value={m.id} key={m.id}>{m.name}</option>)}
    </select>
  </span></Field>
}

// The preview and validation both read the same expression as the saved type.
// Editing only one dimension must leave every other parameter binding intact.
function expression(dim: Dim): string {
  if (typeof dim === 'number') return String(dim)
  if ('formula' in dim) return dim.formula
  return dim.param + (dim.scale == null || dim.scale === 1 ? '' : ' * ' + dim.scale) + (dim.add ? (dim.add > 0 ? ' + ' : ' - ') + Math.abs(dim.add) : '')
}

function Dimension({ name, value, def, change }: { name: string; value: Dim; def: Definition; change: (v: Dim) => void }) {
  const raw = expression(value)
  let result = ''
  if (typeof value !== 'number') {
    try { result = ' = ' + numberText(resolveDim(def, {}, value)) } catch { result = ' …' }
  }
  return <Field name={name + result}>
    <input aria-label={name} className={field} title={raw} list="part-dimension-names" value={raw} onChange={e => {
      const s = e.target.value
      // Keep incomplete expressions (e.g. a trailing decimal) editable.
      change(s !== '' && Number.isFinite(Number(s)) && String(Number(s)) === s ? Number(s) :
        [...def.typeParams, ...def.instanceParams].some(p => p.name === s) ? { param: s } : { formula: s })
    }} />
  </Field>
}

type Vector = [Dim, Dim, Dim]
function VectorFields({ name, value, def, change }: { name: string; value: Vector; def: Definition; change: (v: Vector) => void }) {
  return <div className={triple}>{value.map((v,i) => <Dimension key={i} def={def} name={name + ' ' + 'XYZ'[i]} value={v} change={dim => {
    const next: Vector = [...value]
    next[i] = dim
    change(next)
  }} />)}</div>
}

function Pager({ name, items, index, pick }: { name: string; items: string[]; index: number; pick: (n: number) => void }) {
  if (!items.length) return null
  return <div className="flex items-center gap-1">
    <Button variant="outline" size="icon" aria-label={'Previous ' + name} disabled={index <= 0} onClick={() => pick(index - 1)}><ChevronLeft /></Button>
    <select aria-label={name} className={field} value={index} onChange={e => pick(Number(e.target.value))}>
      {items.map((item, i) => <option key={i} value={i}>{i+1} · {item}</option>)}
    </select>
    <Button variant="outline" size="icon" aria-label={'Next ' + name} disabled={index >= items.length-1} onClick={() => pick(index + 1)}><ChevronRight /></Button>
  </div>
}

const internal = new Set(['size_options_mm','reference_type','size_parameter','connection_types_by_size','retain_base','reference_notes','cut_sheet'])
function Parameters({ def, update }: { def: Definition; update: Change }) {
  const [label, setLabel] = useState('')
  const key = paramKey(label)
  const exists = [...def.typeParams,...def.instanceParams].some(p => p.name === key)
  const render = (p: ParamDef, instance = false) => {
    const name = p.label + (p.unit && p.unit !== 'none' ? ' (' + p.unit + ')' : '')
    const v = instance ? p.default : def.typeValues[p.name] ?? p.default
    const change = (value: string | number | boolean) => {
      if (instance) return update({ instanceParams: def.instanceParams.map(x => x === p ? { ...x, default: value } : x) })
      const values = { ...def.typeValues, [p.name]: value }
      if (p.name === values.size_parameter && values.connection_types_by_size) {
        const i = String(values.size_options_mm).split(',').map(Number).indexOf(Number(value))
        const connection = String(values.connection_types_by_size).split(',')[i]
        if (connection) values.default_connection_type = connection
      }
      update({ typeValues: values })
    }
    if (p.name === def.typeValues.size_parameter && def.typeValues.size_options_mm) {
      return <Field name={name} key={p.name}><select className={field} value={String(v)} onChange={e => change(Number(e.target.value))}>
        {String(def.typeValues.size_options_mm).split(',').map(mm => <option key={mm} value={mm}>{mm} mm · {numberText(Number(mm)/25.4)} in</option>)}
      </select></Field>
    }
    if (p.kind === 'material' || p.name === 'material_id') return <Material key={p.name} name={name} value={String(v ?? '')} change={change} />
    if (p.kind === 'choice') return <Options key={p.name} name={name} choices={p.choices ?? []} value={String(v ?? '')} change={change} />
    if (p.kind === 'boolean') return <label key={p.name} className="flex items-center gap-2"><input type="checkbox" checked={!!v} onChange={e => change(e.target.checked)} />{name}</label>
    const numeric = p.kind !== 'text'
    return <Field name={name} key={p.name}><input className={field} title={p.name} readOnly={!!p.formula}
      type={numeric && !p.formula ? 'number' : 'text'} step="any" min={p.min} max={p.max}
      value={p.formula ?? (v == null || Number.isNaN(v) ? '' : String(v))}
      onChange={e => change(numeric ? e.target.valueAsNumber : e.target.value)} /></Field>
  }
  return <>
    <Field name="Type name"><input className={field} maxLength={200} value={def.typeName} onChange={e => update({ typeName: e.target.value })} /></Field>
    <div className={pair}>
      <Field name="Family"><input className={field} maxLength={200} value={def.familyName} onChange={e => update({ familyName: e.target.value })} /></Field>
      <Field name="Type mark"><input className={field} maxLength={48} value={def.typeMark ?? ''} onChange={e => update({ typeMark: e.target.value })} /></Field>
    </div>
    <h3 className="border-t pt-3 font-semibold">Type parameters</h3>
    <div className={pair}>{def.typeParams.filter(p => !internal.has(p.name)).map(p => render(p))}</div>
    <div className="flex items-end gap-2">
      <Field name="New length parameter"><input className={field} placeholder="e.g. Collar depth" value={label} onChange={e => setLabel(e.target.value)} /></Field>
      <Button variant="outline" disabled={!key || exists || def.typeParams.length >= 80} onClick={() => {
        if (!key) return
        update({ typeParams: [...def.typeParams, { name: key, kind: 'length', label: label.trim(), unit: 'mm' }], typeValues: { ...def.typeValues, [key]: 100 } })
        setLabel('')
      }}><Plus />Add</Button>
    </div>
    {label && <p className="text-muted-foreground">{!key ? 'Start with a letter and use a short name.' : exists ? 'This parameter already exists.' : 'Use ' + key + ' in dimension formulas.'}</p>}
    {!!def.instanceParams.length && <>
      <h3 className="border-t pt-3 font-semibold">Defaults for new placements</h3>
      <div className={pair}>{def.instanceParams.map(p => render(p, true))}</div>
    </>}
  </>
}

interface EditorFields {
  def: Definition
  update: Change
  index: number
  pick: (n: number) => void
}

const dimensionHelp = <p className="leading-relaxed text-muted-foreground">Enter millimetres or use a parameter name in a formula. Changing a linked dimension to a number fixes its size.</p>

function Solids({ def, update, index, pick }: EditorFields) {
  const list = def.geometry, s = list[index]
  const set = (geometry: PartPrimitive[], target: number) => { update({ geometry }); pick(target) }
  const edit = (next: PartPrimitive) => update({ geometry: replace(list, index, next) })
  const add = (solid: PartPrimitive) => set([...list, solid], list.length)
  const full = list.length >= 64
  return <>
    <Pager name="Solid" items={list.map(g => [g.kind, materialOf(g.material)?.name].filter(Boolean).join(' · '))} index={index} pick={pick} />
    <div className="flex flex-wrap gap-1">
      <Button variant="outline" size="sm" disabled={full} onClick={() => add({ kind: 'box', center: [0,0,0], size: [100,100,100] })}><Plus />Box</Button>
      <Button variant="outline" size="sm" disabled={full} onClick={() => add({ kind: 'cylinder', center: [0,0,0], radius: 50, height: 100, axis: 'z' })}><Plus />Cylinder</Button>
      {s && <>
        <Button variant="ghost" size="icon-sm" aria-label="Duplicate solid" title="Duplicate solid" disabled={full} onClick={() => add(s)}><Copy /></Button>
        <Button variant="ghost" size="icon-sm" aria-label="Delete solid" title="Delete solid" disabled={list.length <= 1} onClick={() => set(omit(list,index), Math.max(0,index-1))}><Trash2 /></Button>
      </>}
    </div>
    {full && <p>All 64 solid slots are in use.</p>}
    {s && <>
      <Material name="Solid material" value={s.material ?? ''} change={value => edit({ ...s, material: value || undefined })} />
      {s.kind !== 'extrusion' && <VectorFields name="Center" value={s.center} def={def} change={center => edit({ ...s, center })} />}
      {s.kind === 'box' && <VectorFields name="Size" value={s.size} def={def} change={size => edit({ ...s, size })} />}
      {s.kind === 'cylinder' && <div className={triple}>
        <Dimension name="Radius" value={s.radius} def={def} change={radius => edit({ ...s, radius })} />
        <Dimension name="Height" value={s.height} def={def} change={height => edit({ ...s, height })} />
        <Options name="Axis" choices={['x','y','z'] as const} value={s.axis} change={axis => edit({ ...s, axis })} />
      </div>}
      {s.kind === 'extrusion' && <>
        <div className={pair}>
          <Dimension name="Base Z" value={s.z} def={def} change={z => edit({ ...s, z })} />
          <Dimension name="Height" value={s.height} def={def} change={height => edit({ ...s, height })} />
        </div>
        <details><summary className="cursor-pointer py-2 font-medium">Profile · {s.profile.length} points</summary>
          {s.profile.map(([x,y],i) => <div key={i} className={pair}>
            <Dimension name={'X' + (i+1)} value={x} def={def} change={v => edit({ ...s, profile: replace(s.profile,i,[v,y]) })} />
            <Dimension name={'Y' + (i+1)} value={y} def={def} change={v => edit({ ...s, profile: replace(s.profile,i,[x,v]) })} />
          </div>)}
        </details>
      </>}
      {dimensionHelp}
    </>}
  </>
}

function nextId(prefix: string, list: readonly { id: string }[]) {
  let n = list.length + 1
  while (list.some(item => item.id === prefix+n)) n++
  return prefix+n
}

// Choose the largest exposed piece on the requested side. The overall
// bounding box centre can be empty on stepped bodies and open curbs.
function faceCenter(def: Definition, direction: PartConnector['direction']): Vector | null {
  const axis = direction.findIndex(n => Math.abs(n) === 1)
  if (axis < 0) return null
  const sign = direction[axis]!
  try {
    const body = resolveGeometry(def)
    const extreme = sign > 0 ? 'max' : 'min'
    const limit = localBounds(body)[extreme][axis]
    const surfaces = body.map(g => localBounds([g])).filter(b => b[extreme][axis] === limit)
    const area = (b: typeof surfaces[number]) => b.max.reduce((a, n, i) => i === axis ? a : a * (n - b.min[i]!), 1)
    const face = surfaces.sort((a,b) => area(b) - area(a))[0]
    if (!face) return null
    const coordinate = (i: number) => i === axis ? face[extreme][i]! : (face.min[i]! + face.max[i]!) / 2
    return [coordinate(0), coordinate(1), coordinate(2)]
  } catch {
    return null
  }
}

function newPort(domain: 'duct' | 'pipe' | 'electrical', id: string, def: Definition): PartConnector {
  const direction: PartConnector['direction'] = domain === 'duct' ? [1,0,0] : domain === 'pipe' ? [0,1,0] : [0,0,1]
  const base: PartConnector = { id, label: words(id), domain, position: faceCenter(def, direction) ?? [0,0,0], direction, shape: 'none', systemKind: 'power' }
  if (domain === 'electrical') return { ...base, voltage: 120, poles: 1 }
  if (domain === 'pipe') return { ...base, shape: 'round', systemKind: 'domestic_cold_water', diameter: 12.7, endType: 'plumbing_gas.threaded' }
  return { ...base, shape: 'round', systemKind: 'supply_air', diameter: 152.4, endType: 'mechanical.slip' }
}

function Ports({ def, update, index, pick }: EditorFields) {
  const list = def.connectors, c = list[index]
  const edit = (patch: Partial<PartConnector>) => {
    if (c) update({ connectors: replace(list, index, { ...c, ...patch }) })
  }
  const surface = c && faceCenter(def,c.direction)
  const systems = c ? routeServiceChoices(c.domain) : []
  const ends = c ? connectorEndTypeTable().forDomain(c.domain) : []
  const electrical = c?.domain === 'electrical'
  const power = electrical && c?.systemKind === 'power'
  const directions: Record<string, PartConnector['direction']> = {
    '+X': [1,0,0], '−X': [-1,0,0], '+Y': [0,1,0], '−Y': [0,-1,0], '+Z': [0,0,1], '−Z': [0,0,-1],
  }
  const facing = Object.keys(directions).find(key => directions[key]?.join() === c?.direction.join())
  return <>
    <Pager name="Port" items={list.map(conn => conn.label)} index={index} pick={pick} />
    <div className="flex flex-wrap gap-1">
      {(['duct','pipe','electrical'] as const).map(domain =>
        <Button key={domain} size="sm" variant="outline" className="capitalize" disabled={list.length >= 24} onClick={() => {
          update({ connectors: [...list, newPort(domain, nextId(domain + '_',list), def)] })
          pick(list.length)
        }}><Plus />{domain}</Button>)}
      {c && <Button variant="ghost" size="icon-sm" aria-label="Delete port" title="Delete port" onClick={() => {
        update({ connectors: omit(list,index) })
        pick(Math.max(0,index-1))
      }}><Trash2 /></Button>}
    </div>
    {!c ? <p>Add a connection for a duct, pipe or electrical service.</p> : <>
      <Field name="Port label"><input className={field} value={c.label} maxLength={80} onChange={e => edit({ label: e.target.value })} /></Field>
      <div className={pair}>
        <Field name="Service"><select className={field} value={c.systemKind} onChange={e => {
          const systemKind = e.target.value
          edit({
            systemKind,
            ...(!['outside_air','exhaust_air'].includes(systemKind) && { intake: undefined }),
            ...(electrical && systemKind !== 'power' && { voltage: undefined, poles: undefined, motorHp: undefined, continuous: undefined, loadClass: undefined, flow: undefined }),
          })
        }}>
          {!systems.some(s => s.kind === c.systemKind) && <option value={c.systemKind}>{words(c.systemKind)}</option>}
          {systems.map(s => <option key={s.kind} value={s.kind}>{s.label}</option>)}
        </select></Field>
        <Field name="Facing"><select className={field} value={facing ?? ''} onChange={e => edit({ direction: directions[e.target.value], widthAxis: undefined })}>
          {!facing && <option value="">{c.direction.join(', ')}</option>}
          {Object.keys(directions).map(key => <option key={key}>{key}</option>)}
        </select></Field>
      </div>
      <VectorFields name="Position" value={c.position} def={def} change={position => edit({ position })} />
      {surface && facing && <Button variant="outline" size="sm" onClick={() => edit({ position: surface })}>Center on {facing} face</Button>}
      <div className={pair}>
        {!electrical && <Options name="Profile" choices={['round','rect','none'] as const} value={c.shape} change={shape => edit({
          shape, width: shape === 'rect' ? c.width ?? 150 : undefined, height: shape === 'rect' ? c.height ?? 150 : undefined,
          diameter: shape === 'round' ? c.diameter ?? 100 : undefined, widthAxis: undefined,
        })} />}
        {!!ends.length && <Field name="End type"><select className={field} value={c.endType ?? ''} onChange={e => edit({ endType: e.target.value || undefined })}>
          <option value="">Choose end</option>
          {ends.map(row => <option value={row.id} key={row.id}>{row.label}</option>)}
        </select></Field>}
        {c.shape === 'round' && <Dimension name="Diameter" value={c.diameter ?? 0} def={def} change={diameter => edit({ diameter })} />}
        {c.shape === 'rect' && <>
          <Dimension name="Width" value={c.width ?? 0} def={def} change={width => edit({ width })} />
          <Dimension name="Height" value={c.height ?? 0} def={def} change={height => edit({ height })} />
        </>}
        {power && <>
          <Dimension name="Voltage (V)" value={c.voltage ?? 0} def={def} change={voltage => edit({ voltage })} />
          <Options name="Poles" choices={['','1','2','3']} value={String(c.poles ?? '')} change={v => edit({ poles: v ? Number(v) : undefined })} />
          <Options name="Load class" choices={['',...ELECTRICAL_LOAD_CLASSES]} value={c.loadClass ?? ''} change={v => edit({ loadClass: v || undefined })} />
          <Dimension name="Motor (hp)" value={c.motorHp ?? 0} def={def} change={motorHp => edit({ motorHp: motorHp === 0 ? undefined : motorHp })} />
        </>}
        {(!electrical || power) && <Dimension name={power ? 'Load (VA)' : c.domain === 'duct' ? 'Flow (CFM)' : 'Flow (GPM)'} value={c.flow ?? 0} def={def} change={flow => edit({ flow })} />}
        <Options name="Flow direction" choices={['','in','out','bidirectional'] as const} value={c.flowDirection ?? ''} change={v => edit({ flowDirection: v || undefined })} />
        <Options name="Network role" choices={['',...CONNECTOR_ROLES] as const} value={c.role ?? ''} change={v => edit({ role: v || undefined })} />
      </div>
      {power && <label className="flex gap-2"><input type="checkbox" checked={c.continuous ?? false} onChange={e => edit({ continuous: e.target.checked })} />Continuous load</label>}
      <label className="flex gap-2"><input type="checkbox" checked={c.openAsDesigned ?? false} onChange={e => edit({ openAsDesigned: e.target.checked })} />Open by design</label>
      {dimensionHelp}
    </>}
  </>
}

function Access({ def, update }: { def: Definition; update: Change }) {
  const zones = def.clearances ?? []
  return <>
    <p className="text-muted-foreground">Reserve space for maintenance. Face directions use the part’s local axes.</p>
    {zones.map((z,i) => {
      const edit = (patch: Partial<typeof z>) => update({ clearances: replace(zones,i,{ ...z, ...patch }) })
      return <div className="space-y-2 border-b pb-3" key={z.id}>
        <div className="flex items-center gap-1">
          <input aria-label={'Zone ' + (i+1)} className={field} value={z.name} onChange={e => edit({ name: e.target.value })} />
          <Button variant="ghost" size="icon" aria-label={'Delete ' + z.name} onClick={() => update({ clearances: zones.length > 1 ? omit(zones,i) : undefined })}><Trash2 /></Button>
        </div>
        <div className={pair}>
          <Options name="Face" value={z.face} choices={CLEARANCE_FACES} change={face => edit({ face })} />
          <Dimension name="Depth" def={def} value={z.depth} change={depth => edit({ depth })} />
        </div>
        {z.cite && <div className="text-muted-foreground">{z.cite}</div>}
      </div>
    })}
    <Button variant="outline" disabled={zones.length >= 12} onClick={() => update({ clearances: [...zones, { id: nextId('access_', zones), name: 'Service access', purpose: 'service_access', face: 'front', depth: 900 }] })}><Plus />Add clearance</Button>
    {dimensionHelp}
  </>
}

function inspect(def: Definition) {
  try {
    if (!def.typeName.trim() || !def.familyName.trim()) return { error: 'Enter both the type name and family.' }
    const parsed = partTypeDefinitionSchema.safeParse(def)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!
      return { error: issue.path.join(' · ') + ' — ' + issue.message }
    }
    const issue = partTypeIssues(def)[0]
    if (issue) return { error: issue.message }
    const body = resolveGeometry(def)
    for (const [i,solid] of body.entries()) {
      const dims = solid.kind === 'box' ? solid.size : solid.kind === 'cylinder' ? [solid.radius,solid.height] : [solid.height]
      if (dims.some(n => !Number.isFinite(n) || n <= 0)) return { error: 'Solid ' + (i+1) + ' needs positive dimensions.' }
    }
    for (const z of def.clearances ?? []) {
      if (!(resolveDim(def, {}, z.depth) > 0)) return { error: z.name + ' needs a positive depth.' }
    }
    const { min, max } = localBounds(body)
    const extent = max.map((x,i) => numberText(x - min[i]!)).join(' × ') + ' mm'
    const problem = partTypeImportReport(def).problems[0]
    return { extent, error: problem?.message, port: problem?.connectorId }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Check dimensions and connection sizes.' }
  }
}

interface Props {
  entry: CatalogEntry
  onClose: () => void
  onSave: (entry: CatalogEntry) => string | null
}

export function EditCatalogPart({ entry, onClose, onSave }: Props) {
  const [initial] = useState<Definition>(() => ({ ...entry.definition, typeName: entry.definition.typeName.slice(0,190) + ' · Copy' }))
  const [drafts,setDrafts] = useState([initial])
  const [step,setStep] = useState(0)
  const def = drafts[step]!
  const [tab,setTab] = useState<Tab>('Parameters')
  const [solid,setSolid] = useState(0)
  const [port,setPort] = useState(0)
  const [angle,setAngle] = useState(0)
  const [discard,setDiscard] = useState(false)
  const [failure,setFailure] = useState<string | null>(null)
  const check = useMemo(() => inspect(def), [def])
  const solidIndex = Math.max(0, Math.min(solid,def.geometry.length-1))
  const portIndex = Math.max(0, Math.min(port,def.connectors.length-1))
  const pickPort = (id: string) => { setPort(def.connectors.findIndex(c => c.id === id)); setTab('Ports') }
  function go(next: number) {
    setFailure(null)
    setDiscard(false)
    setStep(next)
  }
  function update(patch: Partial<Definition>) {
    const history = drafts.slice(Math.max(0,step-79),step+1)
    setDrafts([...history, { ...def, ...patch }])
    go(history.length)
  }
  function save() {
    if (check.error) return
    setFailure(onSave({ typeId: newId('part-type'), definition: partTypeDefinitionSchema.parse(def), inModel: false, categoryLabel: entry.categoryLabel }))
  }
  return (
    <section className="flex h-full min-h-0 flex-1 flex-col bg-background text-xs" aria-label="Edit catalog part" onKeyDown={e => {
      e.stopPropagation()
      if (e.key === 'Escape') {
        if (discard) setDiscard(false)
        else if (def !== initial) setDiscard(true)
        else onClose()
      }
    }}>
      <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        <Button variant="ghost" size="sm" aria-label="Back to library" onClick={() => def !== initial ? setDiscard(true) : onClose()}><ArrowLeft /><span className="hidden md:inline">Library</span></Button>
        <div className="min-w-0 flex-1 truncate border-l pl-3 text-sm font-semibold">{def.typeName}</div>
        <Button size="icon-sm" variant="ghost" aria-label="Undo edit" disabled={!step} onClick={() => go(step-1)}><Undo2 /></Button>
        <Button size="icon-sm" variant="ghost" aria-label="Redo edit" disabled={step >= drafts.length-1} onClick={() => go(step+1)}><Redo2 /></Button>
        <Button disabled={!!check.error} onClick={save}><Save />Save copy</Button>
      </header>
      {discard && <div className="flex flex-wrap items-center justify-end gap-2 border-b bg-muted px-3 py-2">
        <strong className="mr-auto">Discard your changes?</strong>
        <Button variant="outline" size="sm" onClick={() => setDiscard(false)}>Keep editing</Button>
        <Button variant="destructive" size="sm" onClick={onClose}>Discard copy</Button>
      </div>}
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(120px,32%)_minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_clamp(350px,32%,440px)] md:grid-rows-1">
        <div className="flex min-h-0 min-w-0 flex-col bg-(--mutiny-panel)">
          <div className="flex items-center justify-end gap-1 px-3 pt-2">
            <span className="mr-auto min-w-0 truncate text-muted-foreground tabular-nums">{check.extent}</span>
            <Button variant="ghost" size="icon-sm" aria-label="Rotate left" onClick={() => setAngle(a => (a & 4) + (a+3)%4)}><RotateCcw /></Button>
            <Button variant="ghost" size="icon-sm" aria-label="Rotate right" onClick={() => setAngle(a => (a & 4) + (a+1)%4)}><RotateCw /></Button>
            <Button variant="ghost" size="icon-sm" aria-label="View opposite side" aria-pressed={angle >= 4} onClick={() => setAngle(a => a ^ 4)}><FlipVertical2 /></Button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center [container-type:size]">
            <PartPreview large definition={check.extent ? def : initial} angle={angle}
              selectedSolid={tab === 'Solids' ? solidIndex : undefined} onPickSolid={tab === 'Solids' ? setSolid : undefined}
              port={tab === 'Ports' ? def.connectors[portIndex]?.id : undefined} onPickPort={tab === 'Ports' ? pickPort : undefined}
              className="aspect-[1.5] w-[min(92%,138cqh)]" />
          </div>
          <p className="hidden px-4 py-3 text-center text-muted-foreground md:block">
            {!check.extent ? 'Showing original until dimensions are valid.' : tab === 'Solids' ? 'Select a solid in the preview or use the list.' :
              tab === 'Ports' ? 'Select a connection point or use the list.' : def.geometry.length + ' solids · ' + def.connectors.length + ' ports'}
          </p>
        </div>
        <div className="flex min-h-0 flex-col border-t md:border-t-0 md:border-l">
          <nav className="flex shrink-0 justify-between gap-1 border-b px-3">
            {tabs.map(t => <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)} className="cursor-pointer border-b-2 border-transparent px-1 py-3 font-medium text-muted-foreground aria-pressed:border-(--mutiny-selection) aria-pressed:text-foreground">{t}</button>)}
          </nav>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" key={tab}>
            <datalist id="part-dimension-names">{[...def.typeParams,...def.instanceParams].filter(p => ['length','number','angle'].includes(p.kind)).map(p => <option key={p.name} value={p.name}>{p.label}</option>)}</datalist>
            {tab === 'Parameters' && <Parameters def={def} update={update} />}
            {tab === 'Solids' && <Solids def={def} update={update} index={solidIndex} pick={setSolid} />}
            {tab === 'Ports' && <Ports def={def} update={update} index={portIndex} pick={setPort} />}
            {tab === 'Access' && <Access def={def} update={update} />}
          </div>
          <div className="max-h-32 shrink-0 overflow-y-auto border-t px-4 py-3 leading-relaxed text-muted-foreground">
            {check.error || failure ? <div role="alert" className="text-destructive">{check.error || failure}
              {check.port && <button type="button" className="ml-2 cursor-pointer underline" onClick={() => pickPort(check.port!)}>Inspect port</button>}
            </div> : 'Saves a new project type. The original and its placements stay unchanged.'}
          </div>
        </div>
      </div>
    </section>
  )
}
