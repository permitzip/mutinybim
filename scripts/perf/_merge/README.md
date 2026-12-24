# Checks of a very large branch: bench and notes (work in progress)

All data is made up: a copy of the Showcase, cut and grown. Run from the
repo root with `node --max-old-space-size=3072 --import tsx scripts/perf/_merge/<file>`.

- `fixture.ts <dir> plans house`: writes the branch (about 7,900 elements, 75 sheets) as a hosted app's data folder.
- `http.ts <dir> [here,apart]`: how long a request with three awaits waits while the checks run. Needs `claude/checks-own-process-k7q2`.
- `live.ts <dir> <port> [preview|stop]`: the same with the hosted app itself, signed in, on a copy of the folder. Set `HEAD_REV=83`.
- `child.ts`, `bench.ts`: longest hold of the event loop, stage by stage.
- `stack.ts <dir> <view> truss <counts>`: rows of trusses in one section (`CASE`, `TURN`).
- `views.ts <dir>`: a hash of every sheet's lines and findings, to compare two builds (`HASH=1`).

## Measured (2 CPUs, busy machine)

| Requests while the checks run | On the web process | In a process apart |
| --- | --- | --- |
| Bench: median / p90 / longest | 106 to 173 ms / 3.9 to 5.8 s / 10 to 23 s | 3 ms / 9 to 10 ms / 0.07 to 0.5 s |
| Hosted app, `/healthz`: median / p90 / longest | 112 ms / 2.4 s / 8.0 s | 12 ms / 30 ms / 2.5 s |

The 2.5 s left is comparing the branch with its parent, still on the web process.

Fix for stacked faces, one section along a row, CPU seconds for 50 / 100 / 200 trusses:
same truss 0.47 / 1.25 / 5.8 before, 0.46 / 0.24 / 0.31 after. Mesh twice as fine
1.16 / 4.1 / 19.2 before, 0.54 / 0.42 / 0.58 after. Trusses that are only nearly
alike gain 1.3 to 2.4 times and still grow faster than their number.

## Left to do: "checks still running" (`claude/checks-still-running-k7q2`)

That branch has the hosted half. Rebuild it on `claude/checks-own-process-k7q2`
(both change `proposal-checks.ts` and `checksOf` in `hosted-merges.ts`: keep the
runner, and pass it from the new `checksOf`). The tool half, not written:

- `packages/bim-mcp/src/scripts/apply-ledger.ts`: a phase `branch_checks` with a
  wrapper that marks a run pendable while it works and then restores the phase,
  and its own `message` and `next` words (today's name renders and prints).
- Wrap `planProposal` in `planBranchProposal` and a one-request read in
  `readPullRequests` (`scripts/tools.ts`).
- An ended run is read back only if the branch is still at the planned revision.
  Check it with the new call's own session. Otherwise run again.
- One sentence in `SENDING_SCRIPTS` (`packages/bim-script/src/discovery.ts`), then `npm run docs`.
- Tests: slow checks answer pending, the same call reads the one run, an
  unfinished check is never kept as a pass, a save in between starts new checks,
  and list reads don't wait for another branch's checks.
