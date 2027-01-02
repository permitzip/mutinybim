/** @jest-environment node */
/**
 * #3500, the HTTP routes: a view-only page (`access=view`) marks every request to the local server, and the server's
 * routes refuse its changes as the hub refuses its edits on /sync. Its reads are still served, and an ordinary session
 * still changes what it asks to.
 */
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createDemoLinkedModels } from '../../bim-editor/demo/local-linked-models'
import { viewOnlyAddress } from '../../bim-editor/demo/view-only-requests'
import { startEphemeralServer } from './start-ephemeral-server'
import { VIEW_ONLY_REFUSAL, viewSessionActionRefusal, viewSessionRefusal } from '../src/screen-session'

jest.setTimeout(120_000)

const at = (address: string) => new URL(address, 'http://127.0.0.1:3751')

test('a view-only request is served only when it reads', () => {
  const view = (address: string) => at(`${address}${address.includes('?') ? '&' : '?'}access=view`)
  for (const method of ['GET', 'HEAD', 'OPTIONS']) expect(viewSessionRefusal(method, view('/api/local/linked-models/list'))).toBeNull()
  for (const address of ['/api/local/drawing-sets/history', '/api/local/drawing-sets/status', '/api/thermal/run', '/auth/native/sign-out']) {
    expect(viewSessionRefusal('POST', view(address))).toBeNull()
  }
  for (const [method, address] of [['POST', '/api/part-preview'], ['POST', '/api/local/drawing-sets/print'], ['POST', '/api/local/drawing-sets/issue'],
    ['PUT', '/api/local/linked-models/upload/0b0e1c9e-4a8e-4f61-9f0a-2d7c5f1e3b11'], ['POST', '/api/dev/proposals'], ['POST', '/api/dev/proposals/p-1/approve'],
    ['PUT', '/api/local/policy'], ['DELETE', '/api/local/policy?scope=firm'], ['POST', '/issue'], ['POST', '/api/a-route-added-later'], [undefined, '/api/dev/proposals']] as const) {
    expect(viewSessionRefusal(method, view(address))).toBe(VIEW_ONLY_REFUSAL)
  }
  // Routes whose body names the action wait for it: only the reads pass.
  expect(viewSessionRefusal('POST', view('/api/dev/merges'))).toBeNull()
  expect(viewSessionActionRefusal(view('/api/dev/merges'), 'list')).toBeNull()
  expect(viewSessionActionRefusal(view('/api/thermal/room-study'), 'status')).toBeNull()
  for (const action of ['propose', 'decide', 'record', undefined, 7]) expect(viewSessionActionRefusal(view('/api/dev/merges'), action)).toBe(VIEW_ONLY_REFUSAL)
  for (const action of ['prepare', 'approve', 'publish', 'cancel']) expect(viewSessionActionRefusal(view('/api/thermal/room-study'), action)).toBe(VIEW_ONLY_REFUSAL)
  // Without access=view, nothing is refused here: the local demo edits as before.
  expect(viewSessionRefusal('POST', at('/api/dev/proposals'))).toBeNull()
  expect(viewSessionRefusal('POST', at('/api/dev/proposals?access=edit'))).toBeNull()
  expect(viewSessionActionRefusal(at('/api/dev/merges'), 'propose')).toBeNull()
})

test('the page marks only requests to its own server', () => {
  const page = 'http://127.0.0.1:3751/m/showcase-demo?view=plan&access=view'
  expect(viewOnlyAddress('/api/dev/proposals?model=showcase-demo', page)).toBe('http://127.0.0.1:3751/api/dev/proposals?model=showcase-demo&access=view')
  expect(viewOnlyAddress('http://example.org/tiles/1.png', page)).toBe('http://example.org/tiles/1.png')
})

test('on the local demo, each write route refuses a view-only session, serves its reads, and still takes an ordinary edit', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mutiny-view-routes-'))
  const server = await startEphemeralServer('blank', {
    BIM_DEV_NATIVE_SIGNIN: '0',
    BIM_DEV_DRAWING_SETS_DIR: path.join(dir, 'sets'),
    BIM_DEV_LINKED_DIR: path.join(dir, 'linked'),
    BIM_DEV_LIBRARY_DIR: path.join(dir, 'library'),
  })
  try {
    const { origin } = server
    const page = `${origin}/m/blank-demo?view=plan&access=view`
    // The two sessions' requests, as the page sends them: the view-only one marked, the ordinary one not.
    const viewFetch: typeof fetch = (href, init) => fetch(viewOnlyAddress(String(href), page), init)
    const editFetch: typeof fetch = (href, init) => fetch(new URL(String(href), origin), init)
    const json = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })
    const refused = async (res: { readonly status: number; json(): Promise<unknown> }) => {
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: VIEW_ONLY_REFUSAL })
    }
    const head = async () => (await (await editFetch('/debug/head')).json() as { revision: number }).revision
    const revision = await head()

    // Linked files: the view-only session lists them, but linking one is refused and leaves nothing behind.
    const viewLinks = createDemoLinkedModels('Screen', viewFetch)
    const editLinks = createDemoLinkedModels('Priya', editFetch)
    const projectId = 'blank-demo'
    const references = async () => (await (await viewLinks.linkedModels.list({ projectId }, {})).json() as { references: unknown[] }).references
    const request = { fileName: 'House.ifc', bytes: 64, label: 'House', discipline: 'architecture' as const }
    expect(await references()).toEqual([])
    await refused(await viewLinks.linkedModels.startUpload!({ projectId, request }))
    await refused(await viewFetch('/api/local/linked-models/upload/0b0e1c9e-4a8e-4f61-9f0a-2d7c5f1e3b11', { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: 'x' }))
    expect(await references()).toEqual([])
    expect((await editLinks.linkedModels.startUpload!({ projectId, request })).ok).toBe(true)
    expect(await references()).toHaveLength(1)

    // The dev proposal queue: reading it is fine; queueing a change is not.
    const proposal = { title: 'Add a level', agent: 'Screen test', commands: [{ type: 'create_level', levelId: 'lvl-view-3500', name: 'VIEW TEST', elevationMm: 9000 }] }
    const queued = async () => (await (await viewFetch('/api/dev/proposals')).json() as { proposals: unknown[] }).proposals
    expect(await queued()).toEqual([])
    await refused(await viewFetch('/api/dev/proposals', json(proposal)))
    expect(await queued()).toEqual([])
    expect((await editFetch('/api/dev/proposals', json(proposal))).ok).toBe(true)
    expect(await queued()).toHaveLength(1)

    // Branch merges: listing is a read, proposing one is not.
    const merges = (fetcher: typeof fetch, request: unknown) => fetcher('/api/dev/merges', json({ userId: 'local-screen', projectId, request }))
    expect((await merges(viewFetch, { action: 'list' })).status).toBe(200)
    await refused(await merges(viewFetch, { action: 'propose', body: {} }))
    await refused(await merges(viewFetch, { nothing: 'named' }))
    expect((await merges(editFetch, { action: 'list' })).status).toBe(200)

    // Drawing sets: history and status read; a print or an issue is refused.
    const set = { projectId, modelId: projectId, byName: 'Screen' }
    expect((await viewFetch('/api/local/drawing-sets/status', json(set))).status).toBe(200)
    expect((await viewFetch('/api/local/drawing-sets/history', json(set))).status).toBe(200)
    await refused(await viewFetch('/api/local/drawing-sets/print', json(set)))
    await refused(await viewFetch('/api/local/drawing-sets/issue', json(set)))
    expect((await editFetch('/api/local/drawing-sets/status', json(set))).status).toBe(200)

    // Firm and project settings: read, not changed.
    const stage = async () => (await (await viewFetch(`/api/local/policy?projectId=${projectId}`)).json() as { policy: { lifecycleStage?: string } }).policy.lifecycleStage
    const before = await stage()
    await refused(await viewFetch('/api/local/policy', { ...json({ scope: `project:${projectId}`, lifecycleStage: 'construction_documents' }), method: 'PUT' }))
    expect(await stage()).toBe(before)
    expect((await editFetch('/api/local/policy', { ...json({ scope: `project:${projectId}`, lifecycleStage: 'construction_documents' }), method: 'PUT' })).status).toBe(200)
    expect(await stage()).toBe('construction_documents')

    // A part script preview and an issued sheet are refused before they run.
    await refused(await viewFetch('/api/part-preview', { ...json({ source: 'export default {}', values: {} }), headers: { 'content-type': 'application/json', origin, 'x-part-user': 'local-screen' } }))
    await refused(await viewFetch('/issue', { method: 'POST' }))

    // None of it touched the model.
    expect(await head()).toBe(revision)
  } finally {
    await server.stop()
  }
})
