/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { openDb } from "../src/db";

const ROUNDS = 50;
const list = z.array(z.number());
const won = z.object({ codes: list, states: list, refreshes: list, revoked: list });

/** The next message from a copy, or a failure when it stops instead. */
async function said(child: ChildProcess): Promise<unknown> {
  return Promise.race([
    once(child, "message").then(([message]: unknown[]) => message),
    once(child, "exit").then(([code]) => { throw new Error(`a copy of the app stopped with ${code}`); }),
  ]);
}

// SQLite answers a call before the next one starts, so two handles in one process never race. Two processes do.
test("two copies of the app on one SQLite file never both use a code, a state or a token", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "web-store-"));
  const file = path.join(dir, "accounts.sqlite");
  const db = openDb(file);
  const copies = ["a", "b"].map(name => ({ name, child: fork(path.join(__dirname, "take-once-worker.ts"), {
    execArgv: ["--import", "tsx", "--no-warnings"], env: { ...process.env, TSX_TSCONFIG_PATH: path.join(__dirname, "../tsconfig.runtime.json") },
  }) }));
  try {
    const later = new Date(Date.now() + 600_000);
    await db.createUser({ id: "ann", email: "ann@example.test", displayName: "Ann", passwordHash: null });
    const grant = (id: string, refreshHash: string) => db.createAssistantGrant({ id, userId: "ann", clientId: "client", clientName: "Assistant", resource: "r", scope: "s",
      accessHash: `access-${id}`, accessExpiresAt: later, refreshHash, refreshExpiresAt: later });
    for (let round = 0; round < ROUNDS; round++) {
      await db.saveAssistantCode(`code-${round}`, { client_id: "client", user_id: "ann", redirect_uri: "https://app.example.test", code_challenge: "c", resource: "r", scope: "s" }, later);
      await db.saveOAuthState({ state: `state-${round}`, provider: "acme", codeVerifier: "v", returnTo: "/" });
      await grant(`rotate-${round}`, `refresh-${round}`);
      await grant(`revoke-${round}`, `revoke-${round}`);
    }
    await Promise.all(copies.map(({ child }) => said(child)));
    const startAt = performance.timeOrigin + performance.now() + 200;
    const answers = await Promise.all(copies.map(async ({ name, child }) => {
      const reply = said(child);
      child.send({ file, name, rounds: ROUNDS, startAt });
      return won.parse(await reply);
    }));
    const each = Array.from({ length: ROUNDS }, (_, round) => round);
    for (const kind of ["codes", "states", "refreshes", "revoked"] as const) {
      expect([kind, answers.flatMap(answer => answer[kind]).sort((a, b) => a - b)]).toEqual([kind, each]);
    }
  } finally {
    for (const { child } of copies) child.kill();
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
