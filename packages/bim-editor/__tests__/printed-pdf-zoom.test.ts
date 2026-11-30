/**
 * @jest-environment node
 *
 * Browser 2D/sheet zoom crispness tests (200%–800% zoom on ARCH D sheets):
 * - `printedWindow` keeps full native devicePixelRatio scale without falling back
 *   to a blurry 8192px whole-sheet cap when the visible paper window is measured.
 * - `DrawingCanvas` gives the PrintedPdfLayer wrapper `absolute inset-0` and passes
 *   `paperRef` so `visibleOnPaper` never measures a 0px-tall wrapper div.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { MAX_RENDER_PX, printedWindow } from '../src/editor/views-sheets/PrintedPdfLayer'

describe('PrintedPdfLayer high-zoom sharpness (200%–800%)', () => {
  // ARCH D 36" x 24" sheet in PDF points (72 pt/in)
  const PAGE_W = 36 * 72 // 2592 pt
  const PAGE_H = 24 * 72 // 1728 pt

  it.each([
    { label: '237% on 2x Retina', zoomPct: 2.37, ratio: 2, vpW: 1440, vpH: 900 },
    { label: '400% on 2x Retina', zoomPct: 4.0, ratio: 2, vpW: 1440, vpH: 900 },
    { label: '800% on 2x Retina', zoomPct: 8.0, ratio: 2, vpW: 1440, vpH: 900 },
    { label: '800% on 3x HiDPI', zoomPct: 8.0, ratio: 3, vpW: 1440, vpH: 900 },
  ])('renders $label at full native DPR without whole-sheet bitmap blur', ({ zoomPct, ratio, vpW, vpH }) => {
    const widthPx = 36 * 96 * zoomPct
    const heightPx = 24 * 96 * zoomPct
    const visible = { x0: widthPx * 0.4, y0: heightPx * 0.4, x1: widthPx * 0.4 + vpW, y1: heightPx * 0.4 + vpH }

    const win = printedWindow(PAGE_W, PAGE_H, widthPx, ratio, visible)
    const fullExpectedScale = (widthPx * ratio) / PAGE_W

    // Scale stays at full native screen sharpness (never crushed down to MAX_RENDER_PX / PAGE_W)
    expect(win.scale).toBeCloseTo(fullExpectedScale, 3)
    expect(win.canvasW).toBeLessThanOrEqual(MAX_RENDER_PX)
    expect(win.canvasH).toBeLessThanOrEqual(MAX_RENDER_PX)
    // Tile covers the entire visible viewport
    expect(win.placement.left * widthPx).toBeLessThanOrEqual(visible.x0 + 1)
    expect((win.placement.left + win.placement.width) * widthPx).toBeGreaterThanOrEqual(visible.x1 - 1)
    expect(win.placement.top * heightPx).toBeLessThanOrEqual(visible.y0 + 1)
    expect((win.placement.top + win.placement.height) * heightPx).toBeGreaterThanOrEqual(visible.y1 - 1)
  })

  it('centers clamped tiles on ultra-wide high-DPR viewports without clipping the center or distorting aspect', () => {
    const widthPx = 36 * 96 * 8 // 27648 CSS px
    const visible = { x0: 10000, y0: 5000, x1: 14200, y1: 7400 } // 4200x2400 CSS px at 3x DPR > 8192
    const win = printedWindow(PAGE_W, PAGE_H, widthPx, 3, visible)
    expect(win.canvasW).toBeLessThanOrEqual(MAX_RENDER_PX)
    expect(win.canvasH).toBeLessThanOrEqual(MAX_RENDER_PX)
    const tileCenterX = (win.placement.left + win.placement.width / 2) * widthPx
    expect(Math.abs(tileCenterX - (visible.x0 + visible.x1) / 2)).toBeLessThan(10)
  })

  it('DrawingCanvas wraps PrintedPdfLayer in absolute inset-0 and passes paperRef', () => {
    const src = readFileSync(path.resolve(__dirname, '../src/editor/views-sheets/DrawingCanvas.tsx'), 'utf8')
    expect(src).toContain('paperRef={paperRef}')
    expect(src).toMatch(/className=\{`pointer-events-none absolute inset-0/)
  })
})
