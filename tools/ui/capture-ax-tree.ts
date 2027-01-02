// SPDX-License-Identifier: Apache-2.0
//
// Live capture for the saved accessibility trees checked by `check-ax-tree.ts` (#3524).
// Opens one fixed screen of a disposable Showcase on a loopback dev server in headless
// Chrome, reads `Accessibility.getFullAXTree`, and saves it with the editor's own
// normalizer so a refreshed fixture diffs cleanly. It reads and never clicks or types.
//
//   npm run demo   (then, in another shell)
//   node --import tsx tools/ui/capture-ax-tree.ts --origin http://127.0.0.1:3095 --screen plan

import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import {
  evaluateAgentReadiness,
  formatAgentReadinessResult,
  type AgentReadinessResult,
  type AxTreeSnapshot,
} from '@permitzip/bim-editor/editor/accessibility/ax-tree-checker'
import { normalizeCdpAxTree, serializeAxTreeSnapshot } from '@permitzip/bim-editor/editor/accessibility/ax-tree-capture'
import { launchHeadlessChromeCdp, type CdpClient } from './click-reachability-cdp'
import { DEFAULT_AX_TREE_FIXTURES_DIR } from './check-ax-tree'

/** The Showcase model the capture opens. Never a person's model. */
export const CAPTURE_MODEL_ID = 'showcase-demo'
export const CAPTURE_MODEL_PATH = `/m/${CAPTURE_MODEL_ID}`

/** Screens reached by URL alone, so a capture presses nothing. */
export const CAPTURE_SCREENS = {
  plan: { query: 'view=plan', open: 'plan' },
  '3d': { query: 'view=3d', open: '3d' },
} as const

export type CaptureScreen = keyof typeof CAPTURE_SCREENS

export function isCaptureScreen(value: string): value is CaptureScreen {
  return Object.hasOwn(CAPTURE_SCREENS, value)
}

/**
 * The dev server's origin, exactly `http://127.0.0.1:<port>` with nothing after it.
 * Anything else (another host, `localhost`, https, a path, a query, credentials) is refused.
 */
export function captureOrigin(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port === '') return null
  if (value !== url.origin && value !== `${url.origin}/`) return null
  return url.origin
}

/** The page the capture opens for `screen`. */
export function captureUrl(origin: string, screen: CaptureScreen): string {
  return `${origin}${CAPTURE_MODEL_PATH}?${CAPTURE_SCREENS[screen].query}`
}

/** The fixture's screen name and file name, beside the committed Showcase fixtures. */
export function captureFixtureName(screen: CaptureScreen): string {
  return `showcase-${screen}-view`
}

/** The editor is loaded, idle and showing the requested view. */
export function readySelector(screen: CaptureScreen): string {
  return `[data-testid="building-model-root"][data-phase="ready"][data-mutiny-idle="true"][data-open="${CAPTURE_SCREENS[screen].open}"]`
}

export type CaptureResult =
  | { readonly ok: true; readonly tree: AxTreeSnapshot; readonly readiness: AgentReadinessResult }
  | { readonly ok: false; readonly error: string }

const cdpAxTreeAnswerSchema = z.looseObject({ nodes: z.array(z.unknown()) })

/**
 * The page's own server answers every project address with the model it was started
 * with, so opening `/m/showcase-demo` does not prove the Showcase is loaded: a dev server
 * started with another preset would be captured over the Showcase fixtures. This asks
 * that server, from the page, which model it serves.
 */
export const LOADED_MODEL_EXPRESSION = `fetch('/api/projects/${CAPTURE_MODEL_ID}/building-model', { credentials: 'same-origin' }).then((res) => (res.ok ? res.json() : null))`

const loadedModelAnswerSchema = z.looseObject({
  result: z.looseObject({ value: z.looseObject({ authority: z.looseObject({ modelId: z.string() }) }) }),
})

/** The id of the model the page's server serves, or an error saying why it is not known. */
export async function readLoadedModelId(client: CdpClient): Promise<{ readonly ok: true; readonly modelId: string } | { readonly ok: false; readonly error: string }> {
  const raw: unknown = await client.send('Runtime.evaluate', { expression: LOADED_MODEL_EXPRESSION, awaitPromise: true, returnByValue: true })
  const parsed = loadedModelAnswerSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: 'The dev server did not say which model it serves.' }
  return { ok: true, modelId: parsed.data.result.value.authority.modelId }
}

/**
 * Reads the whole accessibility tree from a page already on `capturedFrom`, keeping
 * landmarks and controls only (ignored nodes and text leaves are dropped and their
 * children re-parented), then checks it with the shared agent-readiness rule.
 * A reply that is not a tree is an error, never an empty screen.
 */
export async function captureAxTree(
  client: CdpClient,
  options: { readonly screen: string; readonly capturedFrom: string },
): Promise<CaptureResult> {
  await client.send('Accessibility.enable')
  const raw: unknown = await client.send('Accessibility.getFullAXTree')
  if (!cdpAxTreeAnswerSchema.safeParse(raw).success) {
    return { ok: false, error: `Chrome's accessibility tree for "${options.screen}" was not a list of nodes.` }
  }
  const normalized = normalizeCdpAxTree(raw, {
    screen: options.screen,
    capturedFrom: options.capturedFrom,
    pruneIgnored: true,
    pruneTextLeaves: true,
  })
  if (!normalized.ok) return { ok: false, error: normalized.error }
  const tree = renumberAxTree(normalized.tree)
  const readiness = evaluateAgentReadiness(tree, { screen: options.screen })
  return { ok: true, tree, readiness }
}

/**
 * Chrome's node ids change from one session to the next. Numbers them 1, 2, 3 in
 * document order (each root, then its children depth first, in Chrome's child order),
 * and lists the nodes in that order, so capturing the same screen twice gives the same
 * file and a real change shows as a small diff.
 */
export function renumberAxTree(tree: AxTreeSnapshot): AxTreeSnapshot {
  const byId = new Map(tree.nodes.map((node) => [node.nodeId, node]))
  const order: string[] = []
  const seen = new Set<string>()
  const visit = (id: string) => {
    if (seen.has(id) || !byId.has(id)) return
    seen.add(id)
    order.push(id)
    for (const child of byId.get(id)?.childIds ?? []) visit(child)
  }
  for (const node of tree.nodes) if (node.parentId === undefined || !byId.has(node.parentId)) visit(node.nodeId)
  for (const node of tree.nodes) visit(node.nodeId)
  const newId = new Map(order.map((id, i) => [id, String(i + 1)]))
  // A child Chrome listed but did not send keeps a name no renumbered node can have, so the checker still sees the tree cut short.
  const rename = (id: string) => newId.get(id) ?? `missing:${id}`
  return {
    ...tree,
    nodes: order.flatMap((id) => {
      const node = byId.get(id)
      if (!node) return []
      return [{
        ...node,
        nodeId: rename(node.nodeId),
        ...(node.parentId !== undefined ? { parentId: rename(node.parentId) } : {}),
        ...(node.childIds ? { childIds: node.childIds.map(rename) } : {}),
      }]
    }),
  }
}

export interface CaptureBrowser {
  readonly client: CdpClient
  navigate(url: string, waitMs?: number): Promise<void>
  waitForSelector(selector: string, timeoutMs?: number): Promise<boolean>
  close(): Promise<void>
}

export interface AxTreeCaptureCliIo {
  readonly stdout?: (line: string) => void
  readonly stderr?: (line: string) => void
  /** Replaceable in tests. Defaults to a disposable headless Chrome. */
  readonly launch?: (options: { chromePath?: string }) => Promise<CaptureBrowser>
  /** Replaceable in tests. Defaults to writing the file. */
  readonly writeFile?: (filePath: string, text: string) => void
}

const USAGE = [
  'Usage: node --import tsx tools/ui/capture-ax-tree.ts --origin http://127.0.0.1:<port> --screen <plan|3d> [options]',
  '',
  'Options:',
  '  --out <dir>        Folder for the saved tree (default: the committed Showcase fixtures)',
  '  --chrome <path>    Chrome or Chromium binary',
  '  --dry-run          Check the tree without saving it',
].join('\n')

/**
 * Exit codes, as `check-ax-tree.ts`:
 * - `0`: captured (and saved unless `--dry-run`), and the tree is agent-ready
 * - `1`: captured, but the tree needs a fallback (it is still saved, so the diff shows why)
 * - `2`: bad arguments, Chrome unavailable, the editor never became ready, the server is not serving the Showcase, or the tree could not be read
 */
export async function runAxTreeCapture(args: readonly string[], io: AxTreeCaptureCliIo = {}): Promise<number> {
  const stdout = io.stdout ?? ((line: string) => console.log(line))
  const stderr = io.stderr ?? ((line: string) => console.error(line))
  const values = new Map<string, string>()
  let dryRun = false
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === '--help' || arg === '-h') {
      stdout(USAGE)
      return 0
    }
    if (arg === '--dry-run') {
      dryRun = true
      continue
    }
    const next = args[i + 1]
    if ((arg === '--origin' || arg === '--screen' || arg === '--out' || arg === '--chrome') && next && !next.startsWith('--')) {
      values.set(arg, next)
      i += 1
      continue
    }
    stderr(`Error: unexpected argument "${arg ?? ''}".`)
    stderr(USAGE)
    return 2
  }

  const origin = captureOrigin(values.get('--origin') ?? '')
  if (!origin) {
    stderr('Error: --origin must be a bare http://127.0.0.1:<port> origin of a local Showcase.')
    return 2
  }
  const screen = values.get('--screen') ?? ''
  if (!isCaptureScreen(screen)) {
    stderr(`Error: --screen must be one of ${Object.keys(CAPTURE_SCREENS).join(', ')}.`)
    return 2
  }

  const url = captureUrl(origin, screen)
  const name = captureFixtureName(screen)
  const launch = io.launch ?? ((options: { chromePath?: string }) => launchHeadlessChromeCdp(options))
  let browser: CaptureBrowser
  try {
    const chromePath = values.get('--chrome')
    browser = await launch(chromePath ? { chromePath } : {})
  } catch (err) {
    stderr(`Error: could not start Chrome: ${err instanceof Error ? err.message : String(err)}`)
    return 2
  }
  try {
    await browser.navigate(url, 400)
    if (!(await browser.waitForSelector(readySelector(screen), 60_000))) {
      stderr(`Error: the editor at ${url} did not finish loading the ${screen} view.`)
      return 2
    }
    const loaded = await readLoadedModelId(browser.client)
    if (!loaded.ok) {
      stderr(`Error: ${loaded.error} Nothing is captured.`)
      return 2
    }
    if (loaded.modelId !== CAPTURE_MODEL_ID) {
      stderr(`Error: the dev server at ${origin} serves the model "${loaded.modelId}", not the Showcase, so nothing is captured. Start it with npm run demo.`)
      return 2
    }
    const result = await captureAxTree(browser.client, { screen: name, capturedFrom: url })
    if (!result.ok) {
      stderr(`Error: ${result.error}`)
      return 2
    }
    if (!dryRun) {
      const file = path.join(values.get('--out') ?? DEFAULT_AX_TREE_FIXTURES_DIR, `${name}.axtree.json`)
      ;(io.writeFile ?? ((p: string, text: string) => writeFileSync(p, text, 'utf8')))(file, serializeAxTreeSnapshot(result.tree))
      stdout(`Saved ${file} (${result.tree.nodes.length} nodes).`)
    }
    stdout(formatAgentReadinessResult(result.readiness))
    return result.readiness.agentReady ? 0 : 1
  } catch (err) {
    stderr(`Error: capture failed: ${err instanceof Error ? err.message : String(err)}`)
    return 2
  } finally {
    await browser.close()
  }
}

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  void runAxTreeCapture(process.argv.slice(2)).then((code) => {
    process.exitCode = code
  })
}
