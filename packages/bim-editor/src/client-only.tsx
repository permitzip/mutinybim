'use client'

import { Suspense, createElement, lazy, useEffect, useSyncExternalStore, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { isStaleChunkError } from './editor/contributions/chunk-error'

/**
 * A part of the editor that loads on demand and only in the browser (it needs
 * the window, WebGL or a big library): off the page's first download. On the
 * server and while the page hydrates it shows `loading` (or nothing); after
 * that it loads the module and renders it. Any bundler that splits on
 * `import()` gives it its own chunk.
 */
export interface ClientOnlyOptions {
  /** Always false: these parts never render on the server. */
  readonly ssr?: false
  /** Shown until the part has loaded. */
  readonly loading?: () => ReactNode
}

type Loaded<P> = ComponentType<P> | { readonly default: ComponentType<P> }

function componentOf<P>(loaded: Loaded<P>): ComponentType<P> {
  return typeof loaded === 'object' && loaded !== null && 'default' in loaded ? loaded.default : loaded
}

// Suspense handles pending imports only. Keep the surrounding editor mounted
// when a deployment removes a chunk and let the user decide when to reload.
function MissingTool() {
  useEffect(() => {
    toast.warning('Some editor tools could not load', {
      id: 'editor-tool-load-failed',
      description: 'Wait until all changes are saved, then reload this page.',
      duration: Infinity,
      closeButton: true,
    })
  }, [])
  return null
}

/** Parts whose code failed to load for another reason, each with how to load it afresh. */
const failedParts = new Set<() => void>()
/** Names each round's message, so a repeat failure shows a new one while the old one closes. */
let retryRound = 0

function retryFailedParts(): void {
  retryRound += 1
  const retries = [...failedParts]
  failedParts.clear()
  for (const retry of retries) retry()
}

// Any other loading failure may pass, so offer one Retry for all of them. A part
// can be a dialog or an overlay with no place of its own, hence a message. Each
// failure gets its own component: React would keep a shared one mounted across a
// failed retry, and the message would not come back.
function failedTool() {
  return function FailedTool() {
    useEffect(() => {
      toast.warning('Some editor tools did not load', {
        id: `editor-tool-retry-${retryRound}`,
        description: 'The rest of the editor still works. Press Retry. If they still do not load, wait until all changes are saved, then reload this page.',
        duration: Infinity,
        closeButton: true,
        action: { label: 'Retry', onClick: retryFailedParts },
      })
    }, [])
    return null
  }
}

export function clientOnly<P extends object>(load: () => Promise<Loaded<P>>, options: ClientOnlyOptions = {}): ComponentType<P> {
  // React.lazy keeps its first answer for good, so a retry needs a new one.
  const freshPart = (): LazyExoticComponent<ComponentType<P>> => lazy(async () => {
    try {
      return { default: componentOf(await load()) }
    } catch (error) {
      if (isStaleChunkError(error)) return { default: MissingTool }
      console.error('[building-model] an editor tool did not load', error)
      failedParts.add(retry)
      return { default: failedTool() }
    }
  })
  let part = freshPart()
  const listeners = new Set<() => void>()
  const retry = () => {
    part = freshPart()
    for (const listener of listeners) listener()
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  const loading = options.loading ?? (() => null)
  function ClientOnly(props: P) {
    // Null on the server and while the page hydrates.
    const Part = useSyncExternalStore(subscribe, () => part, () => null)
    if (!Part) return loading()
    return createElement(Suspense, { fallback: loading() }, createElement(Part as ComponentType<P>, props))
  }
  return ClientOnly
}
