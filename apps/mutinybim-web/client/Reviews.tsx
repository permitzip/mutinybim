import { useEffect, useRef, useState } from 'react'
import type { EditorRouter } from '@permitzip/bim-editor-host'
import { BRANCH_PARAM, branchIdFromHref } from '@permitzip/bim-editor/contracts/building-model/branch-href'
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Spinner } from '@permitzip/bim-ui'
import { parseModelReviews, type ModelReview } from '../src/model-reviews'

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

type Result = { readonly reviews: readonly ModelReview[] } | { readonly error: string }

async function loadReviews(url: string, userId: string, signal: AbortSignal): Promise<Result> {
  const response = await fetch(url, {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    headers: { Accept: 'application/json', 'X-Review-User': userId },
  })
  if (response.status === 401) return { error: 'Sign in again and reopen this model to see shared reviews.' }
  if (response.status === 403 || response.status === 404) return { error: 'Reviews are unavailable here. Check your access and reopen the model.' }
  if (response.status === 409) return { error: 'The model changed. Refresh to check for current reviews.' }
  if (!response.ok) throw new Error('Review request failed')
  const body: unknown = await response.json()
  if (!body || typeof body !== 'object' || !('reviews' in body)) throw new Error('Missing reviews')
  return { reviews: parseModelReviews(body.reviews) }
}

function ReviewDialog({ modelName, userId, onOpen, url, copy }: Omit<Props, 'router' | 'modelId'> & { readonly url: string; readonly copy: boolean }) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const pending = useRef<AbortController | null>(null)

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
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', close)
    return () => {
      pending.current?.abort()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', close)
    }
  }, [open])

  async function refresh() {
    pending.current?.abort()
    const { signal } = (pending.current = new AbortController())
    setResult(null)
    try {
      const next = await loadReviews(url, userId, signal)
      if (!signal.aborted) setResult(next)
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
        <div className="flex items-center justify-between gap-3 text-sm">
          <span role="status" className="flex items-center gap-2 text-(--mutiny-muted)">
            {!result ? <><Spinner /> Loading reviews…</> : 'reviews' in result ? (
              result.reviews.length === 0 ? 'No reviews have been shared here.' : `${result.reviews.length} ${result.reviews.length === 1 ? 'review' : 'reviews'}`
            ) : null}
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>Refresh</Button>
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
