import { useMemo, useRef } from 'react'
import { buildSheetBaseScene, buildSheetSceneFor, buildViewScene, documentIndex, withCategoryRegistry, type CategoryRegistry, type ModelState, type SheetScene, type ViewBackgrounds, type ViewFrame } from '@permitzip/bim-kernel'
import { fadeAppliedMarkups } from './redline-review'
import type { SheetTitle } from '../../contracts/building-model/sheet-title'

export type DrawingTarget = { readonly kind: 'sheet'; readonly sheetId: string } | { readonly kind: 'detail'; readonly viewId: string }

export interface DrawnScene {
  readonly scene: SheetScene | null
  readonly frame: ViewFrame | null
  readonly error: string | null
}

/**
 * The open sheet or view drawn as it prints. Keyed on the target's kind and id,
 * not the object: parents pass a fresh `target` literal on every render, and a
 * new scene each time restarts the printed PDF render before it can finish.
 * `categories` (the firm library's classes) lets Visibility/Graphics on a
 * firm class draw; absent, the built-in categories.
 *
 * When `includeMarkups` is `false` on a sheet, uses `buildSheetBaseScene` so
 * adding, editing, or erasing non-printing review markups preserves the exact
 * `SheetScene` object reference (zero base-sheet rebuild, zero SVG re-parse,
 * zero `PrintedPdfLayer` re-render).
 */
export function useDrawnScene(
  model: ModelState,
  target: DrawingTarget,
  title: SheetTitle,
  backgrounds: ViewBackgrounds | undefined,
  categories?: CategoryRegistry,
  opts?: { readonly includeMarkups?: boolean; readonly includeResolvedMarkups?: boolean },
): DrawnScene {
  const kind = target.kind
  const id = target.kind === 'sheet' ? target.sheetId : target.viewId
  const includeMarkups = opts?.includeMarkups ?? true
  const includeResolvedMarkups = opts?.includeResolvedMarkups ?? false
  const prevRef = useRef<DrawnScene | null>(null)
  return useMemo(() => {
    const draw = (): DrawnScene => {
      if (kind === 'sheet') {
        if (!includeMarkups) {
          const scene = buildSheetBaseScene(model, id, {
            ...title,
            ...(backgrounds ? { backgrounds } : {}),
          })
          if (prevRef.current && prevRef.current.scene === scene && prevRef.current.frame === null && prevRef.current.error === null) {
            return prevRef.current
          }
          const next: DrawnScene = { scene, frame: null, error: null }
          prevRef.current = next
          return next
        }
        const scene = buildSheetSceneFor(model, id, {
          ...title,
          ...(backgrounds ? { backgrounds } : {}),
          includeMarkups,
          includeResolvedMarkups,
        })
        const next: DrawnScene = { scene: fadeAppliedMarkups(scene, documentIndex(model).markupsBySheet.get(id) ?? []), frame: null, error: null }
        prevRef.current = next
        return next
      }
      const { scene, frame } = buildViewScene(model, id, backgrounds?.[id] ?? [])
      const next: DrawnScene = { scene, frame, error: null }
      prevRef.current = next
      return next
    }
    try {
      return categories ? withCategoryRegistry(categories, draw) : draw()
    } catch (err) {
      console.error('[DrawingCanvas] drawing failed', { kind, id, err })
      const next: DrawnScene = { scene: null, frame: null, error: kind === 'sheet' ? 'This sheet no longer exists.' : 'This view no longer exists.' }
      prevRef.current = next
      return next
    }
  }, [model, kind, id, title, backgrounds, categories, includeMarkups, includeResolvedMarkups])
}
