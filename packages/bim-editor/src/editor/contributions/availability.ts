import { modelSetupOf, type ModelState } from '@permitzip/bim-kernel'
import { isFirstPartyPackId, type Pack, type PackPin } from '@permitzip/bim-kernel/packs'
import { addOns } from '../../contracts/building-model/add-ons'
import type { AddonAvailability } from './types'

type AvailabilityModel = Pick<ModelState, 'settings'> & Partial<Pick<ModelState, 'elements' | 'connections'>>

const cache = new WeakMap<object, { readonly hostKey: string; readonly availability: AddonAvailability }>()
const NO_PINS: object = {}

function defaultHostPacks(): readonly Pack[] {
  const h = addOns()?.host
  return h ? h.availableHostPacks() : []
}

function hostKeyOf(host: readonly Pack[]): string {
  return host.map((p) => `${p.manifest.id}@${p.manifest.version}`).join('|')
}

function pinsOf(model: AvailabilityModel | null): readonly PackPin[] | undefined {
  if (!model) return undefined
  if (model.elements && model.connections) {
    return modelSetupOf({ elements: model.elements, connections: model.connections, settings: model.settings }).pins
  }
  return model.settings.packs
}

/**
 * Which add-ons the model's screens show: the first-party add-ons always; a
 * pinned or switched-on optional/opt-in add-on this host has (the same pins
 * `bindPinnedPacks` binds); and, apart, a pinned add-on this host lacks, which
 * the screens name as not loaded. Pure and memoised on the model's effective
 * pins, so the ribbon can call it on every render.
 */
export function addonAvailability(model: AvailabilityModel | null, host: readonly Pack[] = defaultHostPacks()): AddonAvailability {
  const pins = pinsOf(model)
  const key: object = pins ?? NO_PINS
  const hKey = hostKeyOf(host)
  const held = cache.get(key)
  if (held && held.hostKey === hKey) return held.availability
  const active = new Set<string>()
  const notLoaded = new Map<string, string>()
  for (const pin of pins ?? []) {
    if (isFirstPartyPackId(pin.id)) continue
    const pack = host.find((p) => p.manifest.id === pin.id && p.manifest.version === pin.version)
    if (pack) active.add(pin.id)
    else notLoaded.set(pin.id, host.find((p) => p.manifest.id === pin.id)?.manifest.name ?? pin.id)
  }
  const availability: AddonAvailability = { active, notLoaded }
  cache.set(key, { hostKey: hKey, availability })
  return availability
}
