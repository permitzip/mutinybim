'use client'

import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { Button } from '../../ui/button'
import { cn } from '../../ui/cn'
import { openItemKey, type DocumentTabText } from './document-tabs'
import { sameOpen, type OpenItem } from './types'

export interface DocumentTab extends DocumentTabText {
  readonly item: OpenItem
}

/**
 * The open sheets and views, in the order they were opened, on the band above
 * the drawing. Click one to show it. The last one stays.
 */
export function DocumentTabBar({
  tabs,
  active,
  onActivate,
  onClose,
}: {
  readonly tabs: readonly DocumentTab[]
  readonly active: OpenItem
  readonly onActivate: (item: OpenItem) => void
  readonly onClose: (item: OpenItem) => void
}) {
  const activeKey = openItemKey(active)
  const activeRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const node = activeRef.current
    if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeKey])

  return (
    <div role="tablist" aria-label="Open sheets and views" data-testid="document-tabs" className="flex min-h-9 min-w-0 flex-1 items-end gap-0.5 overflow-x-auto px-1">
      {tabs.map((tab) => {
        const key = openItemKey(tab.item)
        const on = sameOpen(tab.item, active)
        return (
          <div
            key={key}
            ref={on ? activeRef : undefined}
            className={cn('flex max-w-52 shrink-0 items-center rounded-t-md border border-b-0', on ? 'relative z-10 -mb-px border-border bg-muted/40' : 'border-transparent')}
            data-testid={`document-tab-${key}`}
            data-active={on ? 'true' : 'false'}
          >
            <Button
              type="button"
              role="tab"
              aria-selected={on}
              variant="ghost"
              size="sm"
              title={tab.title}
              className={cn('h-7 min-w-0 flex-1 justify-start gap-1.5 rounded-b-none px-2 font-normal', on ? 'hover:bg-transparent' : 'text-muted-foreground')}
              onClick={() => onActivate(tab.item)}
            >
              <span className="shrink-0 text-[10px] tracking-wide text-muted-foreground uppercase">{tab.kindLabel}</span>
              <span className="truncate">{tab.label}</span>
            </Button>
            {on ? <span aria-hidden className="pointer-events-none absolute inset-x-2 bottom-0 h-0.5 bg-(--mutiny-selection)" /> : null}
            {tabs.length > 1 ? (
              <Button type="button" variant="ghost" size="icon-sm" className="mr-0.5 size-5 shrink-0" aria-label={`Close ${tab.title}`} onClick={() => onClose(tab.item)}>
                <X />
              </Button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
