'use client'

import { useId, useState } from 'react'
import { branchApprovalsOf, coordinationPolicyOf, type BranchApprovals, type CoordinationRoutineMode, type ModelState } from '@permitzip/bim-kernel'
import { Alert, AlertDescription, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, FieldHint, Label, NativeSelect, Separator } from '@permitzip/bim-ui'
import { usePortalContainer } from '../../ui/overlay-boundary'

export interface BranchApprovalControl {
  /** The confirmed Main model only. A preview or a branch snapshot can carry a different rule. */
  readonly main: ModelState
  readonly pending: boolean
  readonly submit: (rule: BranchApprovals) => string | null
  /** Optional routine cross-branch coordination policy setter on Main (#2793). */
  readonly submitCoordination?: (routine: CoordinationRoutineMode) => string | null
}

export function BranchApprovalDialog({ main, pending, submit, submitCoordination, onClose }: BranchApprovalControl & { onClose: () => void }) {
  const portal = usePortalContainer()
  const id = useId()
  const coordId = useId()
  const current = branchApprovalsOf(main.settings)
  const currentCoord = coordinationPolicyOf(main.settings).routine
  const [draft, setDraft] = useState<{ revision: number; rule: BranchApprovals } | null>(null)
  const [coordDraft, setCoordDraft] = useState<{ revision: number; routine: CoordinationRoutineMode } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const stale = (draft && draft.revision !== main.revision) || (coordDraft && coordDraft.revision !== main.revision)
  const choice = draft && draft.revision === main.revision ? draft.rule : current
  const coordChoice = coordDraft && coordDraft.revision === main.revision ? coordDraft.routine : currentCoord
  const unattended = choice === 'none'
  const branchChanged = current !== choice
  const coordChanged = Boolean(submitCoordination) && currentCoord !== coordChoice
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent container={portal}>
        <DialogHeader>
          <DialogTitle>{submitCoordination ? 'Branch & coordination rules' : 'Branch approvals'}</DialogTitle>
          <DialogDescription>Applies to all eligible development branches in this model. Main, proposals to Main, closing a branch, exports, sign-offs and sourced decision confirmations still require approval.</DialogDescription>
        </DialogHeader>
        <p className="text-sm font-medium">
          Saved rule (Main rev {main.revision}): {current === 'none' ? 'unattended work allowed' : 'approval at each step'}
          {submitCoordination ? ` · ${currentCoord === 'autonomous' ? 'autonomous coordination' : 'coordination asks'}` : ''}
        </p>
        <Field>
          <Label htmlFor={id}>Agent work on development branches</Label>
          <NativeSelect id={id} value={choice} disabled={pending} onChange={(event) => {
            setError(null)
            setDraft({ rule: event.currentTarget.value === 'none' ? 'none' : 'each_step', revision: main.revision })
          }}>
            <option value="each_step">Ask at each step (default)</option>
            <option value="none">Allow unattended work</option>
          </NativeSelect>
        </Field>
        {unattended && <Alert variant="destructive"><AlertDescription>
          Authorized editors’ agents can edit and delete model elements, merge between branches and rebase without asking each time. This includes future eligible branches. Private, shop and submittal copies still require approval.
        </AlertDescription></Alert>}
        {submitCoordination ? (
          <>
            <Separator />
            <Field>
              <Label htmlFor={coordId}>Routine cross-branch coordination</Label>
              <NativeSelect
                id={coordId}
                value={coordChoice}
                disabled={pending}
                data-testid="coordination-policy-select"
                onChange={(event) => {
                  setError(null)
                  setCoordDraft({ routine: event.currentTarget.value === 'ask_each_time' ? 'ask_each_time' : 'autonomous', revision: main.revision })
                }}
              >
                <option value="autonomous">Allow routine claims, dependencies &amp; handoffs without prompts (default)</option>
                <option value="ask_each_time">Ask before every routine coordination update</option>
              </NativeSelect>
              <FieldHint>Confirming a sourced project decision always asks the controlling person.</FieldHint>
            </Field>
          </>
        ) : null}
        {pending ? <p role="status">Waiting for Main to confirm your edits…</p> : stale ? <p role="alert">Main changed. Review the saved rule and choose again.</p> : error && <p role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          {coordChanged && submitCoordination ? (
            <Button
              variant={branchChanged ? 'outline' : 'default'}
              disabled={pending}
              data-testid="coordination-policy-save"
              onClick={() => {
                if (pending || !coordChanged) return
                const refusal = submitCoordination(coordChoice)
                setError(refusal)
                setCoordDraft(null)
              }}
            >
              {coordChoice === 'autonomous' ? 'Allow autonomous coordination' : 'Require coordination approval'}
            </Button>
          ) : null}
          {branchChanged || !coordChanged ? (
            <Button disabled={pending || !branchChanged} onClick={() => {
              if (pending || !branchChanged) return
              const refusal = submit(choice)
              setError(refusal)
              setDraft(null)
            }}>{unattended ? 'Allow unattended work' : 'Require approval at each step'}</Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
