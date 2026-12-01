import { lockOf, organizationOf, type Command, type ModelState } from '@permitzip/bim-kernel'

const CORE_LOCK_KINDS: ReadonlySet<string> = new Set(['wall', 'slab', 'room', 'column', 'beam', 'grid', 'opening'])

/** True when `elementId` is explicitly pinned/locked via either core element lock or organization `lockedElementIds`. */
export function isElementPinnedInModel(model: Pick<ModelState, 'elements'>, elementId: string): boolean {
  const el = model.elements[elementId]
  if (!el) return false
  if (lockOf(el) !== null) return true
  const org = organizationOf(model as ModelState)
  return org.lockedElementIds.has(el.id)
}

/**
 * Resolve the kernel command(s) to Pin/Lock (or Unpin/Unlock) one or more elements.
 * Supports both architectural core kinds (`lock_elements`/`unlock_elements`) and
 * MEP/general elements (`set_element_locks`), toggling based on whether every selected
 * element is already pinned.
 */
export function resolve3dPinCommands(
  model: Pick<ModelState, 'elements'>,
  elementIds: readonly string[],
): { readonly pinned: boolean; readonly nextLocked: boolean; readonly commands: readonly Command[]; readonly label: string } {
  const validIds = elementIds.filter((id) => model.elements[id] !== undefined)
  const pinned = validIds.length > 0 && validIds.every((id) => isElementPinnedInModel(model, id))
  const nextLocked = !pinned
  const coreIds = validIds.filter((id) => {
    const el = model.elements[id]
    return el !== undefined && CORE_LOCK_KINDS.has(el.kind)
  })
  const otherIds = validIds.filter((id) => !coreIds.includes(id))
  const commands: Command[] = []
  if (coreIds.length > 0) {
    commands.push(
      nextLocked
        ? { type: 'lock_elements', elementIds: coreIds, state: 'existing', reason: 'Pinned by user' }
        : { type: 'unlock_elements', elementIds: coreIds },
    )
  }
  if (otherIds.length > 0) {
    commands.push({ type: 'set_element_locks', ids: otherIds, locked: nextLocked })
  }
  const suffix = validIds.length > 1 ? ` (${validIds.length})` : ''
  const label = nextLocked ? `Pin / Lock${suffix}` : `Unpin / Unlock${suffix}`
  return { pinned, nextLocked, commands, label }
}
