/**
 * @jest-environment jsdom
 *
 * One-click per-model switching for opt-in add-ons (`MUTINYBIM_OPT_IN_ADDONS`, #447):
 * - Listed opt-in add-ons stay off by default on unpinned models and stay out of `installedPacks()`.
 * - Opening Manage › Model settings › Add-ons (`AddonsPreview`) shows them in an "Opt-in add-ons"
 *   section with a 1-click Switch.
 * - Flipping the switch commits `set_model_addon` through the real kernel, immediately updates
 *   `modelSetupOf(model).pins`, `bindPinnedPacks(model)`, and `addonAvailability(model)`.
 * - Flipping off asks first and commits `set_model_addon { on: false }`, hiding its rows cleanly.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import '@testing-library/jest-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS, asRevision, executeCommand, modelSetupOf, withUpgradePolicy, type Command, type ModelState } from '@permitzip/bim-kernel'
import { addOnPack as OPENINGS_PACK, PACK_ID as OPENINGS_ID, PACK_VERSION as OPENINGS_VERSION } from 'bim-pack-openings'
import { availableHostPacks, bindPinnedPacks, installOptInPacks, installedPacks, optInPacks, releasePinnedPacks } from '../src/contracts/building-model/installed-packs'
import { addonAvailability } from '../src/editor/contributions/availability'
import { AddonsPreview } from '../src/editor/settings/AddonsPreview'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'

function makeModel(modelId: string): ModelState {
  const empty: ModelState = { modelId, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  const made = executeCommand(empty, { type: 'create_level', levelId: 'L1', name: 'Level 1', elevationMm: 0 })
  if (!made.ok) throw new Error(made.error.message)
  return made.model
}

describe('One-click per-model toggle for opt-in add-ons', () => {
  afterEach(() => {
    releasePinnedPacks('optin-one-click-model')
  })

  it('starts OFF, switches ON and OFF with one click in AddonsPreview, and binds live in the model', () => {
    const undo = installOptInPacks([OPENINGS_PACK])
    try {
      // Stays separate from installedPacks() so #447 invariants hold.
      expect(installedPacks()).toEqual([])
      expect(optInPacks()).toEqual([OPENINGS_PACK])

      let model = makeModel('optin-one-click-model')
      const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
      const submit = (cmd: Command): string | null => {
        const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd))
        if (!res.ok) return res.error.message
        model = res.model
        return null
      }

      // Off by default on an unpinned model.
      expect(modelSetupOf(model).pins).toEqual([])
      expect(addonAvailability(model, availableHostPacks()).active.has(OPENINGS_ID)).toBe(false)
      expect(bindPinnedPacks(model).packs.some((p) => p.manifest.id === OPENINGS_ID)).toBe(false)

      const view = render(
        <EditorHostProvider host={host}>
          <TooltipProvider>
            <AddonsPreview
              model={model}
              canEdit
              blockedReason=""
              submit={submit}
              onClose={jest.fn()}
              loadDisciplineRows={async () => ({ registered: [], firm: [] })}
            />
          </TooltipProvider>
        </EditorHostProvider>,
      )

      expect(screen.getByTestId('addons-opt-in-section')).toBeInTheDocument()
      const toggle = screen.getByTestId(`addon-switch-${OPENINGS_ID}`)
      expect(toggle).toHaveAttribute('aria-checked', 'false')

      // One click flips Openings ON for this model via kernel set_model_addon.
      act(() => {
        fireEvent.click(toggle)
      })
      expect(modelSetupOf(model).pins).toContainEqual({ id: OPENINGS_ID, version: OPENINGS_VERSION })
      expect(addonAvailability(model, availableHostPacks()).active.has(OPENINGS_ID)).toBe(true)
      expect(bindPinnedPacks(model).packs.some((p) => p.manifest.id === OPENINGS_ID)).toBe(true)

      // Re-render with updated model; switch shows ON, clicking opens confirm-off dialog.
      view.rerender(
        <EditorHostProvider host={host}>
          <TooltipProvider>
            <AddonsPreview
              model={model}
              canEdit
              blockedReason=""
              submit={submit}
              onClose={jest.fn()}
              loadDisciplineRows={async () => ({ registered: [], firm: [] })}
            />
          </TooltipProvider>
        </EditorHostProvider>,
      )
      expect(screen.getByTestId(`addon-switch-${OPENINGS_ID}`)).toHaveAttribute('aria-checked', 'true')

      act(() => {
        fireEvent.click(screen.getByTestId(`addon-switch-${OPENINGS_ID}`))
      })
      // Confirm AlertDialog must stack above the parent Dialog (z-[80]) so it never paints behind it.
      const confirmContent = document.querySelector('[data-slot="alert-dialog-content"]')
      expect(confirmContent).not.toBeNull()
      expect(confirmContent?.getAttribute('data-stacked')).toBe('true')
      expect(confirmContent?.className).toContain('z-[90]')
      act(() => {
        fireEvent.click(screen.getByTestId('addon-switch-off-confirm'))
      })
      expect(modelSetupOf(model).pins).toEqual([])
      expect(addonAvailability(model, availableHostPacks()).active.has(OPENINGS_ID)).toBe(false)
      expect(bindPinnedPacks(model).packs.some((p) => p.manifest.id === OPENINGS_ID)).toBe(false)
    } finally {
      undo()
    }
  })

  it('browser entries and default opt-in-addons stub keep installed-packs out of the eager entry bundle', () => {
    const repoRoot = path.resolve(__dirname, '../../..')
    for (const rel of [
      'packages/bim-editor/demo/entry.tsx',
      'packages/bim-editor/demo/opt-in-addons.ts',
      'apps/mutinybim-web/client/entry.tsx',
    ]) {
      const full = path.join(repoRoot, rel)
      if (!existsSync(full)) continue
      const src = readFileSync(full, 'utf8')
      expect(src).not.toMatch(/from\s+['"][^'"]*(?:installed-packs|bim-first-party)/)
    }
  })
})
