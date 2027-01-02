/** @jest-environment node */
import { parseAccessibilityTree } from '@permitzip/bim-editor/editor/accessibility/ax-tree-checker'
import {
  captureAxTree,
  captureOrigin,
  captureUrl,
  readySelector,
  renumberAxTree,
  runAxTreeCapture,
  type CaptureBrowser,
} from '../capture-ax-tree'
import type { CdpClient } from '../click-reachability-cdp'

const role = (value: string) => ({ type: 'role', value })
const name = (value: string) => ({ type: 'computedString', value })

/** A small Chrome answer: a toolbar with two named buttons, an ignored wrapper and text leaves. */
function chromeAnswer(opts: { unnamedButton?: boolean } = {}) {
  return {
    nodes: [
      { nodeId: '1', ignored: false, role: role('RootWebArea'), name: name('MutinyBIM Showcase'), childIds: ['2'], backendDOMNodeId: 11, frameId: 'F' },
      { nodeId: '2', ignored: true, role: role('none'), parentId: '1', childIds: ['3'] },
      { nodeId: '3', ignored: false, role: role('toolbar'), name: name('Model tools'), parentId: '2', childIds: ['4', '6'] },
      { nodeId: '4', ignored: false, role: role('button'), name: name(opts.unnamedButton ? '' : 'Wall'), parentId: '3', childIds: ['5'], properties: [{ name: 'focusable', value: { type: 'booleanOrUndefined', value: true } }] },
      { nodeId: '5', ignored: false, role: role('StaticText'), name: name('Wall'), parentId: '4' },
      { nodeId: '6', ignored: false, role: role('button'), name: name('Door'), parentId: '3' },
    ],
  }
}

/** What `Runtime.evaluate` of the loaded-model question returns when the server serves `modelId`. */
const serving = (modelId: string) => ({ result: { type: 'object', value: { projectNumber: 'DEMO', references: [], authority: { url: 'ws://127.0.0.1:3095/sync', modelId } } } })

function fakeClient(answer: unknown, loadedModel: unknown = serving('showcase-demo')): CdpClient & { readonly calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    async send<T>(method: string): Promise<T> {
      calls.push(method)
      if (method === 'Runtime.evaluate') return loadedModel as T
      return (method === 'Accessibility.getFullAXTree' ? answer : {}) as T
    },
  }
}

function fakeBrowser(answer: unknown, ready = true, loadedModel?: unknown) {
  const visited: string[] = []
  const waited: string[] = []
  let closed = false
  const client = fakeClient(answer, loadedModel)
  const browser: CaptureBrowser = {
    client,
    async navigate(url) { visited.push(url) },
    async waitForSelector(selector) { waited.push(selector); return ready },
    async close() { closed = true },
  }
  return { browser, client, visited, waited, isClosed: () => closed }
}

function io(browser: CaptureBrowser) {
  const out: string[] = []
  const err: string[] = []
  const written = new Map<string, string>()
  return {
    out, err, written,
    io: {
      stdout: (l: string) => out.push(l),
      stderr: (l: string) => err.push(l),
      launch: async () => browser,
      writeFile: (p: string, text: string) => { written.set(p, text) },
    },
  }
}

describe('capture-ax-tree', () => {
  it('accepts only a bare loopback http origin', () => {
    expect(captureOrigin('http://127.0.0.1:3095')).toBe('http://127.0.0.1:3095')
    expect(captureOrigin('http://127.0.0.1:3095/')).toBe('http://127.0.0.1:3095')
    for (const bad of [
      'http://localhost:3095', 'https://127.0.0.1:3095', 'http://127.0.0.1', 'http://10.0.0.5:3095',
      'http://127.0.0.1:3095/m/other', 'http://127.0.0.1:3095?x=1', 'http://u:p@127.0.0.1:3095', 'not a url', '',
    ]) expect(captureOrigin(bad)).toBeNull()
  })

  it('opens only the Showcase model, on the requested view', () => {
    expect(captureUrl('http://127.0.0.1:3095', 'plan')).toBe('http://127.0.0.1:3095/m/showcase-demo?view=plan')
    expect(captureUrl('http://127.0.0.1:3095', '3d')).toBe('http://127.0.0.1:3095/m/showcase-demo?view=3d')
    expect(readySelector('3d')).toContain('[data-open="3d"]')
    expect(readySelector('plan')).toContain('[data-mutiny-idle="true"]')
  })

  it('keeps landmarks and controls, drops ignored nodes, text leaves and session ids, and re-parents children', async () => {
    const client = fakeClient(chromeAnswer())
    const result = await captureAxTree(client, { screen: 'showcase-plan-view', capturedFrom: 'http://127.0.0.1:3095/m/showcase-demo?view=plan' })
    expect(client.calls).toEqual(['Accessibility.enable', 'Accessibility.getFullAXTree'])
    if (!result.ok) throw new Error(result.error)
    expect(result.tree.nodes.map((n) => n.name?.value)).toEqual(['MutinyBIM Showcase', 'Model tools', 'Wall', 'Door'])
    expect(result.tree.nodes.find((n) => n.name?.value === 'Model tools')?.parentId).toBe('1')
    expect(JSON.stringify(result.tree)).not.toMatch(/backendDOMNodeId|frameId|focusable/)
    expect(result.readiness.status).toBe('agent_ready')
    expect(parseAccessibilityTree(result.tree).ok).toBe(true)
  })

  it('reports a reply that is not a tree as an error, never as an empty screen', async () => {
    for (const answer of [{}, { nodes: 'x' }, null]) {
      const result = await captureAxTree(fakeClient(answer), { screen: 's', capturedFrom: 'u' })
      expect(result.ok).toBe(false)
    }
  })

  it('saves the normalized tree beside the fixtures and exits 0 when agent-ready', async () => {
    const fake = fakeBrowser(chromeAnswer())
    const run = io(fake.browser)
    const code = await runAxTreeCapture(['--origin', 'http://127.0.0.1:3095', '--screen', 'plan', '--out', 'OUT'], run.io)
    expect(code).toBe(0)
    expect(fake.visited).toEqual(['http://127.0.0.1:3095/m/showcase-demo?view=plan'])
    expect(fake.waited).toEqual([readySelector('plan')])
    const [file, text] = [...run.written][0] ?? []
    expect(file?.replace(/\\/g, '/')).toBe('OUT/showcase-plan-view.axtree.json')
    const saved = parseAccessibilityTree(JSON.parse(text ?? 'null'))
    expect(saved.ok && saved.tree.screen).toBe('showcase-plan-view')
    expect(fake.isClosed()).toBe(true)
  })

  it('still saves a tree with an unnamed control, so the diff shows it, and exits 1', async () => {
    const fake = fakeBrowser(chromeAnswer({ unnamedButton: true }))
    const run = io(fake.browser)
    expect(await runAxTreeCapture(['--origin', 'http://127.0.0.1:3095', '--screen', '3d'], run.io)).toBe(1)
    expect(run.written.size).toBe(1)
    expect(run.out.join('\n')).toMatch(/fallback/i)
  })

  it('does not save with --dry-run', async () => {
    const fake = fakeBrowser(chromeAnswer())
    const run = io(fake.browser)
    expect(await runAxTreeCapture(['--origin', 'http://127.0.0.1:3095', '--screen', 'plan', '--dry-run'], run.io)).toBe(0)
    expect(run.written.size).toBe(0)
  })

  it('exits 2 and saves nothing when the editor never becomes ready or Chrome answers nonsense', async () => {
    for (const fake of [fakeBrowser(chromeAnswer(), false), fakeBrowser({ nodes: 5 })]) {
      const run = io(fake.browser)
      expect(await runAxTreeCapture(['--origin', 'http://127.0.0.1:3095', '--screen', 'plan'], run.io)).toBe(2)
      expect(run.written.size).toBe(0)
      expect(fake.isClosed()).toBe(true)
    }
  })

  it('captures nothing when the dev server serves another model, or will not say which', async () => {
    for (const loadedModel of [serving('blank-demo'), { result: { type: 'object', value: null } }, { exceptionDetails: { text: 'TypeError: Failed to fetch' } }]) {
      const fake = fakeBrowser(chromeAnswer(), true, loadedModel)
      const run = io(fake.browser)
      expect(await runAxTreeCapture(['--origin', 'http://127.0.0.1:3095', '--screen', 'plan'], run.io)).toBe(2)
      expect(run.written.size).toBe(0)
      expect(fake.client.calls).not.toContain('Accessibility.getFullAXTree')
      expect(run.err.join('\n')).toMatch(/Showcase|which model/)
      expect(fake.isClosed()).toBe(true)
    }
  })

  it('refuses another host, an unknown screen or a stray argument before starting Chrome', async () => {
    let launched = false
    const base = io(fakeBrowser(chromeAnswer()).browser)
    const guarded = { ...base.io, launch: async () => { launched = true; return fakeBrowser(chromeAnswer()).browser } }
    expect(await runAxTreeCapture(['--origin', 'http://example.com:80', '--screen', 'plan'], guarded)).toBe(2)
    expect(await runAxTreeCapture(['--origin', 'http://127.0.0.1:3095', '--screen', 'approvals'], guarded)).toBe(2)
    expect(await runAxTreeCapture(['--origin', 'http://127.0.0.1:3095', '--screen', 'plan', '--click', 'Approve'], guarded)).toBe(2)
    expect(launched).toBe(false)
  })
})

describe('renumberAxTree', () => {
  it('gives the same file for the same screen whatever ids Chrome used', async () => {
    const shifted = JSON.parse(JSON.stringify(chromeAnswer()).replace(/"(nodeId|parentId)":"(\d+)"/g, (_m, k: string, v: string) => `"${k}":"${Number(v) + 40}"`).replace(/"childIds":\[([^\]]*)\]/g, (_m, list: string) => `"childIds":[${list.replace(/"(\d+)"/g, (_x, v: string) => `"${Number(v) + 40}"`)}]`)) as unknown
    const a = await captureAxTree(fakeClient(chromeAnswer()), { screen: 's', capturedFrom: 'u' })
    const b = await captureAxTree(fakeClient(shifted), { screen: 's', capturedFrom: 'u' })
    if (!a.ok || !b.ok) throw new Error('capture failed')
    expect(b.tree).toEqual(a.tree)
    expect(a.tree.nodes.map((n) => n.nodeId)).toEqual(['1', '2', '3', '4'])
  })

  it('keeps a tree that Chrome cut short visibly cut short', () => {
    const tree = renumberAxTree({ nodes: [{ nodeId: '9', childIds: ['10', '77'] }, { nodeId: '10', parentId: '9' }] })
    expect(tree.nodes[0]?.childIds).toEqual(['2', 'missing:77'])
  })
})
