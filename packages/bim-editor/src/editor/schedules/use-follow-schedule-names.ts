'use client'

import { useEffect, useMemo, useRef } from 'react'
import { boundScheduleViewRenames, type BoundScheduleViewRename, type ModelState } from '@permitzip/bim-kernel'
import { type ModelSelector, type ModelStore } from '../model-store'
import { useModelSelector } from '../use-model-selector'
import type { SubmitCommand } from '../views-sheets/types'

const NONE: readonly BoundScheduleViewRename[] = []

const LABEL = 'Rename schedule views to match their equipment'

function cares(kind: string | undefined): boolean {
  return kind === 'view' || kind === 'part' || kind === 'part_type'
}

/**
 * Schedule views whose stored name still says the equipment's old name.
 * A move of a duct does not recompute this. The same plan comes back as the
 * same array, so the surface does not re-render for an edit that changes nothing here.
 */
export function createBoundScheduleRenameSelector(): ModelSelector<readonly BoundScheduleViewRename[]> {
  let lastModel: ModelState | null = null
  let lastVersion = -1
  return (snapshot, prev) => {
    const model = snapshot.model
    const follows = snapshot.version === lastVersion + 1
    lastVersion = snapshot.version
    if (!model) return NONE
    if (prev && lastModel && snapshot.changedIds && follows) {
      let touched = false
      for (const id of snapshot.changedIds) {
        if (cares(model.elements[id]?.kind) || cares(lastModel.elements[id]?.kind)) {
          touched = true
          break
        }
      }
      if (!touched) {
        lastModel = model
        return prev
      }
    }
    lastModel = model
    const next = boundScheduleViewRenames(model.elements)
    if (next.length === 0) return NONE
    if (prev && prev.length === next.length && prev.every((step, i) => step.viewId === next[i]!.viewId && step.name === next[i]!.name)) return prev
    return next
  }
}

/**
 * Models renamed before the view followed its equipment still show the old
 * name in the Views list. Once editing is open and the add-ons are installed
 * (so a panel's name can be read), submit one batch that renames those views.
 * The batch is remembered for this page, so undoing it stays undone until the
 * equipment is renamed again or the page is opened fresh.
 */
export function useFollowBoundScheduleNames(store: ModelStore, canEdit: boolean, packsReady: boolean, submit: SubmitCommand): void {
  const selector = useMemo(() => (packsReady ? createBoundScheduleRenameSelector() : () => NONE), [packsReady])
  const plan = useModelSelector(store, selector)
  const applied = useRef(new Set<string>())
  useEffect(() => {
    if (!canEdit || !packsReady || plan.length === 0) return
    const modelId = store.getSnapshot().model?.modelId ?? ''
    const key = `${modelId}|${plan.map((step) => `${step.viewId}:${step.name}`).join('|')}`
    if (applied.current.has(key)) return
    const refused = submit(
      {
        type: 'batch_documents',
        label: LABEL,
        commands: plan.map((step) => ({ type: 'rename_view', viewId: step.viewId, name: step.name })),
      },
      LABEL,
    )
    if (!refused) applied.current.add(key)
  }, [canEdit, packsReady, plan, store, submit])
}
