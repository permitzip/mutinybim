import type { EditorUnderlaysPort } from '@permitzip/bim-editor-host'

const base = '/api/bim/pinned-drawings/'

export function createDemoPinnedDrawings(): EditorUnderlaysPort {
  return {
    async candidates() { return new Response(JSON.stringify({ files: [] }), { headers: { 'content-type': 'application/json' } }) },
    pageInfo: ({ fileId }) => fetch(`${base}page?ref=${encodeURIComponent(fileId)}`),
    linework: ({ url }) => {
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
