import { useEffect, useRef, useState } from 'react'
import type { EditorRouter } from '@permitzip/bim-editor-host'
import { BRANCH_PARAM, branchIdFromHref } from '@permitzip/bim-editor/contracts/building-model/branch-href'
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Spinner } from '@permitzip/bim-ui'
import { parseModelReviews, parseReviewContext, type ModelReview, type ReviewContext, type ReviewSelection as Selection } from '../src/model-reviews'

interface Props {
  readonly router: EditorRouter
  readonly modelId: string
  readonly modelName: string
  readonly userId: string
  readonly onOpen: () => void
}

/** Follow the same location as BuildingModelSurface, including in-place switches and Back. */
export function Reviews({ router, modelId, ...props }: Props) {
  const { pathname, search } = router.useLocation()
  const model = encodeURIComponent(modelId)
  if (pathname !== `/m/${model}` && pathname !== `/m/${model}/`) return null
  const branch = branchIdFromHref(`?${search}`)
  const values = new URLSearchParams(search).getAll(BRANCH_PARAM)
  // An ambiguous or malformed copy selection must never fall back to Main's reviews.
  if (values.length && (values.length !== 1 || !branch)) return null
  const url = `/api/hosted/models/${model}/reviews${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`
  return <ReviewDialog key={JSON.stringify([props.userId, url])} {...props} url={url} copy={branch !== null} />
}

type Result = { readonly context?: ReviewContext } & (
  { readonly reviews: readonly ModelReview[] } | { readonly error: string }
)

async function loadReviews(url: string, userId: string, signal: AbortSignal, selection?: Selection): Promise<Result> {
  const response = await fetch(url, {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    headers: {
      Accept: 'application/json', 'X-Review-User': userId,
      ...(selection && { 'Content-Type': 'application/json' }),
    },
    ...(selection && { method: 'POST', body: JSON.stringify(selection) }),
  })
  if (response.status === 401) return { error: 'Sign in again and reopen this model to see shared reviews.' }
  if (response.status === 403 || response.status === 404) {
    const error = 'Reviews are unavailable here. Check your access and reopen the model.'
    const denied: unknown = response.status === 403 ? await response.json().catch(() => null) : null
    return denied && typeof denied === 'object' && 'context' in denied
      ? { error, context: parseReviewContext(denied.context) } : { error }
  }
  if (response.status === 409) return { error: 'The model or firm changed. Refresh to see the current choices and reviews.' }
  if (!response.ok) throw new Error('Review request failed')
  const body: unknown = await response.json()
  if (!body || typeof body !== 'object' || !('reviews' in body)) throw new Error('Missing reviews')
  const context = 'context' in body ? parseReviewContext(body.context) : undefined
  if (selection && context?.selected !== selection.key) throw new Error('Firm selection changed')
  if (context?.selected === null) return { context, reviews: [] }
  return { ...(context && { context }), reviews: parseModelReviews(body.reviews) }
}

function FirmChoices({ context, choose }: { context: ReviewContext; choose: (selection: Selection) => void }) {
  const active = context.choices.find(choice => choice.key === context.selected)
  const others = context.choices.filter(choice => choice.key !== context.selected)
  if (!context.choices.length) return <p role="status" className="text-sm">No firms are available for this sign-in.</p>
  return (
    <section aria-label="Review firm" className="min-w-0 space-y-2 text-sm wrap-anywhere">
      <h3 className="font-semibold">{active ? `Reviewing as ${active.name}` : 'Choose the firm you represent'}</h3>
      {others.length > 0 && <>
        <p className="text-(--mutiny-muted)">Your choice applies to all tabs using this sign-in.</p>
        <div className="flex flex-wrap gap-2">
          {others.map(({ key, name }) => (
            <Button key={key} type="button" variant="outline" className="h-auto max-w-full py-1.5 whitespace-normal wrap-anywhere"
              onClick={() => choose({ key, version: context.version })}>
              {active ? 'Switch to' : 'Use'} {name}
            </Button>
          ))}
        </div>
      </>}
    </section>
  )
}

function ReviewDialog({ modelName, userId, onOpen, url, copy }: Omit<Props, 'router' | 'modelId'> & { readonly url: string; readonly copy: boolean }) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const pending = useRef<AbortController | null>(null)
  const changes = useRef<BroadcastChannel | null>(null)

  function close() {
    pending.current?.abort()
    setResult(null)
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return
    function onVisibility() {
      if (document.hidden) close()
    }
    // Visible windows can share this sign-in. This is only a dismissal hint:
    // the server still checks the current firm and version on every request.
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        changes.current = new BroadcastChannel('mutinybim:review-firm')
        changes.current.onmessage = event => {
          if (event.data === 'changed') close()
        }
      } catch { /* Some embedded browsers disallow cross-tab messaging. */ }
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', close)
    return () => {
      pending.current?.abort()
      changes.current?.close()
      changes.current = null
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', close)
    }
  }, [open])

  async function refresh(selection?: Selection) {
    pending.current?.abort()
    const { signal } = (pending.current = new AbortController())
    // Dismiss old results immediately, even if the selection response is lost.
    if (selection) changes.current?.postMessage('changed')
    setResult(null)
    try {
      const next = await loadReviews(url, userId, signal, selection)
      if (signal.aborted) return
      // Also invalidate a window opened while the switch was in flight.
      if (selection) changes.current?.postMessage('changed')
      setResult(next)
    } catch {
      if (!signal.aborted) setResult({ error: 'Shared reviews could not be loaded. Refresh to try again.' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <Button ref={trigger} type="button" variant="outline" size="sm" aria-haspopup="dialog" aria-expanded={open} onClick={() => {
        onOpen()
        setOpen(true)
        void refresh()
      }}>Reviews</Button>
      <DialogContent onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus() }}>
        <DialogHeader>
          <DialogTitle>Shared reviews</DialogTitle>
          <DialogDescription className="wrap-anywhere">{modelName} · {copy ? 'Current copy' : 'Main'}</DialogDescription>
        </DialogHeader>
        {result?.context && <FirmChoices context={result.context} choose={selection => void refresh(selection)} />}
        <div className="flex items-center justify-between gap-3 text-sm">
          <span role="status" className="flex items-center gap-2 text-(--mutiny-muted)">
            {!result ? <><Spinner /> Loading reviews…</> : 'reviews' in result && result.context?.selected !== null ? (
              result.reviews.length === 0 ? 'No reviews have been shared here.' : `${result.reviews.length} ${result.reviews.length === 1 ? 'review' : 'reviews'}`
            ) : null}
          </span>
          <Button type="button" size="sm" variant="outline" disabled={!result} onClick={() => void refresh()}>Refresh</Button>
        </div>
        {result && 'error' in result ? <p role="alert" className="text-sm text-(--mutiny-danger)">{result.error}</p> : null}
        {result && 'reviews' in result && result.reviews.length > 0 ? (
          <ul className="min-w-0 divide-y divide-(--mutiny-border) border-t border-(--mutiny-border) text-sm wrap-anywhere">
            {result.reviews.map((review, index) => (
              <li key={index} className="space-y-2 py-4 last:pb-0">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold">{review.title}</h3>
                  <Badge variant="secondary">Revision {review.revision}</Badge>
                </div>
                <p className="text-(--mutiny-muted)">{review.firm}</p>
                <p className="whitespace-pre-wrap">{review.summary}</p>
              </li>
            ))}
          </ul>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
