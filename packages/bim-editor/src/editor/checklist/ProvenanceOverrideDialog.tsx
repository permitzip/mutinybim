'use client'

import { useMemo, useState } from 'react'
import { ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react'
import { isDeterminationRecord, STORYBOOK_CHANGE_NOTE_KEY, type Command, type ModelState } from '@permitzip/bim-kernel'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Field, FieldDescription, FieldLabel } from '../../ui/field'
import { Textarea } from '../../ui/textarea'

export interface ProvenanceBlockedEdit {
  readonly command: Command
  readonly determinationIds: readonly string[]
  readonly message: string
}

export interface ProvenanceOverrideDialogProps {
  readonly blocked: ProvenanceBlockedEdit | null
  readonly model: ModelState | null
  readonly actorName: string
  readonly canEdit: boolean
  readonly submit: (command: Command, undoLabel: string) => string | null
  readonly onClose: () => void
}

type BatchInnerCommand = Extract<Command, { type: 'batch_edits' }>['commands'][number]

function isBatchInnerCommand(c: Command): c is BatchInnerCommand {
  return c.type !== 'batch_edits' && c.type !== 'undo' && c.type !== 'merge_branch_part'
}

function unwrapCommands(command: Command): readonly BatchInnerCommand[] {
  if (command.type === 'batch_edits') return command.commands
  return isBatchInnerCommand(command) ? [command] : []
}

/**
 * Interactive EOR provenance approval dialog:
 * When `strictProvenance` refuses a human edit on a governed element or system,
 * gives an authorized engineer/editor three clear paths instead of locking them out:
 *   1. Confirm & keep basis (log note) — applies the edit atomically with `overrideDeterminationIds`
 *      and logs an advisory Storybook note explaining why the edit preserves the locked basis.
 *   2. Supersede decision & apply — marks the governing determination(s) superseded, records the
 *      EOR's new decision rationale, and applies the edit in one atomic batch.
 *   3. Turn off strict provenance — disables strict provenance enforcement on the model (useful
 *      for bulk layout/drafting cleanup).
 */
export function ProvenanceOverrideDialog({
  blocked,
  model,
  actorName,
  canEdit,
  submit,
  onClose,
}: ProvenanceOverrideDialogProps) {
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  const blockingDecisions = useMemo(() => {
    if (!blocked || !model) return []
    return blocked.determinationIds.map((id) => {
      const el = model.elements[id]
      if (el && isDeterminationRecord(el)) {
        const d = el.determination
        return {
          id,
          title: d.title || d.key,
          key: d.key,
          value: d.value,
          unit: d.unit,
          decidedBy: d.decidedBy,
          publicNote: d.publicNote ?? d.reasoning,
          confidence: d.confidence,
        }
      }
      return {
        id,
        title: id,
        key: 'decision',
        value: id,
        unit: undefined,
        decidedBy: '',
        publicNote: blocked.message,
        confidence: 'high' as const,
      }
    })
  }, [blocked, model])

  if (!blocked) return null

  const cleanNote = note.trim()
  const nowIso = () => new Date().toISOString()

  const handleConfirmKeepBasis = () => {
    setError(null)
    const reason = cleanNote || 'EOR confirmed edit preserves the active engineering basis.'
    const inner = unwrapCommands(blocked.command)
    const noteCmd: BatchInnerCommand = {
      type: 'record_determination',
      determinationId: `det-eor-note-${Date.now().toString(36)}`,
      subject: { kind: 'model' },
      key: STORYBOOK_CHANGE_NOTE_KEY,
      value: reason.slice(0, 400),
      title: 'EOR edit note (basis preserved)',
      reasoning: reason,
      publicNote: reason,
      decidedBy: actorName || 'Engineer of Record',
      decidedAt: nowIso(),
      confidence: 'high',
      status: 'recorded',
    }
    if (inner.length === 0) {
      setError('This action cannot be wrapped in a batch override. Turn off strict provenance below to run it directly.')
      return
    }
    const batch: Command = {
      type: 'batch_edits',
      commands: [...inner, noteCmd],
      overrideDeterminationIds: [...blocked.determinationIds],
    }
    const refusal = submit(batch, 'apply EOR-approved edit (basis preserved)')
    if (refusal) {
      setError(refusal)
      return
    }
    setNote('')
    onClose()
  }

  const handleSupersedeAndApply = () => {
    setError(null)
    if (!cleanNote) {
      setError('Enter a short reason explaining the updated engineering basis before superseding.')
      return
    }
    const ts = Date.now().toString(36)
    const supersedeCmds: BatchInnerCommand[] = blockingDecisions.map((d, idx) => {
      const confidence: 'high' | 'medium' | 'low' =
        d.confidence === 'low' ? 'low' : d.confidence === 'medium' ? 'medium' : 'high'
      return {
        type: 'supersede_determination',
        determinationId: d.id,
        newDeterminationId: `${d.id}:eor:${ts}${idx > 0 ? `-${idx}` : ''}`,
        value: d.value,
        ...(d.unit ? { unit: d.unit } : {}),
        title: d.title,
        reasoning: cleanNote,
        publicNote: cleanNote,
        decidedBy: actorName || 'Engineer of Record',
        decidedAt: nowIso(),
        confidence,
      }
    })
    const inner = unwrapCommands(blocked.command)
    if (inner.length === 0) {
      setError('This action cannot be wrapped in a batch override. Turn off strict provenance below to run it directly.')
      return
    }
    const batch: Command = {
      type: 'batch_edits',
      commands: [...supersedeCmds, ...inner],
      overrideDeterminationIds: [...blocked.determinationIds],
    }
    const refusal = submit(batch, 'supersede decision and apply edit')
    if (refusal) {
      setError(refusal)
      return
    }
    setNote('')
    onClose()
  }

  const handleTurnOffStrict = () => {
    setError(null)
    const refusal = submit({ type: 'set_strict_provenance', enabled: false }, 'disable strict provenance enforcement')
    if (refusal) {
      setError(refusal)
      return
    }
    // Re-apply the edit now that strict provenance is off
    const retryRefusal = submit(blocked.command, 'apply edit')
    if (retryRefusal) {
      setError(retryRefusal)
      return
    }
    setNote('')
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="provenance-override-dialog" data-mutiny-approval="provenance-override">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="size-4 text-warning-600" aria-hidden />
            Governed by active engineering decision
          </DialogTitle>
          <DialogDescription>
            Strict provenance is on so edits don&apos;t silently contradict a locked basis. As an authorized engineer, you can confirm this tweak preserves the basis, supersede the decision with your new rationale, or turn strict provenance off.
          </DialogDescription>
        </DialogHeader>

        <div className="flex max-h-44 flex-col gap-2 overflow-y-auto">
          {blockingDecisions.map((d) => (
            <div key={d.id} className="rounded-md border border-warning-300 bg-warning-50 p-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-foreground">{d.title}</span>
                <Badge variant="outline" className="text-[10px]">
                  {d.id}
                </Badge>
                {d.decidedBy ? <span className="text-muted-foreground">by {d.decidedBy}</span> : null}
              </div>
              {d.publicNote ? <p className="mt-1 text-muted-foreground">{d.publicNote}</p> : null}
            </div>
          ))}
        </div>

        <Field>
          <FieldLabel htmlFor="eor-override-note">Storybook note / context</FieldLabel>
          <Textarea
            id="eor-override-note"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder='e.g. "Routing / drafting cleanup — preserves 2 PSI main to 7&quot; W.C. interior regulator basis"'
            data-testid="provenance-override-note"
          />
          <FieldDescription>
            Saved to the model&apos;s Provenance Storybook so teammates and agents know why this change was approved.
          </FieldDescription>
        </Field>

        {error ? (
          <p className="text-xs text-destructive" role="alert" data-testid="provenance-override-error">
            {error}
          </p>
        ) : null}

        <DialogFooter className="flex flex-col gap-2 sm:flex-col">
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!canEdit}
              onClick={handleSupersedeAndApply}
              data-testid="provenance-supersede-apply"
            >
              Supersede decision &amp; apply
            </Button>
            <Button
              size="sm"
              disabled={!canEdit}
              onClick={handleConfirmKeepBasis}
              data-testid="provenance-confirm-apply"
            >
              <ShieldCheck className="mr-1.5 size-3.5" aria-hidden />
              Confirm &amp; keep basis
            </Button>
          </div>
          <div className="flex items-center justify-between border-t pt-2 text-[11px] text-muted-foreground">
            <span>Doing bulk layout or drafting cleanup?</span>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
              disabled={!canEdit}
              onClick={handleTurnOffStrict}
              data-testid="provenance-turn-off-strict"
            >
              <ShieldOff className="mr-1 size-3" aria-hidden />
              Turn off strict provenance &amp; apply
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
