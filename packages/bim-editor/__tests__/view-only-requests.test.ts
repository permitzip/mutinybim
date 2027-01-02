/** @jest-environment node */
import { markViewOnlyRequests, viewOnlyAddress } from '../demo/view-only-requests'

const page = 'http://127.0.0.1:3751/m/showcase-demo?view=plan&access=view'

it('marks requests to the page\'s own server with access=view and leaves other sites alone', () => {
  expect(viewOnlyAddress('/api/local/linked-models/list?projectId=showcase-demo', page)).toBe('http://127.0.0.1:3751/api/local/linked-models/list?projectId=showcase-demo&access=view')
  expect(viewOnlyAddress(new URL('http://127.0.0.1:3751/api/dev/proposals'), page)).toBe('http://127.0.0.1:3751/api/dev/proposals?access=view')
  expect(viewOnlyAddress('/api/dev/proposals?access=edit', page)).toBe('http://127.0.0.1:3751/api/dev/proposals?access=view')
  expect(viewOnlyAddress('https://tiles.example.org/1.png', page)).toBe('https://tiles.example.org/1.png')
})

it('marks every fetch and XMLHttpRequest a view-only page sends', async () => {
  const fetched: string[] = []
  const opened: string[] = []
  class FakeXhr { open(method: string, address: string | URL) { opened.push(`${method} ${String(address)}`) } }
  const win = {
    location: { href: page },
    fetch: async (input: RequestInfo | URL) => { fetched.push(input instanceof Request ? input.url : String(input)); return new Response('{}') },
    XMLHttpRequest: FakeXhr,
  } as unknown as Pick<typeof globalThis, 'fetch' | 'location' | 'XMLHttpRequest'>
  markViewOnlyRequests(win)
  await win.fetch('/api/dev/proposals', { method: 'POST', body: '{}' })
  await win.fetch(new Request('http://127.0.0.1:3751/api/local/drawing-sets/issue', { method: 'POST', body: '{}' }))
  await win.fetch('https://tiles.example.org/1.png')
  new win.XMLHttpRequest().open('PUT', '/api/local/linked-models/upload/0b0e1c9e-4a8e-4f61-9f0a-2d7c5f1e3b11')
  expect(fetched).toEqual([
    'http://127.0.0.1:3751/api/dev/proposals?access=view',
    'http://127.0.0.1:3751/api/local/drawing-sets/issue?access=view',
    'https://tiles.example.org/1.png',
  ])
  expect(opened).toEqual(['PUT http://127.0.0.1:3751/api/local/linked-models/upload/0b0e1c9e-4a8e-4f61-9f0a-2d7c5f1e3b11?access=view'])
})
