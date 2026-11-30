'use client'

import { useMemo } from 'react'
import { ExternalLink, Link2 } from 'lucide-react'
import { detailsLinkedToElement, elementsLinkedToDetail, type ModelState } from '@permitzip/bim-kernel'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../ui/item'
import { Separator } from '../ui/separator'

/**
 * Shown in the Properties inspector for any selected model element: lists every
 * detail view linked directly (`linkedElementIds`) or via its system (`linkedSystemIds`),
 * with a one-click button to jump straight to that detail view.
 */
export function ElementLinkedDetails({
  model,
  elementId,
  onOpenView,
}: {
  readonly model: Pick<ModelState, 'elements'>
  readonly elementId: string
  readonly onOpenView?: (viewId: string) => void
}) {
  const details = useMemo(() => detailsLinkedToElement(model, elementId), [model, elementId])
  if (details.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5" data-testid="element-linked-details">
      <Separator />
      <div className="flex items-center gap-1.5">
        <Link2 className="size-3.5 text-muted-foreground" />
        <span className="text-xs font-medium text-muted-foreground">Linked details ({details.length})</span>
      </div>
      <ItemGroup className="gap-1">
        {details.map((d) => (
          <Item key={d.viewId} size="xs" variant="outline" className="gap-1.5 px-2 py-1" data-testid={`linked-detail-row-${d.viewId}`}>
            <ItemContent className="min-w-0">
              <ItemTitle className="truncate text-xs">{d.viewName}</ItemTitle>
              <ItemDescription className="flex items-center gap-1.5 text-[11px]">
                <Badge variant="secondary" className="px-1 py-0 text-[10px]">
                  {d.refCode}
                </Badge>
                <span>{d.linkKind === 'element' ? 'Direct link' : 'Via system'}</span>
              </ItemDescription>
            </ItemContent>
            {onOpenView && (
              <ItemActions>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1.5 text-xs"
                  onClick={() => onOpenView(d.viewId)}
                  data-testid={`open-linked-detail-${d.viewId}`}
                >
                  Open
                  <ExternalLink data-icon="inline-end" className="size-3" />
                </Button>
              </ItemActions>
            )}
          </Item>
        ))}
      </ItemGroup>
    </div>
  )
}

/**
 * Shown in ViewPropertiesPanel when inspecting a detail view: lists every model
 * element and system linked to this detail view (`linkedElementIds` / `linkedSystemIds`)
 * so engineers can see and click straight to what this detail documents.
 */
export function DetailLinkedElements({
  model,
  viewId,
  onSelectElement,
}: {
  readonly model: Pick<ModelState, 'elements'>
  readonly viewId: string
  readonly onSelectElement?: (elementId: string) => void
}) {
  const linked = useMemo(() => elementsLinkedToDetail(model, viewId), [model, viewId])
  if (linked.length === 0) {
    return (
      <div className="flex flex-col gap-1" data-testid="detail-linked-elements">
        <Separator />
        <span className="text-xs font-medium text-muted-foreground">Linked model elements</span>
        <p className="text-xs text-muted-foreground">No model elements linked to this detail yet.</p>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-1.5" data-testid="detail-linked-elements">
      <Separator />
      <div className="flex items-center gap-1.5">
        <Link2 className="size-3.5 text-muted-foreground" />
        <span className="text-xs font-medium text-muted-foreground">Linked model elements ({linked.length})</span>
      </div>
      <ItemGroup className="gap-1">
        {linked.map((entry) => (
          <Item key={`${entry.linkKind}:${entry.elementId}`} size="xs" variant="outline" className="gap-1.5 px-2 py-1" data-testid={`linked-element-row-${entry.elementId}`}>
            <ItemContent className="min-w-0">
              <ItemTitle className="truncate text-xs">{entry.label}</ItemTitle>
              <ItemDescription className="text-[11px]">{entry.linkKind === 'system' ? 'System' : entry.kind.replace(/_/g, ' ')}</ItemDescription>
            </ItemContent>
            {onSelectElement && entry.kind !== 'missing' && entry.linkKind === 'element' && (
              <ItemActions>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1.5 text-xs"
                  onClick={() => onSelectElement(entry.elementId)}
                  data-testid={`select-linked-element-${entry.elementId}`}
                >
                  Inspect
                </Button>
              </ItemActions>
            )}
          </Item>
        ))}
      </ItemGroup>
    </div>
  )
}
