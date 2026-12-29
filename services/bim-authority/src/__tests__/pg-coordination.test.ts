/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 * SPDX-License-Identifier: Apache-2.0
 *
 * Tests PgCoordinationStore against both a transactional SQL stub and (when
 * COORDINATION_PG_URL is set) a live Postgres database:
 * - Graceful no-op when the bim.model_coordination migration hasn't run yet
 * - Atomic read/modify/write with FOR UPDATE locking and strict write parsing
 * - Concurrent mutations serialized cleanly across reconnects
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { EMPTY_COORDINATION_STATE, upsertCoordinationClaim, type CoordinationActor } from "@permitzip/bim-kernel";
import { PgCoordinationStore } from "../pg-coordination";
import type { Sql } from "../pg-store";

/** Simulates PostgreSQL `jsonb` key ordering (shorter keys first, then lexicographical) so tests catch key-order bugs. */
function simulateJsonbReorder(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(simulateJsonbReorder);
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort((a, b) => (a.length !== b.length ? a.length - b.length : a < b ? -1 : a > b ? 1 : 0));
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (rec[k] !== undefined) out[k] = simulateJsonbReorder(rec[k]);
  }
  return out;
}

function makeFakeSql(tableExists: boolean) {
  const rows = new Map<string, unknown>();
  let locked = Promise.resolve();
  let lockCount = 0;

  const exec = (strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]> => {
    const query = strings.join("?").replace(/\s+/g, " ").trim().toLowerCase();
    if (query.includes("to_regclass")) {
      return Promise.resolve([{ ok: tableExists }]);
    }
    if (query.startsWith("select state from bim.model_coordination")) {
      const id = String(values[0]);
      if (query.includes("for update")) lockCount += 1;
      const hit = rows.get(id);
      return Promise.resolve(hit === undefined ? [] : [{ state: simulateJsonbReorder(structuredClone(hit)) }]);
    }
    if (query.startsWith("insert into bim.model_coordination")) {
      const id = String(values[0]);
      const payload = (values[1] as { value: unknown }).value;
      if (!rows.has(id)) rows.set(id, simulateJsonbReorder(structuredClone(payload)));
      return Promise.resolve([]);
    }
    if (query.startsWith("update bim.model_coordination")) {
      const payload = (values[0] as { value: unknown }).value;
      const id = String(values[1]);
      rows.set(id, simulateJsonbReorder(structuredClone(payload)));
      return Promise.resolve([]);
    }
    return Promise.reject(new Error(`Unexpected SQL: ${query}`));
  };

  const fn = Object.assign(exec, {
    json: (value: unknown) => ({ value }),
    begin: async <T>(work: (tx: typeof fn) => Promise<T>): Promise<T> => {
      const prev = locked;
      let release!: () => void;
      locked = new Promise<void>((r) => {
        release = r;
      });
      await prev;
      try {
        return await work(fn);
      } finally {
        release();
      }
    },
  });

  return { sql: fn as unknown as Sql, rows, lockCount: () => lockCount };
}

describe("PgCoordinationStore (#2793)", () => {
  const sam: CoordinationActor = { personId: "sam", personName: "Sam", kind: "agent", agentId: "claude", name: "Claude" };
  const alex: CoordinationActor = { personId: "alex", personName: "Alex", kind: "agent", agentId: "codex", name: "Codex" };

  it("degrades cleanly when the migration table is not yet present", async () => {
    const { sql } = makeFakeSql(false);
    const store = new PgCoordinationStore(sql);
    expect(await store.available()).toBe(false);
    expect(await store.read("model-1")).toEqual(EMPTY_COORDINATION_STATE);
    await expect(store.change("model-1", (s) => s)).rejects.toThrow(/not migrated|isn't migrated/i);
  });

  it("serializes concurrent cross-branch claims with FOR UPDATE locking so first claimant leads", async () => {
    const { sql, lockCount } = makeFakeSql(true);
    const store = new PgCoordinationStore(sql);
    expect(await store.available()).toBe(true);

    const now = Date.parse("2026-12-28T12:00:00.000Z");
    const [a, b] = await Promise.all([
      store.change("model-1", (s) => {
        const res = upsertCoordinationClaim(s, { line: "b-struct", actor: sam, title: "Roof framing", scope: { disciplines: ["structure"], areas: ["roof"] } }, now, () => "claim-1");
        if (!res.ok) throw new Error(res.reason);
        return res.state;
      }),
      store.change("model-1", (s) => {
        const res = upsertCoordinationClaim(s, { line: "b-mech", actor: alex, title: "Roof framing supports", scope: { disciplines: ["structure"], areas: ["roof"] } }, now + 1000, () => "claim-2");
        if (!res.ok) throw new Error(res.reason);
        return res.state;
      }),
    ]);
    expect(lockCount()).toBe(2);
    const final = await store.read("model-1");
    expect(final.claims).toHaveLength(2);
    const samClaim = final.claims.find((c) => c.actor.personId === "sam");
    const alexClaim = final.claims.find((c) => c.actor.personId === "alex");
    expect(samClaim?.role).toBe("lead");
    expect(alexClaim?.role).toBe("supporting");
    expect(alexClaim?.leadClaimId).toBe(samClaim?.id);
    expect(a.claims.length).toBeGreaterThanOrEqual(1);
    expect(b.claims.length).toBe(2);
  });

  it("refuses to overwrite damaged or unknown-version coordination rows (B10)", async () => {
    const { sql, rows } = makeFakeSql(true);
    const store = new PgCoordinationStore(sql);

    const v2Payload = { version: 2, nextSeq: 9, claims: [], dependencies: [], events: [], decisions: [], cursors: [] };
    rows.set("model-v2", v2Payload);
    await expect(store.read("model-v2")).rejects.toThrow(/newer server version/i);
    await expect(store.change("model-v2", (s) => s)).rejects.toThrow(/unsupported schema version 2/i);
    // Stored row must remain completely intact!
    expect(rows.get("model-v2")).toEqual(v2Payload);

    const damagedPayload = { version: 1, nextSeq: 3, claims: [{ broken: true }], dependencies: [], events: [], decisions: [], cursors: [] };
    rows.set("model-damaged", damagedPayload);
    await expect(store.change("model-damaged", (s) => s)).rejects.toThrow(/cannot be updated safely/i);
    expect(rows.get("model-damaged")).toEqual(damagedPayload);
  });

  const livePgUrl = process.env.COORDINATION_PG_URL;
  const liveTest = livePgUrl ? it : it.skip;
  liveTest("applies real SQL migration, serializes real FOR UPDATE transactions, persists across reconnect, and protects damaged rows against live Postgres", async () => {
    if (!livePgUrl) return;
    const sql = postgres(livePgUrl, { max: 4 });
    const migrationSql = readFileSync(path.resolve(__dirname, "../../db/migrations/20261228010000_bim_coordination.sql"), "utf8");
    const modelId = `pg-live-coord-${Date.now().toString(36)}`;
    const damagedId = `${modelId}-v2`;
    try {
      await sql.unsafe("create schema if not exists bim;");
      await sql.unsafe("create table if not exists bim.models (id text primary key);");
      await sql.unsafe(migrationSql);
      await sql`insert into bim.models (id) values (${modelId}), (${damagedId}) on conflict do nothing`;
      const store = new PgCoordinationStore(sql as unknown as Sql);
      expect(await store.available()).toBe(true);

      const now = Date.parse("2026-12-28T12:00:00.000Z");
      await Promise.all([
        store.change(modelId, (s) => {
          const r = upsertCoordinationClaim(s, { line: "b-struct", actor: sam, title: "Roof framing", scope: { disciplines: ["structure"], areas: ["Roof"] } }, now, () => "pg-claim-1");
          if (!r.ok) throw new Error(r.reason);
          return r.state;
        }),
        store.change(modelId, (s) => {
          const r = upsertCoordinationClaim(s, { line: "b-mech", actor: alex, title: "Roof framing supports", scope: { disciplines: ["structural"], areas: ["Rooftop"] } }, now + 1000, () => "pg-claim-2");
          if (!r.ok) throw new Error(r.reason);
          return r.state;
        }),
      ]);

      // Fresh store instance (simulating authority restart/reconnect) reads persisted claims and roles.
      const reconnected = new PgCoordinationStore(sql as unknown as Sql);
      const loaded = await reconnected.read(modelId);
      expect(loaded.claims).toHaveLength(2);
      expect(loaded.claims.some((c) => c.role === "lead")).toBe(true);
      expect(loaded.claims.some((c) => c.role === "supporting")).toBe(true);

      // Damaged / future-version row in real Postgres is refused and left untouched.
      const v2 = { version: 2, nextSeq: 7, claims: [], dependencies: [], events: [], decisions: [], cursors: [] };
      await sql`insert into bim.model_coordination (base_model_id, state) values (${damagedId}, ${sql.json(v2)})`;
      await expect(reconnected.change(damagedId, (s) => s)).rejects.toThrow(/unsupported schema version 2/i);
      const [afterRefusal] = await sql<{ state: unknown }[]>`select state from bim.model_coordination where base_model_id = ${damagedId}`;
      expect(afterRefusal?.state).toEqual(v2);
    } finally {
      await sql`delete from bim.model_coordination where base_model_id in (${modelId}, ${damagedId})`.catch(() => {});
      await sql`delete from bim.models where id in (${modelId}, ${damagedId})`.catch(() => {});
      await sql.end();
    }
  });
});
