'use client'

import { useId, useState } from 'react'
import {
  branchApprovalsOf,
  branchReviewRulesOf,
  normalizeBranchReviewPatterns,
  sameBranchReviewRules,
  type BranchApprovals,
  type BranchReviewRules,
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
  readonly submit: (rule: BranchApprovals) => string | null
  /** Independent manager-controlled rule for automatic review submissions and updates (#4417). */
  readonly submitReviewRules?: (rules: BranchReviewRules) => string | null
}

function parsePatternsInput(raw: string): string[] {
  return raw
    .split(/[,\n]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

export function BranchApprovalDialog({ main, pending, submit, submitReviewRules, onClose }: BranchApprovalControl & { onClose: () => void }) {
  const portal = usePortalContainer()
  const id = useId()
  const reviewId = useId()
  const current = branchApprovalsOf(main.settings)
  const currentReviews = branchReviewRulesOf(main.settings)
  const savedReviewText = currentReviews.autoSubmitBranches.join(', ')

  const [draft, setDraft] = useState<{ revision: number; rule: BranchApprovals } | null>(null)
  const [reviewDraft, setReviewDraft] = useState<{ revision: number; text: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reviewError, setReviewError] = useState<string | null>(null)

  const stale = draft && draft.revision !== main.revision
  const reviewStale = reviewDraft && reviewDraft.revision !== main.revision
  const choice = draft && !stale ? draft.rule : current
  const reviewText = reviewDraft && !reviewStale ? reviewDraft.text : savedReviewText
  const unattended = choice === 'none'

  const parsedReview = normalizeBranchReviewPatterns(parsePatternsInput(reviewText))
  const reviewChanged = parsedReview.ok
    ? !sameBranchReviewRules(currentReviews, { autoSubmitBranches: parsedReview.patterns })
    : reviewText.trim() !== savedReviewText.trim()

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent container={portal} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Branch approvals</DialogTitle>
          <DialogDescription>Applies to all eligible development branches in this model. Main, proposals to Main, closing a branch, exports and sign-offs still require approval.</DialogDescription>
        </DialogHeader>
        <p className="text-sm font-medium">Saved rule on Main · Rev {main.revision} · {current === 'none' ? 'unattended work allowed' : 'approval at each step'}</p>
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
        {pending ? <p role="status">Waiting for Main to confirm your edits…</p> : stale ? <p role="alert">Main changed. Review the saved rule and choose again.</p> : error && <p role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button disabled={pending || current === choice} onClick={() => {
            if (pending || current === choice) return
            const refusal = submit(choice)
            setError(refusal)
            setDraft(null)
          }}>{unattended ? 'Allow unattended work' : 'Require approval at each step'}</Button>
        </div>

        {submitReviewRules && (
          <>
            <Separator />
            <div className="flex flex-col gap-3" data-testid="branch-review-rules-section">
              <p className="text-sm font-medium">
                Saved review rule on Main · Rev {main.revision} ·{' '}
                {currentReviews.autoSubmitBranches.length > 0
                  ? `auto-submit: ${currentReviews.autoSubmitBranches.join(', ')}`
                  : 'confirmation required for every branch'}
              </p>
              <Field>
                <Label htmlFor={reviewId}>Automatic review submissions and updates</Label>
                <Input
                  id={reviewId}
                  value={reviewText}
                  disabled={pending}
                  placeholder="agent/*, option-*, Design Option A"
                  onChange={(event) => {
                    setReviewError(null)
                    setReviewDraft({ text: event.currentTarget.value, revision: main.revision })
                  }}
                />
                <FieldHint>
                  Independent of unattended edits. Separate branch names or glob patterns (* and ?) with commas.
                  Matching open development branches can submit and update reviews without a separate confirmation, keeping the same discussion, expiring outdated decisions and refreshing checks.
                  Leave blank to ask every time. Private copies still ask, and approving or landing a merge into Main always requires a separate decision.
                </FieldHint>
              </Field>
              {reviewStale ? (
                <p role="alert">Main changed. Review the saved review rule and try again.</p>
              ) : !parsedReview.ok ? (
                <p role="alert">{parsedReview.message}</p>
              ) : reviewError ? (
                <p role="alert">{reviewError}</p>
              ) : null}
              <div className="flex justify-end gap-2">
                <Button
                  variant="default"
                  disabled={pending || !parsedReview.ok || !reviewChanged}
                  onClick={() => {
                    if (pending || !parsedReview.ok || !reviewChanged) return
                    const refusal = submitReviewRules({ autoSubmitBranches: parsedReview.patterns })
                    setReviewError(refusal)
                    setReviewDraft(null)
                  }}
                >
                  {parsedReview.ok && parsedReview.patterns.length === 0
                    ? 'Require review confirmation for all branches'
                    : 'Save automatic review rule'}
                </Button>
              </div>
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
