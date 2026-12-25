# Compatibility

What can change under a script, an add-on or a downstream build, and how a
change is announced. Lines marked **To agree with the maintainer** are open
choices, not policy yet.

## What is public

- **The script kit** (`@permitzip/bim-script`): every function in the
  generated [kit reference](reference/README.md) with the signature it shows,
  and every edit command `ctx.edit` takes ([commands](reference/commands.md)).
  `llms.txt` and `kitDeclarations()` are made from the same entries.
- **The sync protocol** (`packages/bim-sync/src/protocol-version.ts`):
  `PROTOCOL_VERSION`, the wire names in `PROTOCOL_FEATURES`, what a model
  server of a release advertises (`serverProtocol()`) and what a client reads
  (`clientProtocol()`).
- **Stored data**: the records a model saves.

Anything else a package exports is internal and may change in any release.
The add-on contract has its own version and change log:
[Writing an add-on](ADD-ON-CONTRACT.md) and `packages/bim-pack/PACK-CONTRACT.md`.

## Versions

Every package shares one version, and every green merge to `main` is a patch
release ([Releasing](RELEASING.md)).

- **Before kit 1.0:** a change that breaks a public kit function or command is
  called out in the pull request title and in the release notes.
- **From kit 1.0:** the kit follows semver. A breaking change needs a major
  release.
- Breaking means a script that worked can stop working: a function or command
  removed or renamed, a parameter removed or made required, an input it took
  refused, or a result field it read removed or changed in meaning. Adding a
  function, a command, an optional parameter or a result field is not
  breaking.

**To agree with the maintainer:** when the kit reaches 1.0, and whether the
kit gets its own version line apart from the shared package version.

## The sync protocol

- **Features are the unit of compatibility.** Peers exchange features in
  `hello` and `welcome`. A writer sends a newer shape only when the peer
  advertised the feature for it. Gated record shapes are named
  `schema:<kind>@<version>` (`recordFeature`).
- **Adding a feature never needs a version bump.** `PROTOCOL_VERSION` changes
  only when a peer that advertises nothing new can no longer talk to the
  server.
- **Withdrawing a feature** is deploying a server that no longer advertises
  it. The feature moves to `RETIRED_SERVER_FEATURES`, with the reason and its
  replacement, in the same change.
- A served feature stays served for at least **N releases** after its
  replacement ships. **To agree with the maintainer:** N, and whether it
  counts patch releases or minor releases.

## Deprecation

A deprecated kit function keeps working and warns for at least **N minor
releases**, and the reference marks it as deprecated. **To agree with the
maintainer:** N. The reference has no deprecated mark yet; adding one is a
later step.

The legacy MCP tool families are deprecated in favour of the kit and stay
opt-in ([AGENTS.md](../AGENTS.md)). They have no removal date.

## Stored data

Readers stay tolerant forever. Stored ids are open strings: a reader keeps a
value it does not know, a writer is strict, and a newer server never breaks an
older browser ([CONTRIBUTING.md](../CONTRIBUTING.md)).

## The shape check

Two tests keep a snapshot of the public shape in git, so a public change
always shows in the pull request's diff:

| Test | Snapshot | Holds |
| --- | --- | --- |
| `packages/bim-script/__tests__/public-shape.test.ts` | `golden/kit-shape.txt` beside it | Each kit function's name and signature, and each edit command's type |
| `packages/bim-sync/__tests__/protocol-shape.test.ts` | `golden/protocol-shape.txt` beside it | `PROTOCOL_VERSION`, `PROTOCOL_FEATURES`, the served and read features, and the retired list |

When either fails, the public shape changed. If you meant it, rewrite the
snapshots and commit them with your change:

```bash
UPDATE_GOLDEN=1 npx jest packages/bim-script/__tests__/public-shape.test.ts packages/bim-sync/__tests__/protocol-shape.test.ts
```

Say in the pull request what changed and whether it breaks anything. A
feature dropped from `serverProtocol()` or `PROTOCOL_FEATURES` fails the
protocol test, and the rewrite refuses, until the feature is listed in
`RETIRED_SERVER_FEATURES`. CI also checks the snapshot on the receiving
branch before the pull request or merge group. This catches a feature that
vanished from both the code and the proposed snapshot. The first snapshot
establishes the baseline.

The snapshots do not cover the types the kit's signatures name, the fields of
each edit command, features a model server adds only when it is configured to
serve them (beyond their names in `PROTOCOL_FEATURES`), or add-on extension
points.
