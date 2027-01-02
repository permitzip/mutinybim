/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { jsonForPostgres, openSupabaseStore } from "../src/db-supabase";

function recording(...outcomes: string[]) {
  const sent: { url: string; method: string | undefined; body: RequestInit["body"] }[] = [];
  const store = openSupabaseStore({
    url: "https://records.example.test", secretKey: "fixture",
    fetchImpl: async (url, init) => {
      sent.push({ url, method: init?.method, body: init?.body });
      const code = outcomes.shift();
      return code ? new Response(JSON.stringify({ code }), { status: 409 }) : new Response(null, { status: 204 });
    },
  });
  return { store, sent };
}
const until = new Date("2040-01-01T00:00:00Z");

test("a reset retries one rolled-back serialization conflict with the same link", async () => {
  const { store, sent } = recording("40001");
  await store.createPasswordReset("link", "ada", until);
  const call = { url: "https://records.example.test/rest/v1/rpc/web_create_password_reset", method: "POST",
    body: JSON.stringify({ p_token_hash: "link", p_user_id: "ada", p_expires_at: until.toISOString() }) };
  expect(sent).toEqual([call, call]);
});

test("a second conflict is surfaced and unrelated errors are never retried", async () => {
  const twice = recording("40001", "40001");
  await expect(twice.store.createPasswordReset("link", "ada", until)).rejects.toMatchObject({ code: "40001" });
  expect(twice.sent).toHaveLength(2);
  const duplicate = recording("23505");
  await expect(duplicate.store.createPasswordReset("link", "ada", until)).rejects.toMatchObject({ code: "23505" });
  expect(duplicate.sent).toHaveLength(1);
  const missing = recording("PGRST202");
  await expect(missing.store.createPasswordReset("link", "ada", until)).rejects.toThrow("20270101100000_password_reset_create.sql");
  expect(missing.sent).toHaveLength(1);
});

test("the request keeps complete emoji and literal escapes and refuses NUL before sending", async () => {
  expect(jsonForPostgres(["\ud800", "\udc00", "\\ud800", "\\u0000", "🏠"])).toBe(JSON.stringify(["\ufffd", "\ufffd", "\\ud800", "\\u0000", "🏠"]));
  const { store, sent } = recording();
  await expect(store.createPasswordReset("link", "a\u0000da", until)).rejects.toThrow("NUL");
  expect(sent).toHaveLength(0);
});
