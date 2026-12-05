# Notes for coding agents

Read [CONTRIBUTING.md](CONTRIBUTING.md) first: sign-off, setup, tests and the
bedrock rule apply to agents exactly as to people.

**Start here:** the example scripts in `packages/bim-script/examples`
(`bim_script_reference({ example: "<name>" })` serves them). Copy the closest
one rather than starting from nothing; each runs as one
`bim_run_script` → check → `bim_apply_output`. Run one locally with
`npm run example -- <name>`. `packages/bim-mcp/__tests__/examples-run.test.ts`
runs them all; keep it green when you change the kit.

## Tools: script-first, ten at most

The script API is the product. AI writes code: an agent acts on a model by
writing a script with the kit (`packages/bim-script`), checking it, previewing
it and applying it after the person approves. The tools only run, check and
apply scripts, plus a few reads.

- The default tool list (the core pack) is at most 10 tools.
- New capabilities go into the script API and `bim_script_reference`, with a
  worked example, never as new default tools.
- Extra tool families are opt-in only: `--packs <family,…>`,
  `/packs/<family>/mcp`, or turned on in a session with `bim_enable_pack`
  (the server then sends `notifications/tools/list_changed`).
- Never make "all tools" the default anywhere: plugin bundle, hosted app, CLI.
- Never add a tool to the core pack without the maintainer's approval.
  `packages/bim-mcp/__tests__/core-tool-budget.test.ts` enforces the limit.
- What a script does of each add-on tool, and what is still missing:
  `docs/SCRIPTING-COVERAGE.md`. Close a gap in the kit, not with a tool.
- `docs/reference/` and `llms.txt` are generated from the code. After a change
  to the kit, a command, a calc, a pack read, an add-on or a tool, run
  `npm run docs` and commit the result; never edit them by hand.

### Why

Nov 7, 2026: we spent several thousand dollars building 159 add-on MCP tools
that no AI can use well. Models get confused by long tool lists. AI writes
code: the script API is the product. Stop building new MCP tools for features.
Build script API functions, documented in `bim_script_reference` with a worked
example.

### Forbidden

- A new MCP tool for a feature a script can do.
- Making "all tools" the default anywhere.
- Growing the core pack past 10 tools.

## Every feature & user-facing fix PR: Showcase + Script API + Live Dev MCP Verification

Every feature or user-facing fix pull request in MutinyBIM must ship as one cohesive vertical slice — **every capability must live on the Showcase product demo and be unified with the scripting API**:

1. **In the Showcase project (mandatory):** Demonstrate the feature or fixed capability live on a Showcase sheet in `packages/bim-first-party/src/seed/showcase.ts` (served by `npm run demo`) so anyone reviewing the product demo on localhost sees it working immediately.
2. **Unified with `@permitzip/bim-script`:** Expose every user-facing capability through `@permitzip/bim-script` (`kit-*.ts`, `reference.ts`, `reference-entries.ts`, runnable examples under `packages/bim-script/examples/`, and regenerated `docs/reference/` + `llms.txt` via `npm run docs`), keeping the core MCP pack at ≤ 10 tools.
3. **Verified live via dev server + live dev MCP:** Before marking work ready, run `bim-devserver` (`BIM_DEV_MODEL=showcase`) and the local MCP server (`node packages/bim-mcp/bin/mutinybim-mcp.mjs --http --model-server ws://127.0.0.1:<port>/sync --model showcase-demo --approve auto`) in dev mode, and exercise the scripting API end-to-end through `bim_script_reference`, `bim_run_script`, `bim_apply_output`, and read/check tools so you prove the live scripting surface behaves as expected.

## Every screen uses the shared theme and components

MutinyBIM has one look, defined once in `packages/bim-ui`:

- **Theme**: the `--mutiny-*` CSS variables (colors, fonts, radius) from
  `mutinyDefaultTheme` and `mutinyDarkTheme`. React screens get them from
  `MutinyThemeProvider`; server-rendered pages get the same variables from
  `themeStyleSheet()`. Light, dark and the computer's setting all come from
  there.
- **Components**: `Button`, `Badge`, `Alert`, `Empty`, `Separator`,
  `Spinner`, `Tooltip`, `ToggleGroup`, `ThemeToggle`, `Card`, `Input`,
  `Textarea`, `NativeSelect`, `Label`, `Field` and the brand marks, exported
  from `@permitzip/bim-ui`.

Rules for every screen, in the editor and in every app under `apps/`:

1. Draw controls with those components. Do not hand-roll a button, input,
   card, badge or alert.
2. Take every color, font and radius from a `--mutiny-*` variable. No hex
   colors, no inline `style` colors and no one-off stylesheets that pick their
   own palette. Layout utilities (flex, grid, gap, width) are fine.
3. Check the screen in light and in dark before you finish.
4. If a screen needs a primitive bim-ui lacks, add it to
   `packages/bim-ui/src/ui/` (colors from `--mutiny-*` only) in the same
   change, then use it. Never style a local copy instead.
5. Printed sheets and issued PDFs are the exception: paper stays black on
   white and never reads the theme.

## Post-Quantum Cryptography (PQC) — urgent policy (Dec 2026)

Following the **December 2026 NSA, ONCD, CISA, and NIST advisories** warning of
immediate threats to classical RSA and 256-bit elliptic-curve cryptography
(`P-256` / `ES256`, `Ed25519`, `X25519` / `Curve25519`), treat classical-only
ECC and RSA as **deprecated and unsafe for new work**. See
[`docs/CRYPTOGRAPHY.md`](docs/CRYPTOGRAPHY.md) for the full inventory and
migration plan.

- **No new classical-only ECC or RSA:** Never introduce new standalone
  `Ed25519`, `P-256` / `ES256`, `secp256k1`, or `RSA` signing, verification, or
  key-exchange paths.
- **Digital signatures (for issued record drawings, formal calculations,
  engineering reports, add-on packages, and key-log checkpoints):** Require
  **NIST FIPS 204 (`ML-DSA-65` / `ML-DSA-87`)**, **FIPS 205 (`SLH-DSA`)**, or a
  PQC hybrid during transition. `SignatureEnvelope`
  (`packages/bim-kernel/src/authorship/envelope.ts`) already supports open
  algorithm IDs and 64 KB signatures.
- **Key establishment / transport:** Require **NIST FIPS 203 (`ML-KEM-768` /
  `ML-KEM-1024`)** or hybrid `X25519MLKEM768` at TLS / transport boundaries.
- **Content digests / immutable pinning:** Keep digests algorithm-agile
  (`<alg>:<hex>` via `CONTENT_DIGEST_RE` / `parseDigest`). Accept `sha256`,
  `sha384`, and `sha512` (prefer `sha384` / `sha512` for long-term CNSA 2.0
  archival pinning); never accept `md5` or `sha1`.
- **Scope clarity:** Professional Engineer (PE) signing and sealing apply
  strictly to **issued record drawings, formal calculations, and engineering
  reports** — never to live/editable BIM models (engineers do not seal working
  models in practice) and never to Git commits or PRs (Git `Signed-off-by` is
  only the Apache-2.0 DCO contributor attestation). Model-level authorship and
  provenance records are internal design-history attribution only.
