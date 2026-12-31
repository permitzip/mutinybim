# Review a BIM room study inside Mutiny

## From the agent to the operator

1. Save and sync the model. Run the read-only `room-study` example for one
   space. An agent can also call `thermal.proposeRoomStudy(ctx, { spaceId })`
   with a complete read. Inspect the returned plan. If it reports missing
   inputs, review `room-terminals` and propose any corrections separately.
2. Share the active editor address with its fragment replaced by the
   returned `editorFragment`. It contains just the model identity, revision
   and space ID. Keep this link within the authorized project. It opens
   **Thermal & Loads → Room CFD in 3D**. A person can also select a room
   here without an agent link.
3. Prepare the study. The host reads the current saved copy and runs
   the installed example again. The request cannot supply a model,
   executable script, solver input file, approval or publication path.
   Check the room, revision, HVAC sources, weather, design day, warnings,
   area and temperature assumptions, run limits and release scope.
4. Decline or use the operator key to **Approve and run**. The decision
   applies only to that fingerprint. The host permits one active study.
   Cancel if the design or assumptions need to change. Reopen the same
   room and prepare again to reconnect to an active job in the same session.
5. A qualified result still needs a separate decision. Discard it or use
   **Publish to this copy** to replace the previous release. Readers of
   this model copy can then view the field. See [3D playback](field-report.md).
   Incomplete, failed, stale or one-way results cannot be published.

The first study covers two one-minute intervals from the start of the
project design day with four playback samples per interval. The planner
starts at 600 air steps per interval and a maximum cell width of 0.5 m.
Review the adaptive limits before approval. Both wall grids can use up to
1,000 steps per interval and the refined run up to 2,000. The worker
withholds results if it cannot meet the Courant and convergence checks
within the approved limits. Review the net air volume, excluded probe count and obstruction IDs
when the room has a polygonal outline or solid furniture. The
terminal and equipment restrictions in [room review](room-review.md)
still apply. A configured workstation needs no user-prepared solver file
for a complete supported model. A room with doors or windows also needs
reviewed pressure, reservoir and opening schedules. For a fitted room,
check the two jambs of each opening against the local room outline and
the vertical extents against the floor. The planner selects detailed air
loops for these cases. See [fitted openings](dynamic-openings.md#fitted-openings).

## Configure a private host

Use an isolated Linux machine or service account with a trusted checkout,
its installed dependencies, Node with tsx, EnergyPlus 26.1 and OpenFOAM
Foundation 14. Load the OpenFOAM environment and make the EnergyPlus Python
API available on PYTHONPATH before starting the server. The worker runs
in a separate process. Provide OS isolation from private services, credentials
and untrusted writes. A frontend bundle alone cannot run a study.

The feature is opt-in. Configure these settings on the server only.

| Environment variable | Value |
|---|---|
| `MUTINYBIM_ROOM_WORKER` | Absolute path to the installed `tools/room-cfd/room-study-worker.mjs` |
| `MUTINYBIM_ROOM_RELEASES` | Absolute path to an existing private directory writable by the server, outside uploads and public roots |
| `MUTINYBIM_ROOM_OPERATOR` | Random operator key of 32–256 printable non-space ASCII characters, provisioned independently of the agent |
| `MUTINYBIM_ROOM_INPUTS` | Optional absolute path to a separate private directory of operator-approved [opening schedules](dynamic-openings.md) |

Never put an operator key in a script, model, URL, log or client build.
The authenticated web host requires same-origin HTTPS, an editor session
and write access to the exact copy. Use the local development host only
for disposable data on loopback with no external authority. Never expose
a development solver to other machines.

The optional schedule file is named with the base64url-encoded model ID
followed by `.json`. It holds `modelId`, `revision`, `spaceId` and
`openings` for the selected study. Replace it atomically for the next room
or revision. A mismatched file invalidates the request.

Reviews and unpublished results expire after ten minutes each. The host
rechecks authority and inputs throughout the run and before publishing.
The queue is local to a single server process. Restarting it cancels
unpublished work. Published data stays in the private release directory.

## Verification

Run `node --import tsx --test --test-concurrency=1 tools/room-cfd/room-study-*.test.mjs`
from the repository root. The tests cover the script link, strict input
checks, model changes, access revocation, cancellation and publication.
Actual solver qualification depends on a supported case and a configured host.
