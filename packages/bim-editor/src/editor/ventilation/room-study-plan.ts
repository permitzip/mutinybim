'use client'
// SPDX-License-Identifier: Apache-2.0
import { useMemo, useSyncExternalStore } from 'react'
import { isLiveElement, type ModelState } from '@permitzip/bim-kernel'
import { z } from 'zod'

const id = z.string().min(1).max(256).refine(value => value === value.trim())
const identity = z.strictObject({ modelId: id, revision: z.int().nonnegative(), spaceId: id })
type Intent = z.infer<typeof identity>
const prefix = '#room-study='

// Treat a link as untrusted navigation, even if it came from an agent.
// In particular it carries no scripts, execution settings or approval.
export function roomStudyIntent(hash: string): Intent | null {
  if (!hash.startsWith(prefix) || hash.length > 12000) return null
  try {
    const result = identity.safeParse(JSON.parse(decodeURIComponent(hash.slice(prefix.length))))
    return result.success ? result.data : null
  } catch {
    return null
  }
}

function subscribe(change: () => void) {
  window.addEventListener('hashchange', change)
  return () => window.removeEventListener('hashchange', change)
}

const snapshot = () => window.location.hash

export function useRoomStudyIntent(model: ModelState | null) {
  const hash = useSyncExternalStore(subscribe, snapshot, () => '')
  const intent = useMemo(() => roomStudyIntent(hash), [hash])
  // Retain a mismatched identity so the panel can explain the stale request.
  return model ? intent : null
}

// The trusted host runs the installed room-study example on its own copy.
export function prepareRoomStudy(model: ModelState, spaceId: string): { plan: Intent } | { refused: string } {
  const { modelId, revision } = model
  const plan = identity.safeParse({ modelId, revision, spaceId })
  const room = model.elements[spaceId]
  if (!plan.success || room?.kind !== 'space' || !isLiveElement(room) || room.phaseDemolished) {
    return { refused: 'Select an active space in this saved model.' }
  }
  const link = roomStudyIntent(window.location.hash)
  if (link && (link.modelId !== modelId || link.revision !== revision || link.spaceId !== spaceId)) {
    return { refused: 'The request changed. Open the latest room study link.' }
  }
  return { plan: plan.data }
}
