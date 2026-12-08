'use client'

import type { BranchRef, MergeConflict } from '@permitzip/bim-kernel'
import { GitBranchIcon } from 'lucide-react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../../ui/alert'
import { Button } from '../../ui/button'

export interface BranchRebaseConflictBanner {
  readonly message: string
  readonly conflicts: readonly MergeConflict[]
}

export interface BranchBannerProps {
  readonly branch: BranchRef
  readonly onBackToMain: () => void
  /** Absent: the person can't close branches (the button is not shown). */
  readonly onClose?: () => void
  /** Absent: the person can't update/rebase this branch from Main. */
  readonly onUpdateFromMain?: () => void
  readonly updatingFromMain?: boolean
  readonly rebaseConflict?: BranchRebaseConflictBanner | null
  readonly onDismissConflict?: () => void
}

/** Always visible while a branch is open: which branch, where it came from, that Main is untouched, and one click back. */
export function BranchBanner({ branch, onBackToMain, onClose, onUpdateFromMain, updatingFromMain, rebaseConflict, onDismissConflict }: BranchBannerProps) {
  const ended = branch.state === 'merged' || branch.state === 'closed'
  const shownConflicts = rebaseConflict?.conflicts.slice(0, 5) ?? []
  const hiddenCount = rebaseConflict ? Math.max(0, rebaseConflict.conflicts.length - shownConflicts.length) : 0
  return (
    <Alert role="status" aria-live="polite">
      <GitBranchIcon aria-hidden />
      <AlertTitle>
        Branch: {branch.name} (from version {branch.baseRevision}). Main is not changed.
      </AlertTitle>
      {ended ? (
        <AlertDescription>
          {branch.state === 'merged' ? 'This branch was merged. Start a new branch to keep working.' : 'This branch was closed. Start a new branch to keep working.'}
        </AlertDescription>
      ) : rebaseConflict ? (
        <AlertDescription data-testid="branch-rebase-conflicts">
          <p>{rebaseConflict.message}</p>
          {shownConflicts.length > 0 ? (
            <ul className="mt-1 list-disc pl-4 text-xs">
              {shownConflicts.map((conflict, idx) => {
                const fields = conflict.fields?.map((f) => f.path).filter(Boolean).join(', ')
                return (
                  <li key={`${conflict.elementId}-${fields || idx}`}>
                    <span className="font-mono">{conflict.elementId}{fields ? `.${fields}` : ''}</span>: {conflict.words}
                  </li>
                )
              })}
              {hiddenCount > 0 ? <li>And {hiddenCount} more conflict{hiddenCount === 1 ? '' : 's'}.</li> : null}
            </ul>
          ) : null}
          {onDismissConflict ? (
            <Button size="sm" variant="ghost" className="mt-1 h-6 px-2 text-xs" onClick={onDismissConflict}>
              Dismiss
            </Button>
          ) : null}
        </AlertDescription>
      ) : null}
      <AlertAction className="flex gap-2">
        {onUpdateFromMain && !ended ? (
          <Button size="sm" variant="outline" disabled={updatingFromMain} onClick={onUpdateFromMain} data-testid="branch-update-from-main">
            {updatingFromMain ? 'Updating…' : 'Update from Main'}
          </Button>
        ) : null}
        <Button size="sm" onClick={onBackToMain}>
          Back to Main
        </Button>
        {onClose && !ended ? (
          <Button size="sm" variant="outline" onClick={onClose}>
            Close branch…
          </Button>
        ) : null}
      </AlertAction>
    </Alert>
  )
}
