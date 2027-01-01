// SPDX-License-Identifier: Apache-2.0
// One of the two copies of the app in db-two-processes.test.ts.
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { openDb } from "../src/db";

const job = z.object({ file: z.string(), name: z.string(), rounds: z.int(), startAt: z.number() });
/** A call that finds the file locked took nothing, so it may ask again. Each try already waits 3 seconds. */
async function asking<T>(call: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try { return await call(); }
    catch (error) { if (tries === 5 || !String(error).includes("database is locked")) throw error; }
  }
}
process.once("message", (message: unknown) => {
  void (async () => {
    const { file, name, rounds, startAt } = job.parse(message);
    const db = openDb(file);
    const won: Record<"codes" | "states" | "refreshes" | "revoked", number[]> = { codes: [], states: [], refreshes: [], revoked: [] };
    const later = new Date(Date.now() + 600_000);
    for (let round = 0; round < rounds; round++) {
      // Both copies wait for the same moment, so each round is a real race. A timer is too coarse for the last part.
      const left = () => startAt + round * 20 - performance.timeOrigin - performance.now();
      if (left() > 4) await wait(left() - 4);
      while (left() > 0);
      if (await asking(() => db.takeAssistantCode(`code-${round}`))) won.codes.push(round);
      if (await asking(() => db.takeOAuthState(`state-${round}`))) won.states.push(round);
      const answer = await asking(() => db.rotateAssistantRefresh(`refresh-${round}`, "client",
        { accessHash: `access-${round}-${name}`, accessExpiresAt: later, refreshHash: `next-${round}-${name}`, refreshExpiresAt: later }));
      if (answer && "grant" in answer) won.refreshes.push(round);
      if (await asking(() => db.revokeAssistantToken(`revoke-${round}`))) won.revoked.push(round);
    }
    await db.close();
    process.send?.(won);
    process.disconnect();
  })();
});
process.send?.("ready");
