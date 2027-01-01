import { electricalLinkDesign } from '../catalog/feeder-types'
import { linkLoad } from './link-load'
import { MAX_SERVICE_BATCH_STEPS, executeCommand, isLiveElement, linkAdapterId, livePartType, paramValue, serviceById, serviceLinkCommandSchema, sourceTradeOf, type Command, type ConductorSet, type ModelState, type ServiceLink, type ServiceLinkCommand } from '@permitzip/bim-kernel'
import { declaredWireway, distributionKindOf, electricalConnectorIds, hasSwitchboardName, isDistributionPart } from '../connections/systems'
import { describeCircuit, existingCircuitRefusal, panelSchedule } from '../connections/panel'

/**
 * What the circuit dialogs send, worked out before anything is sent: the
 * commands in order, dry-run through the kernel on the current model, so the
 * dialog can say the plain reason it would be refused (or what it will make)
 * while the person is still choosing. Membership is only what the person
 * selected (internal design note): nothing here adds a member.
 */

export interface CircuitPlan {
  readonly ok: true
  /** One submission, including when a device leaves another circuit first. */
  readonly commands: readonly [Command]
  /** The undo label for this edit ("add 4 receptacles to L1-3"). */
  readonly label: string
  /** What it makes, in words: "L1-3 (phase B): 4 devices, 720 VA". */
  readonly summary: string
  /** The circuit or feeder it ends on. */
  readonly linkId: string
}

export interface CircuitRefusal {
  readonly ok: false
  readonly reason: string
}

export type CircuitPlanResult = CircuitPlan | CircuitRefusal

function link(model: ModelState, id: string): ServiceLink | null {
  const el = model.elements[id]
  return el?.kind === 'service_link' ? el : null
}

function electricalBranch(candidate: ServiceLink | null): candidate is ServiceLink {
  return isLiveElement(candidate) && linkAdapterId(candidate) === 'electrical' && candidate.role === 'branch'
}

function markedBus(circuit: ServiceLink): boolean {
  return electricalLinkDesign(circuit)?.feederType?.trim().toUpperCase() === 'BUS'
}

function electricalSource(model: ModelState, id: string): boolean {
  const source = model.elements[id]
  return source?.kind === 'part' && sourceTradeOf(model.elements, source)?.adapter.trade === 'electrical'
}

/** An unreadable section is still distribution equipment. A generator's
 * branch serves its accessories, independently of the power it supplies. */
function deviceMember(model: ModelState, id: string): boolean {
  const part = model.elements[id]
  if (part?.kind !== 'part') return false
  const type = livePartType(model.elements, part)
  if (!type) return false
  const kind = distributionKindOf(type, part)
  const distribution = isDistributionPart(model.elements, part)
  // A switchboard's section label can name its equipment instead of the board.
  if (kind === 'generator' || kind === 'switchboard' || (kind && hasSwitchboardName(type))) {
    if (distribution && part.feeds?.some(id => link(model, id)?.source.port === 'bus')) return false
    if (Object.entries(part.served ?? {}).some(([port, id]) => {
      const incoming = link(model, id)
      if (!incoming) return false
      // An idle section can still have a bus connection after a type edit
      // removes its phase count. A controls port named bus is not power.
      // A sole bus terminal can be stored as a feeder instead of a branch.
      const powerLink = linkAdapterId(incoming) === 'electrical' && (incoming.role === 'branch' || incoming.role === 'feeder')
      const busInput = incoming.role === 'feeder' || /^bus(?:$|[ _-]|\d|bar|tie)/i.test(port)
      return markedBus(incoming) || (powerLink && busInput &&
        electricalConnectorIds(model.elements, part).includes(port))
    })) return false
  }
  return kind === 'generator' || !distribution
}

// Ordinary branches were made with physical connectors. Keep their stored
// memberships even after a type edit renames or removes a connector.
function connectionKind(model: ModelState, circuit: ServiceLink, id: string): 'power' | 'other' | 'mixed' | 'unknown' {
  const part = model.elements[id]
  if (part?.kind !== 'part') return 'other'
  const ports = Object.keys(part.served ?? {}).filter(key => part.served?.[key] === circuit.id)
  const declared = livePartType(model.elements, part)?.definition.connectors
  const signal = (key: string) => declared?.some(c => c.id === key && serviceById(c.systemKind)?.medium === 'signal')
  // A type edit can repurpose a stored power terminal as a signal.
  if (!circuit.adapter) return ports.some(signal) ? 'mixed' : 'power'
  // Numbered breaker positions identify a physical supply even if the
  // current project standard can no longer read that panel.
  if (circuit.source.positions.length === 0 && !electricalSource(model, circuit.source.elementId)) {
    const source = model.elements[circuit.source.elementId]
    if (source?.kind !== 'part') return 'unknown'
    // The stored feeder still identifies the supply after a meter or panel
    // loses its phase count, even if neither terminal has its old name.
    const fed = Object.values(source.served ?? {}).some(id => {
      const incoming = link(model, id)
      return incoming?.role === 'feeder' && linkAdapterId(incoming) === 'electrical'
    })
    if (!fed && !isDistributionPart(model.elements, source)) {
      const type = livePartType(model.elements, source)
      if (!type) return 'unknown'
      const def = type.definition
      // A generator's default link port is "load" even when the declared
      // output has a different ID. A relay's logical output is not power.
      const power = electricalConnectorIds(model.elements, source)
      const output = def.connectors.some(c => (c.role === 'source' || c.flowDirection === 'out') && power.includes(c.id))
      const supply = declaredWireway(type) || !deviceMember(model, source.id) || (def.category === 'electrical_equipment' &&
        ['phases', 'voltage_system', 'secondary_voltage', 'secondary_system', 'kva', 'kva_rating'].some(key => paramValue(def, source.values, key) !== undefined))
      if (!output && !power.includes(circuit.source.port) && !supply) return 'other'
    }
  }
  // The adapter includes the implicit equipment port when applicable. A
  // declared signal can also be named power, so its name is not sufficient.
  const power = new Set(electricalConnectorIds(model.elements, part))
  if (!ports.some(key => power.has(key))) {
    // Preserve a separate signal link. A missing connector, by contrast,
    // could be an old power port that a type edit left behind.
    return ports.length > 0 && ports.every(signal) ? 'other' : 'unknown'
  }
  return ports.every(key => power.has(key)) ? 'power' : 'mixed'
}

const mixedConnection: CircuitRefusal = { ok: false, reason: 'Check the device’s connectors. A circuit uses a connector that cannot be identified as power.' }

/** Group just the selected devices by their existing electrical circuits. */
function deviceMemberships(model: ModelState, memberIds: readonly string[], action: 'move' | 'remove') {
  const byLink = new Map<string, string[]>()
  for (const id of memberIds) {
    const part = model.elements[id]
    if (part?.kind !== 'part' || !deviceMember(model, id)) continue
    for (const linkId of new Set(Object.values(part.served ?? {}))) {
      const current = link(model, linkId)
      if (!electricalBranch(current)) continue
      const kind = connectionKind(model, current, id)
      // Remove can leave an unidentified link alone. Moving could then put
      // the device on two circuits. Never detach a mixed link as a unit.
      if (kind === 'other' || (kind === 'unknown' && action === 'remove')) continue
      if (kind !== 'power') return null
      const group = byLink.get(linkId)
      if (group) group.push(id)
      else byLink.set(linkId, [id])
    }
  }
  return byLink
}

/** Why a command would move or renumber an existing circuit (it keeps its panel and number on a renovation), or null. */
export function existingCircuitBlock(model: ModelState, c: Command): string | null {
  if (c.type === 'edit_service_link') {
    const l = link(model, c.linkId)
    return l ? existingCircuitRefusal(model.elements, l, { ...(c.sourceId ? { sourceId: c.sourceId } : {}), ...(c.positions ? { positions: c.positions } : {}) }) : null
  }
  if (c.type === 'reposition_service_links') {
    for (const m of c.moves) {
      const l = link(model, m.linkId)
      const why = l ? existingCircuitRefusal(model.elements, l, { positions: m.positions }) : null
      if (why) return why
    }
  }
  return null
}

/** Run the commands one after another on a copy of the model; the first refusal wins. */
export function dryRun(model: ModelState, commands: readonly Command[]): { ok: true; model: ModelState } | CircuitRefusal {
  let at = model
  for (const c of commands) {
    const locked = existingCircuitBlock(at, c)
    if (locked) return { ok: false, reason: locked }
    const r = executeCommand(at, c)
    if (!r.ok) return { ok: false, reason: r.error.message }
    at = r.model
  }
  return { ok: true, model: at }
}

function circuitName(model: ModelState, linkId: string): string {
  const l = link(model, linkId)
  return l ? describeCircuit(model.elements, l).name : linkId
}

function summaryOf(after: ModelState, linkId: string): string {
  const l = link(after, linkId)
  if (!l) return ''
  const c = describeCircuit(after.elements, l)
  const phases = c.phases.length === 0 ? '' : c.phases.length === 1 ? ` (phase ${c.phases[0]})` : ` (${c.phases.join(', ')})`
  const breaker = c.ratingA ? `, ${c.ratingA} A breaker` : ''
  if (c.role === 'feeder') return `${c.name}${phases}${breaker}`
  return `${c.name}${phases}: ${plural(c.members.length, 'device', 'devices')}, ${Math.round(linkLoad(after, linkId)?.inventory.va ?? 0)} VA${breaker}`
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

export type CircuitTarget =
  | { readonly kind: 'new'; readonly linkId: string; readonly positions: readonly number[] | null; readonly ratingA: number | null; readonly description: string }
  | { readonly kind: 'existing'; readonly linkId: string }

/** A move must never save the removals if the destination refuses the devices. */
function membershipPlan(
  model: ModelState,
  steps: ServiceLinkCommand[],
  describe: (after: ModelState) => Pick<CircuitPlan, 'label' | 'summary' | 'linkId'>,
): CircuitPlanResult {
  const first = steps[0]
  if (!first) return { ok: false, reason: 'Nothing changed.' }
  if (steps.length > MAX_SERVICE_BATCH_STEPS) return { ok: false, reason: 'This selection changes too many circuits at once. Select fewer devices.' }
  for (const step of steps) {
    const checked = serviceLinkCommandSchema.safeParse(step)
    if (!checked.success) {
      const issue = checked.error.issues[0]
      return { ok: false, reason: issue?.code === 'too_big' && (issue.path[0] === 'members' || issue.path[0] === 'elementIds')
        ? `Choose at most ${issue.maximum} devices per circuit in one change.`
        : issue?.message ?? 'Check the selected circuits.' }
    }
  }
  const run = dryRun(model, steps)
  if (!run.ok) return run
  const result = describe(run.model)
  const command: Command = steps.length === 1 ? first : { type: 'batch_service_links', commands: steps, label: result.label.slice(0, 160) }
  return { ok: true, commands: [command], ...result }
}

/**
 * Put the selected loads on a circuit of `panelId`: a new one in the slots
 * given (or the free ones that best balance the phases), or an existing one. Loads already
 * on another circuit come off it first, in the same plan.
 */
export function planAddToCircuit(model: ModelState, memberIds: readonly string[], panelId: string, target: CircuitTarget): CircuitPlanResult {
  if (memberIds.length === 0) return { ok: false, reason: 'Select the devices to circuit first.' }
  if (!electricalSource(model, panelId)) return { ok: false, reason: 'Choose an electrical branch circuit on a panel with a readable supply.' }
  const already = target.kind === 'existing' ? link(model, target.linkId) : null
  // A device already on this circuit may have a separate standby connection.
  const present = new Set<string>(already?.members.map(m => m.elementId))
  const incoming = memberIds.filter(id => !present.has(id))
  const commands: ServiceLinkCommand[] = []
  for (const id of incoming) {
    if (model.elements[id]?.kind !== 'part') return { ok: false, reason: `${id} is not a placed part.` }
    if (!deviceMember(model, id)) return { ok: false, reason: 'Use a feeder to connect distribution equipment.' }
  }
  const leaving = deviceMemberships(model, incoming, 'move')
  if (!leaving) return mixedConnection
  for (const [linkId, ids] of leaving) commands.push({ type: 'remove_link_members', linkId, elementIds: ids })
  if (target.kind === 'existing') {
    if (!already) return { ok: false, reason: 'That circuit is gone; pick another.' }
    if (!electricalBranch(already) || markedBus(already) || !already.members.every(m => deviceMember(model, m.elementId) && connectionKind(model, already, m.elementId) === 'power')) return { ok: false, reason: 'Choose an electrical branch circuit for these devices.' }
    if (already.source.elementId !== panelId) return { ok: false, reason: 'That circuit is on a different panel. Pick a circuit on the selected panel.' }
    if (incoming.length === 0) return { ok: false, reason: `Everything selected is already on this circuit.` }
    commands.push({
      type: 'add_link_members', linkId: target.linkId,
      expectedSourceTrade: 'electrical',
      members: incoming.map((elementId) => ({ elementId })),
    })
  } else {
    commands.push({
      type: 'create_service_link',
      linkId: target.linkId,
      sourceId: panelId,
      expectedSourceTrade: 'electrical',
      ...(target.positions ? { positions: [...target.positions] } : {}),
      members: memberIds.map((elementId) => ({ elementId })),
      ...(target.description.trim() ? { description: target.description.trim() } : {}),
      ...(target.ratingA ? { electrical: { ratingA: target.ratingA } } : {}),
    })
  }
  const linkId = target.linkId
  return membershipPlan(model, commands, (after) => ({
    label: `put ${plural(incoming.length, 'device', 'devices')} on ${circuitName(after, linkId)}`,
    summary: summaryOf(after, linkId),
    linkId,
  }))
}

/**
 * Feed a panel or transformer from a breaker in `sourceId` (or a transformer's
 * secondary). An existing feeder moves to the new source instead of making a
 * second one.
 */
export function planFeed(model: ModelState, fedId: string, sourceId: string, opts: { readonly linkId: string; readonly positions: readonly number[] | null; readonly ratingA: number | null; readonly feederType: string }): CircuitPlanResult {
  const fed = model.elements[fedId]
  if (fed?.kind !== 'part') return { ok: false, reason: 'Select the panel or transformer to feed.' }
  const fedSchedule = panelSchedule(model.elements, fedId)
  if (!fedSchedule) return { ok: false, reason: 'Only panelboards, switchboards and transformers take a feeder; the selection is not one.' }
  const current = fedSchedule.fedBy ? link(model, fedSchedule.fedBy.linkId) : null
  const electrical = { ...(opts.ratingA ? { ratingA: opts.ratingA } : {}), ...(opts.feederType.trim() ? { feederType: opts.feederType.trim() } : {}) }
  const command: Command = current
    ? { type: 'edit_service_link', linkId: current.id, sourceId, ...(opts.positions ? { positions: [...opts.positions] } : {}), ...(Object.keys(electrical).length > 0 ? { electrical } : {}) }
    : { type: 'create_service_link', linkId: opts.linkId, sourceId, ...(opts.positions ? { positions: [...opts.positions] } : {}), members: [{ elementId: fedId }], ...(Object.keys(electrical).length > 0 ? { electrical } : {}) }
  const run = dryRun(model, [command])
  if (!run.ok) return run
  const linkId = current?.id ?? opts.linkId
  return { ok: true, commands: [command], label: `feed ${fedSchedule.name}`, summary: summaryOf(run.model, linkId), linkId }
}

export interface CircuitChanges {
  readonly description?: string
  readonly positions?: readonly number[]
  readonly ratingA?: number | null
  /** null: back to the default wire for the breaker. */
  readonly conductors?: ConductorSet | null
  /** One-way length for voltage drop and fault current, ft; null clears it. */
  readonly lengthFt?: number | null
}

export function planEditCircuit(model: ModelState, linkId: string, changes: CircuitChanges): CircuitPlanResult {
  const current = link(model, linkId)
  if (!current) return { ok: false, reason: 'That circuit is gone.' }
  const design = electricalLinkDesign(current)
  const sameConductors = (a: ConductorSet | null | undefined, b: ConductorSet | null | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  const electrical = {
    ...(changes.ratingA !== undefined && changes.ratingA !== (design?.ratingA ?? null) ? { ratingA: changes.ratingA } : {}),
    ...(changes.conductors !== undefined && !sameConductors(changes.conductors, design?.conductors) ? { conductors: changes.conductors } : {}),
    ...(changes.lengthFt !== undefined && changes.lengthFt !== (design?.lengthFt ?? null) ? { lengthFt: changes.lengthFt } : {}),
  }
  const samePositions = changes.positions === undefined || changes.positions.join(',') === [...current.source.positions].sort((a, b) => a - b).join(',')
  const command: Command = {
    type: 'edit_service_link',
    linkId,
    ...(changes.description !== undefined && changes.description !== current.description ? { description: changes.description } : {}),
    ...(!samePositions && changes.positions ? { positions: [...changes.positions] } : {}),
    ...(Object.keys(electrical).length > 0 ? { electrical } : {}),
  }
  if (Object.keys(command).length === 2) return { ok: false, reason: 'Nothing changed.' }
  const run = dryRun(model, [command])
  if (!run.ok) return run
  return { ok: true, commands: [command], label: `change ${circuitName(model, linkId)}`, summary: summaryOf(run.model, linkId), linkId }
}

/** Take devices off whatever branch circuits they are on. */
export function planRemoveFromCircuits(model: ModelState, memberIds: readonly string[]): CircuitPlanResult {
  const byLink = deviceMemberships(model, memberIds, 'remove')
  if (!byLink) return mixedConnection
  if (byLink.size === 0) return { ok: false, reason: 'Nothing selected is on a circuit.' }
  const commands: ServiceLinkCommand[] = [...byLink].map(([linkId, elementIds]) => ({ type: 'remove_link_members', linkId, elementIds }))
  const n = [...byLink.values()].reduce((s, ids) => s + ids.length, 0)
  const first = [...byLink.keys()][0] ?? ''
  return membershipPlan(model, commands, () => ({
    label: `take ${plural(n, 'device', 'devices')} off ${byLink.size === 1 ? circuitName(model, first) : `${byLink.size} circuits`}`,
    summary: '',
    linkId: first,
  }))
}
