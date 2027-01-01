'use client'

import { useId, useState } from 'react'
import {
  BRANCH_APPROVALS,
  branchApprovalsOf,
  branchReviewRulesOf,
  coordinationPolicyEquals,
  coordinationPolicyOf,
  isBranchApprovals,
  normalizeBranchReviewPatterns,
  sameBranchReviewRules,
  type BranchApprovals,
  type BranchReviewRules,
  type CoordinationPermissionMode,
  type CoordinationPolicy,
  type ModelState,
} from '@permitzip/bim-kernel'
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldHint,
  Input,
  Label,
  NativeSelect,
  Separator,
} from '@permitzip/bim-ui'
import { usePortalContainer } from '../../ui/overlay-boundary'

export interface BranchApprovalControl {
  /** The confirmed Main model only. A preview or a branch snapshot can carry a different rule. */
  readonly main: ModelState
  readonly pending: boolean
  readonly submit: (rule: BranchApprovals, rules: BranchReviewRules, policy: CoordinationPolicy) => string | null
}

const approvalLabels: Record<BranchApprovals, { option: string; saved: string; action: string }> = {
  each_step: { option: 'Ask at each step (default)', saved: 'approval at each step', action: 'Require approval at each step' },
  none: { option: 'Unattended branch work only', saved: 'unattended branch work only', action: 'Allow branch work only' },
  none_including_merges: { option: 'Unattended + Main merges', saved: 'unattended branch work and merges into Main', action: 'Allow unattended merges into Main' },
}

function parsePatternsInput(raw: string): string[] {
  return raw
    .split(/[,\n]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

export function BranchApprovalDialog({ main, pending, submit, onClose }: BranchApprovalControl & { onClose: () => void }) {
  const portal = usePortalContainer()
  const id = useId()
  const reviewId = useId()
  const creationId = useId()
  const namesId = useId()
  const coordAssignId = useId()
  const coordDepId = useId()
  const coordPropId = useId()
  const coordInferId = useId()
  const current = branchApprovalsOf(main.settings)
  const currentReviews = branchReviewRulesOf(main.settings)
  const currentPolicy = coordinationPolicyOf(main.settings)
  const saved = {
    revision: main.revision,
    rule: current,
    mode: currentReviews.autoCreateBranches === undefined ? 'inherit' : currentReviews.autoCreateBranches.length ? 'names' : 'ask',
    names: currentReviews.autoCreateBranches?.join(', ') ?? '',
    reviews: currentReviews.autoSubmitBranches.join(', '),
    policy: currentPolicy,
  }
  const [draft, setDraft] = useState<typeof saved | null>(null)
  const [error, setError] = useState<string | null>(null)
  const stale = draft && draft.revision !== main.revision
  const form = draft && !stale ? draft : saved
  const { rule: choice, policy: policyChoice, mode } = form
  const update = (patch: Partial<typeof saved>) => {
    setError(null)
    setDraft({ ...form, ...patch })
  }
  const updatePolicy = (patch: Partial<CoordinationPolicy>) => update({ policy: { ...policyChoice, ...patch } })
  const readMode = (value: string): CoordinationPermissionMode => (value === 'require_approval' ? 'require_approval' : 'auto')
  // Preserve names containing commas from BIM Script when editing another setting.
  const reviews = normalizeBranchReviewPatterns(form.reviews === saved.reviews
    ? currentReviews.autoSubmitBranches : parsePatternsInput(form.reviews))
  const creation = normalizeBranchReviewPatterns(mode !== 'names' ? [] : form.names === saved.names
    ? currentReviews.autoCreateBranches ?? [] : parsePatternsInput(form.names))
  const invalid = !creation.ok ? creation.message : mode === 'names' && !creation.patterns.length
    ? 'Enter a branch name or pattern.' : !reviews.ok ? reviews.message : null
  const rules = creation.ok && reviews.ok ? {
    autoSubmitBranches: reviews.patterns,
    ...(mode === 'inherit' ? {} : { autoCreateBranches: creation.patterns }),
  } : null
  const changed = choice !== current || !coordinationPolicyEquals(currentPolicy, policyChoice) ||
    (rules && !sameBranchReviewRules(currentReviews, rules))

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent container={portal} data-mutiny-approval="branch-approvals" className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Branch approvals</DialogTitle>
          <DialogDescription>Direct edits to Main, policy changes, closing a branch, exports and sign-offs still ask.</DialogDescription>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">Saved rule on Main · Rev {main.revision} · {approvalLabels[current].saved}</p>
        <Field>
          <Label htmlFor={id}>Agent work on development branches</Label>
          <NativeSelect id={id} value={choice} disabled={pending} onChange={(event) => {
            const value = event.currentTarget.value
            update({ rule: isBranchApprovals(value) ? value : 'each_step' })
          }}>
            {BRANCH_APPROVALS.map(rule => <option key={rule} value={rule}>{approvalLabels[rule].option}</option>)}
          </NativeSelect>
        </Field>
        {choice !== 'each_step' && <Alert variant="destructive"><AlertDescription>
          <p>Agents can edit, delete, rebase and merge between development branches.</p>
          {choice === 'none_including_merges'
            ? <p>Agents can submit and merge into Main. Required human reviews and merge checks still apply.</p>
            : <p>Merging into Main still requires confirmation.</p>}
        </AlertDescription></Alert>}
        <Field>
          <Label htmlFor={creationId}>Create branches and stage reconciliation</Label>
          <NativeSelect id={creationId} value={mode} disabled={pending} onChange={event => update({ mode: event.currentTarget.value })}>
            <option value="inherit">Follow branch work · {choice === 'each_step' ? 'Ask each time' : 'Automatic'}</option>
            <option value="ask">Always ask</option>
            <option value="names">Automatic for matching names</option>
          </NativeSelect>
          {mode === 'names' && <>
            <Label htmlFor={namesId}>Allowed branch names</Label>
            <Input id={namesId} value={form.names} placeholder="review/*, A-??" disabled={pending}
              onChange={event => update({ names: event.currentTarget.value })} />
          </>}
          <FieldHint>From current Main only. Fork permissions still apply.</FieldHint>
        </Field>
        <Field>
          <Label htmlFor={reviewId}>Automatic review submissions and updates</Label>
          <Input id={reviewId} value={form.reviews} placeholder="No extra branches" disabled={pending}
            onChange={event => update({ reviews: event.currentTarget.value })} />
          <FieldHint>Separate names with commas. Use * for any text or ? for one character.
            {choice === 'none_including_merges' && ' Main merges already include submission.'}</FieldHint>
        </Field>
        <Separator />
        <details data-testid="coordination-policy-controls">
          <summary className="cursor-pointer text-sm font-medium">Cross-branch agent coordination</summary>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Field>
              <Label htmlFor={coordAssignId}>Work assignments</Label>
              <NativeSelect id={coordAssignId} value={policyChoice.assignments} disabled={pending} onChange={(e) => updatePolicy({ assignments: readMode(e.currentTarget.value) })}>
                <option value="auto">Automatic (default)</option>
                <option value="require_approval">Require approval</option>
              </NativeSelect>
            </Field>
            <Field>
              <Label htmlFor={coordDepId}>Dependencies</Label>
              <NativeSelect id={coordDepId} value={policyChoice.dependencies} disabled={pending} onChange={(e) => updatePolicy({ dependencies: readMode(e.currentTarget.value) })}>
                <option value="auto">Automatic (default)</option>
                <option value="require_approval">Require approval</option>
              </NativeSelect>
            </Field>
            <Field>
              <Label htmlFor={coordPropId}>Question proposals</Label>
              <NativeSelect id={coordPropId} value={policyChoice.questionProposals} disabled={pending} onChange={(e) => updatePolicy({ questionProposals: readMode(e.currentTarget.value) })}>
                <option value="auto">Automatic (default)</option>
                <option value="require_approval">Require approval</option>
              </NativeSelect>
            </Field>
            <Field>
              <Label htmlFor={coordInferId}>Inferred impact notices</Label>
              <NativeSelect id={coordInferId} value={policyChoice.allowInferredNotices ? 'on' : 'off'} disabled={pending} onChange={(e) => updatePolicy({ allowInferredNotices: e.currentTarget.value === 'on' })}>
                <option value="on">Enabled (default)</option>
                <option value="off">Declared only</option>
              </NativeSelect>
            </Field>
          </div>
        </details>
        {pending ? <p role="status">Waiting for Main to confirm your edits…</p> :
          stale ? <p role="alert">Main changed. Review the saved rule and choose again.</p> :
          (invalid || error) && <p role="alert">{invalid || error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button disabled={pending || !changed || !!invalid} onClick={() => {
            if (pending || invalid || !changed || !rules) return
            setError(submit(choice, rules, policyChoice))
            setDraft(null)
          }}>{choice !== current ? approvalLabels[choice].action : 'Save branch rules'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
