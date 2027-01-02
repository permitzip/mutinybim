# @permitzip/bim-editor

The MutinyBIM Building Model editor, moving here screen by screen. It runs in
any app that implements the host contract in `@permitzip/bim-editor-host`.

## What's in it

- **`src/ui`**: the shadcn/ui primitives the editor draws with (MIT, see
  `src/ui/LICENSE-shadcn.md`), unchanged apart from import paths.
- **`src/host`**: `EditorHostProvider` and `useEditorHost`
  (`@permitzip/bim-editor/host`, light enough for any page of a host app); the
  standalone host `createLocalEditorHost({ authorityUrl })` on its own entry,
  `@permitzip/bim-editor/host/local` (one person on this computer, the local
  model server, no built-in agent, no file storage; it loads the kernel); and
  `checkEditorHostConformance(host)`, which every host should pass.
- **`src/editor`**: the editor's screens and helpers.

## Running it standalone

Wrap the editor in `<EditorHostProvider host={createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })}>`
and mount `sonner`'s `<Toaster />` once. Outside AIs (Claude, ChatGPT, Grok…)
connect to the model through the tool server, not through the editor.

Must not import host code: the open-source boundary lint fails the build otherwise.

## Measuring a slow connection

In the browser performance panel, record a model open and inspect the
`mutinybim:editor:` entries under Timings. The page keeps the latest measurement
per name. A local PerformanceObserver for `measure` entries can collect repeats.
These entries publish no identifiers and make no network requests.

- `connect` runs from starting the model session until the first live status,
  including token retrieval, socket setup and retries.
- `first-redraw` runs from the same start until the first model redraw returns.
  Later deferred geometry and the browser's paint can take additional time.
- `reconnect` runs from losing a live connection until live again, including
  backoff. It excludes time spent detecting a silent socket.
- `command-committed` and `command-rejected` run from the first socket send to
  the matching outcome, including resends. At most 128 unanswered commands are
  tracked. A command skipped at capacity stays unmeasured on retry.
  Queue time before first send and attempts without an outcome don't
  contribute to these durations.

Record failures separately when comparing runs. The timings cover completed
steps only and do not include time before the editor creates the session.
