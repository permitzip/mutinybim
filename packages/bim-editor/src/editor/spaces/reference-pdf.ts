import type { DrawingUnderlay } from '@permitzip/bim-kernel'
import type { EditorDataHost } from '@permitzip/bim-editor-host'
import { underlayPageInfoFrom } from './use-underlays'

/** Re-read outside the viewer's cache. When only a picture is available, pin the exact bytes used for picking. */
export async function readReferencePdf(
  port: EditorDataHost['underlays'],
  projectId: string,
  source: DrawingUnderlay['source'],
  signal: AbortSignal,
) {
  if (source.format !== 'pdf' || !source.page) throw new Error('Choose a page of a PDF.')
  const info = await underlayPageInfoFrom(port, projectId, source.ref, source.page, true)
  if (info.format !== 'pdf' || info.page !== source.page || ![info.width, info.height].every((v) => Number.isFinite(v) && v > 0)) throw new Error('The host did not return this PDF page.')
  const url = new URL(info.imageUrl, window.location.href)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('The page preview is not available from the host.')
  const res = await fetch(url, { signal, cache: 'no-store', credentials: 'same-origin' })
  if (!res.ok) throw new Error('The page preview did not load.')
  const blob = await res.blob()
  if (!blob.type.startsWith('image/') || blob.size === 0) throw new Error('The host did not return a page image.')
  if (info.sourceDigest && /^sha256:[a-f0-9]{64}$/.test(info.sourceDigest)) return { digest: info.sourceDigest, blob, info }
  const previewRevision = await new Blob([`pdf-page:${info.page}:${info.width}:${info.height}\n`, blob]).arrayBuffer()
  const bits = await crypto.subtle.digest('SHA-256', previewRevision)
  const hash = Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('')
  return { digest: `preview-sha256:${hash}`, blob, info }
}

/** A missing or unreadable source never upgrades a measurement to accepted. */
export async function observeReferencePdfs(
  port: EditorDataHost['underlays'],
  projectId: string,
  underlays: readonly DrawingUnderlay[],
  signal: AbortSignal,
) {
  const result = new Map<string, string>()
  const toRead = underlays.filter((u) => u.referenceMeasurements?.some((r) => r.review !== 'omitted'))
  for (let i = 0; i < toRead.length && !signal.aborted; i += 4) {
    await Promise.all(toRead.slice(i, i + 4).map(async (u) => {
      try {
        const { digest } = await readReferencePdf(port, projectId, u.source, signal)
        if (!signal.aborted) result.set(u.id, digest)
      } catch (err) {
        if (!signal.aborted) console.warn('[quantity handoff] a PDF could not be verified', { underlayId: u.id, err })
      }
    }))
  }
  return result
}
