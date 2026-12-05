# Group commit recovery drill

Run this opt-in drill from the repository root with Node 22.13 or newer, Python
3, the root and authority dependencies installed, and a local PostgreSQL
installation. Run it as a non-root user.

```sh
npm ci
npm ci --prefix services/bim-authority
python3 services/bim-authority/drills/group-commit-recovery.py --pg-bin /path/to/postgres/bin
```

Omit `--pg-bin` when `initdb`, `pg_ctl`, and `psql` are already on `PATH`.
Use `--tmp-dir /path/to/scratch` to choose where the temporary cluster lives.
For a quick first run, add `--case durable-replay`.
The runner starts PostgreSQL on a private loopback port using the local,
disposable identity, and authority migration SQL. It never accepts a path to
an existing cluster or a database URL. It stops its cluster on exit and needs
no deployed service, real project data, or model-provider account.

- **Durable save retry.** Replay the formal save pilot's `WitnessDurableReplay`
  with the real Postgres store. One process is killed after its write returns
  and before the client receives an answer. After the database lease expires,
  a different process returns the original revision for the same key and
  command without adding any rows. Changing the command under that key is
  refused and leaves the same durable state.
- **Batch rollback.** A database trigger refuses the second outcome in one
  statement with two decided edits. Neither request is acknowledged and the
  durable revision, elements, connections, settings, journal, and outcomes
  are unchanged. Removing the trigger and retrying through a new process
  commits both requests in one batch.
- **Snapshot and journal agreement.** Replay `WitnessTwoRevisions` and restart
  the owner. Its snapshot must equal the original synthetic model plus the
  persisted journal. Dropping the last journal entry must differ.
- **Live authority restart.** Start the real authority server, save from the
  editor's sync client over WebSocket, and shut down the process. Reconnect to
  a different server process at the saved revision. Replaying the original
  request returns the same answer and does not change any durable rows. The
  test signs in through the shipping single-user host with an ephemeral
  loopback key server so it also uses the production group commit path.
- **Checkpoint and journal suffix.** The shipping lineage checkpointer writes
  a branch checkpoint after its first edit. Commit another edit without
  checkpointing it. Replaying just the later delta on top of the stored
  checkpoint must match a full replay from the original fork, and the reopened
  store must return that same state. Leaving out the later delta must differ.

The exact commit-before-reply crash uses private IPC around the shipping
sequencer and Postgres store. The WebSocket restart case uses an ordinary
server shutdown after a save, not an instrumented server. Neither stops
PostgreSQL mid-transaction, models disk loss, assesses history purging, or
proves untested schedules safe. The earlier `group-commit-store.ts` drill
already covers the old owner's **unwritten** batch.
