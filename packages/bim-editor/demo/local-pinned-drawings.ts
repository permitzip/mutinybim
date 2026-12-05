import type { EditorUnderlaysPort } from '@permitzip/bim-editor-host'
import { SAMPLE_REFERENCE_FILE, SAMPLE_REFERENCE_ROOT } from './quantity-reference'

const base = '/api/bim/pinned-drawings/'

export function createDemoPinnedDrawings(reference?: EditorUnderlaysPort): EditorUnderlaysPort {
  return {
    async candidates(input) { return reference ? reference.candidates(input) : new Response(JSON.stringify({ files: [] }), { headers: { 'content-type': 'application/json' } }) },
    pageInfo: (input) => reference && input.fileId === SAMPLE_REFERENCE_FILE
      ? reference.pageInfo(input) : fetch(`${base}page?ref=${encodeURIComponent(input.fileId)}`),
    linework: ({ url }) => {
      if (reference && url === `${SAMPLE_REFERENCE_ROOT}/linework.json`) return reference.linework({ url })
      if (!url.startsWith(`${base}lines?`)) throw new Error('This linework does not belong to the local drawing store.')
      return fetch(url)
    },
    pinnedDrawings: {
      review: (body) => fetch(`${base}review`, { method: 'POST', body }),
      approve: (reviewId) => fetch(`${base}approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reviewId, approved: true }) }),
      save: (reviewId) => fetch(`${base}save`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reviewId, approved: true }) }),
    },
  }
}
