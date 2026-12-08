import type { ModelState } from '@permitzip/bim-kernel'
import type { SyncClient } from '@permitzip/bim-sync'

type SavedSource = Pick<SyncClient, 'scheduleReady' | 'currentInterest' | 'confirmedModel'>

/** Export only the complete, acknowledged model still bound to this live editor. */
export function confirmedExportSource(
  channel: SavedSource | null | undefined,
  expectedModelId: string | null,
  shownModelId: string | null,
): ModelState | null {
  if (!expectedModelId || shownModelId !== expectedModelId || !channel?.scheduleReady() || channel.currentInterest() !== undefined) return null
  const saved = channel.confirmedModel()
  return saved?.modelId === expectedModelId ? saved : null
}
