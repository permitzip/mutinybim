'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { unitSystemOf, type ModelState } from '@permitzip/bim-kernel'
import type { WorkflowServices } from '../contributions/types'
import type { SubmitCommand } from '../views-sheets/types'
import { HouseFramingDialog } from './HouseFramingDialog'
import { quickHouseCommand, type HouseDraft } from './house-framing'
import { PadFootingDesignDialog } from './PadFootingDesignDialog'
import { StructuralLoadCriteriaDialog } from './StructuralLoadCriteriaDialog'
import { useFabricationView } from './use-fabrication-view'
import { resolvePadTarget, type PadTarget } from './pad-footing-design'
import { waitingRibbon, type StructuralRibbon } from './structural-tab'

const NOTHING: readonly string[] = []
const LOADING = 'The model is still loading.'

export interface StructuralWorkflowInput {
  readonly model: ModelState | null
  readonly modelCopy?: WorkflowServices['modelCopy']
  readonly editBlocked: string | null
  readonly submit: SubmitCommand
  readonly selectedIds?: readonly string[]
  readonly derived3d?: WorkflowServices['derived3d']
  readonly select?: WorkflowServices['select']
}

export interface StructuralWorkflow {
  readonly ribbon: StructuralRibbon
  readonly overlay: ReactNode
  readonly properties: ReactNode
}

/** Project-level Structural criteria and the pad footing design use the existing model command and workflow dialog surfaces. */
export function useStructuralWorkflow({ model, modelCopy, editBlocked, submit, selectedIds = NOTHING, derived3d, select }: StructuralWorkflowInput): StructuralWorkflow {
  const [open, setOpen] = useState(false)
  const [house, setHouse] = useState(false)
  const [houseProfile, setHouseProfile] = useState<{ readonly scope: string; readonly draft: HouseDraft } | null>(null)
  const [pad, setPad] = useState<PadTarget | null>(null)
  const target = useMemo(() => (model ? resolvePadTarget(model, selectedIds) : null), [model, selectedIds])
  const fabrication = useFabricationView({ model, selectedIds, derived3d, select })
  const generation = modelCopy?.generation
  const scope = model ? JSON.stringify([modelCopy?.scope, generation, model.modelId, unitSystemOf(model)]) : ''
  const savedHouse = houseProfile?.scope === scope ? houseProfile.draft : undefined
  // Retain the revision the proposal was built against. When the authority identifies
  // this copy, also refuse applying the edit to a replacement at the same revision.
  const submitHouse: SubmitCommand = (command, label) => submit(
    generation && command.type === 'batch_edits' && command.expectedHeadRevision !== undefined
      ? { ...command, expectedRevision: command.expectedHeadRevision, exactCopy: { generation } }
      : command, label,
  )
  const ribbon: StructuralRibbon = model
    ? {
        loadCriteria: { run: () => setOpen(true), blocked: null },
        houseFraming: { run: () => setHouse(true), blocked: null },
        quickHouseFraming: {
          blocked: editBlocked ?? (savedHouse ? null : 'Save a house framing setup in this editor session first.'),
          run: () => {
            if (editBlocked || !savedHouse) return
            const plan = quickHouseCommand(model, savedHouse)
            if ('refused' in plan) { toast.warning(plan.refused); return }
            const refusal = submitHouse(plan.command, 'Apply saved house framing')
            if (refusal) { toast.error(refusal); return }
            toast(`Submitted framing for ${plan.count} ${plan.count === 1 ? 'item' : 'items'}. ${plan.skipped ? `${plan.skipped} need review. ` : ''}Check sizes and strength separately.`)
          },
        },
        fabricationView: derived3d || fabrication.action.blocked ? fabrication.action : { run: () => undefined, blocked: 'Open the 3D view first.' },
        padFooting: target && !('refused' in target) ? { run: () => setPad(target), blocked: null } : { run: () => undefined, blocked: target && 'refused' in target ? target.refused : LOADING },
      }
    : waitingRibbon(LOADING)

  return {
    ribbon,
    properties: fabrication.properties,
    overlay: !model || (!open && !pad && !house && !fabrication.overlay) ? null : (
      <>
        {fabrication.overlay}
        {model && open ? <StructuralLoadCriteriaDialog open onOpenChange={setOpen} model={model} editBlocked={editBlocked} submit={submit} /> : null}
        {house ? <HouseFramingDialog key={scope} open onOpenChange={setHouse} model={model} editBlocked={editBlocked} submit={submitHouse}
          savedDraft={savedHouse}
          onRemember={(draft) => setHouseProfile(draft ? { scope, draft } : null)}
        /> : null}
        {model && pad ? <PadFootingDesignDialog key={`${pad.column}:${pad.footing ?? ''}`} open onOpenChange={(o) => { if (!o) setPad(null) }} model={model} target={pad} editBlocked={editBlocked} submit={submit} /> : null}
      </>
    ),
  }
}
