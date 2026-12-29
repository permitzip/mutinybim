// SPDX-License-Identifier: Apache-2.0
import { EMPTY_COORDINATION_STATE, parseCoordinationStateStrict, readCoordinationState, type CoordinationState } from "@permitzip/bim-kernel";
import { BranchRefusal } from "@permitzip/bim-sync";
import { toJson } from "./pg-json";
import type { Sql } from "./pg-store";

/**
 * Shared cross-branch coordination storage in Postgres
 * (db/migrations/20261228010000_bim_coordination.sql).
 *
 * Uses per-model row locking (`SELECT ... FOR UPDATE`) inside a short
 * transaction so concurrent claims, dependency updates, and commit-time
 * change events across branches and authority instances serialize cleanly.
 *
 * Never overwrites damaged or newer-version coordination payloads: write paths
 * validate strictly via `parseCoordinationStateStrict` and refuse rather than
 * discarding unreadable stored data.
 */
export class PgCoordinationStore {
  private hasTable: Promise<boolean> | null = null;

  constructor(private readonly sql: Sql) {}

  /** Whether this database has reached the coordination migration (cached per process). */
  available(): Promise<boolean> {
    const known = this.hasTable;
    if (known) return known;
    const asked = this.sql<{ ok: boolean }[]>`select to_regclass('bim.model_coordination') is not null as ok`.then(
      (rows: readonly { ok: boolean }[]) => rows[0]?.ok === true,
      (err: unknown) => {
        this.hasTable = null;
        throw err;
      },
    );
    this.hasTable = asked;
    return asked;
  }

  async read(baseModelId: string): Promise<CoordinationState> {
    if (!(await this.available())) return EMPTY_COORDINATION_STATE;
    const [row] = await this.sql<{ state: unknown }[]>`
      select state from bim.model_coordination where base_model_id = ${baseModelId}`;
    if (!row) return EMPTY_COORDINATION_STATE;
    const parsed = readCoordinationState(row.state);
    if (parsed.unknownVersion) {
      console.error("[bim-authority] stored coordination row uses an unsupported schema version", { baseModelId });
      throw new BranchRefusal("Coordination data on this model was written by a newer server version and cannot be read safely here.");
    }
    if (parsed.dropped > 0) {
      console.error("[bim-authority] some stored coordination entries couldn't be read and were dropped on read", { baseModelId, dropped: parsed.dropped });
    }
    return parsed.state;
  }

  async change(baseModelId: string, mutate: (state: CoordinationState) => CoordinationState): Promise<CoordinationState> {
    if (!(await this.available())) {
      throw new Error("Cross-branch coordination storage isn't migrated on this database yet.");
    }
    return this.sql.begin(async (tx) => {
      await tx`
        insert into bim.model_coordination (base_model_id, state)
        values (${baseModelId}, ${tx.json(toJson(EMPTY_COORDINATION_STATE))})
        on conflict (base_model_id) do nothing`;
      const [row] = await tx<{ state: unknown }[]>`
        select state from bim.model_coordination where base_model_id = ${baseModelId} for update`;
      const strict = parseCoordinationStateStrict(row ? row.state : undefined);
      if (!strict.ok) {
        console.error("[bim-authority] refusing to overwrite damaged or unsupported coordination row", { baseModelId, reason: strict.reason });
        throw new BranchRefusal(`Coordination data on this model cannot be updated safely: ${strict.reason}`);
      }
      const next = mutate(strict.state);
      await tx`
        update bim.model_coordination
        set state = ${tx.json(toJson(next))}, updated_at = now()
        where base_model_id = ${baseModelId}`;
      return next;
    });
  }
}
