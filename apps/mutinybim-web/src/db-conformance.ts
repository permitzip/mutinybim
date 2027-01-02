// SPDX-License-Identifier: Apache-2.0
/**
 * What every `WebStore` must do, whichever database is behind it. A host that
 * brings its own store runs this against it, as the built-in ones are run in
 * `__tests__/db-conformance.test.ts`:
 *
 *   const results = await runWebStoreConformance(() => openMyStore(url));
 *
 * Accounts, sessions and permissions live in this store, so the checks are
 * mostly about refusing: two writers at once, links used twice, conditions that
 * no longer hold, and people reaching what isn't theirs. Use a disposable
 * database. The checks make their own people and models and leave them behind,
 * and some of them clear out every expired row.
 *
 * A race here is two calls started together in this process. A store that does
 * each call without waiting, as SQLite does, runs them one after the other. Race
 * such a store from two processes as well (`__tests__/db-two-processes.test.ts`).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { ModelCreation, WebStore } from "./db";
import type { ForkPin, ForkRequest } from "./fork-permissions";
import type { NewModelFile } from "./model-files";

export interface StoreCheckResult {
  readonly check: string;
  /** "skipped" when the store leaves out the optional operations the check is about. */
  readonly outcome: "passed" | "failed" | "skipped";
  /** Why it failed or was skipped; empty when it passed. */
  readonly detail: string;
}

/** `other` is a second connection to the same database, as a second copy of the app would have. */
type Check = (store: WebStore, other: WebStore) => Promise<void>;
class Skipped extends Error {}
/** An optional operation, or the end of the check when this store doesn't have it. */
function offered<T>(operation: T | undefined, what: string): T {
  if (operation === undefined) throw new Skipped(`This store has no ${what}.`);
  return operation;
}

const MINUTE = 60_000;
const soon = () => new Date(Date.now() + MINUTE);
const past = () => new Date(Date.now() - MINUTE);
const id = (name: string) => `${name}-${randomUUID()}`;
/** Copies lists and rows, so a driver's own row class or another realm's arrays compare by what they hold. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return Array.from(value, plain);
  if (value instanceof Map) return new Map([...value].map(([key, item]) => [plain(key), plain(item)]));
  if (value instanceof Set) return new Set([...value].map(plain));
  return typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)])) : value;
}
const same = (actual: unknown, expected: unknown, ...message: [string?]) => assert.deepEqual(plain(actual), plain(expected), ...message);

async function person(store: WebStore, name: string, options: { readonly confirmed?: boolean; readonly password?: string } = {}) {
  const key = id(name);
  const email = `${key}@example.test`;
  await store.createUser({ id: key, email, displayName: name, passwordHash: options.password ?? null });
  if (options.confirmed !== false) assert.equal(await store.confirmEmail(key, email), true);
  return { id: key, email };
}

async function model(store: WebStore, ownerId: string, name = "Clinic"): Promise<string> {
  return (await store.createModel({ id: id("model"), ownerId, name })).id;
}

async function shared(store: WebStore, modelId: string, ownerId: string, userId: string, role: "view" | "edit"): Promise<string> {
  assert.equal(await store.share({ modelId, userId, role, invitedBy: ownerId }), true);
  const grant = (await store.sharesOf(modelId)).find(row => row.user_id === userId);
  assert.ok(grant, "the new share is listed");
  return grant.grant_id;
}

/** Starts both at once and returns what each answered. A rejection counts as an answer. */
async function race<T>(a: () => Promise<T>, b: () => Promise<T>): Promise<(T | "rejected")[]> {
  return (await Promise.allSettled([a(), b()])).map(r => r.status === "fulfilled" ? r.value : "rejected");
}
const winners = <T>(answers: readonly T[], won: (answer: T) => boolean) => answers.filter(won).length;

async function grant(store: WebStore, userId: string, hashes: { access?: string; refresh?: string; until?: Date } = {}) {
  const row = { id: id("grant"), access: hashes.access ?? id("access"), refresh: hashes.refresh ?? id("refresh") };
  await store.createAssistantGrant({ id: row.id, userId, clientId: "client", clientName: "Assistant", resource: "https://app.example.test/mcp", scope: "models",
    accessHash: row.access, accessExpiresAt: hashes.until ?? soon(), refreshHash: row.refresh, refreshExpiresAt: hashes.until ?? soon() });
  return row;
}

async function team(store: WebStore, owner: { id: string }, members: readonly { id: string; email: string }[]): Promise<string> {
  const teamId = randomUUID();
  const { organizations } = store;
  assert.equal(await organizations.change(owner.id, { action: "create", team: teamId, name: "Studio" }), true);
  for (const member of members) {
    const invitation = randomUUID();
    assert.equal(await organizations.change(owner.id, { action: "invite", team: teamId, invitations: [{ id: invitation, email: member.email }] }), true);
    assert.equal(await organizations.change(member.id, { action: "accept", id: invitation }), true);
  }
  return teamId;
}

export const WEB_STORE_CHECKS: Readonly<Record<string, Check>> = {
  async "an email address belongs to one account, in any letter case"(store, other) {
    const ada = await person(store, "ada", { confirmed: false });
    const row = await store.userById(ada.id);
    same(row && { id: row.id, email: row.email, name: row.display_name, hash: row.password_hash, scheme: row.color_scheme, confirmed: row.email_confirmed_at },
      { id: ada.id, email: ada.email, name: "ada", hash: null, scheme: "system", confirmed: null });
    assert.equal((await other.userByEmail(ada.email.toUpperCase()))?.id, ada.id);
    await assert.rejects(store.createUser({ id: id("copy"), email: ada.email.toUpperCase(), displayName: "Copy", passwordHash: null }));
    assert.equal(await store.userByEmail("nobody@example.test"), null);
    assert.equal(await store.userById("nobody"), null);
    await store.renameUser(ada.id, "Ada L.");
    await store.setColorScheme(ada.id, "dark");
    await store.setPassword(ada.id, "scrypt$one");
    const changed = await other.userById(ada.id);
    same([changed?.display_name, changed?.color_scheme, changed?.password_hash], ["Ada L.", "dark", "scrypt$one"]);

    const email = `${id("race")}@example.test`;
    const join = (db: WebStore) => () => db.createUser({ id: id("race"), email, displayName: "Race", passwordHash: null });
    assert.equal(winners(await race(join(store), join(other)), answer => answer !== "rejected"), 1, "two sign-ups at once make one account");
  },

  async "a sign-in belongs to one account, and the last way in stays"(store, other) {
    const ada = await person(store, "ada", { confirmed: false }), bea = await person(store, "bea", { confirmed: false });
    const subject = id("subject");
    await store.linkIdentity("acme", subject, ada.id);
    await other.linkIdentity("acme", subject, bea.id);
    assert.equal((await store.userByIdentity("acme", subject))?.id, ada.id, "a linked sign-in never moves");
    assert.equal(await store.userByIdentity("other", subject), null);
    same([await store.identitySubject(ada.id, "acme"), await store.identitySubject(bea.id, "acme")], [subject, null]);

    await store.confirmIdentityEmail("acme", subject, bea.id, bea.email);
    await store.confirmIdentityEmail("acme", subject, ada.id, bea.email);
    await store.confirmIdentityEmail("other", subject, ada.id, ada.email);
    same([(await store.userById(ada.id))?.email_confirmed_at, (await store.userById(bea.id))?.email_confirmed_at], [null, null]);
    await store.confirmIdentityEmail("acme", subject, ada.id, ada.email.toUpperCase());
    const first = (await store.userById(ada.id))?.email_confirmed_at;
    assert.ok(first);
    assert.equal(await store.confirmEmail(ada.id, ada.email), true);
    assert.equal((await store.userById(ada.id))?.email_confirmed_at, first, "the first confirmation time stays");
    assert.equal(await store.confirmEmail(ada.id, bea.email), false);

    assert.equal(await store.unlinkIdentity(ada.id, "acme"), "last_auth_method");
    assert.equal(await store.unlinkIdentity(ada.id, "other"), "not_found");
    await store.linkIdentity("zeta", id("subject"), ada.id);
    same(await store.identitiesOf(ada.id), ["acme", "zeta"]);
    same((await race(() => store.unlinkIdentity(ada.id, "acme"), () => other.unlinkIdentity(ada.id, "zeta"))).sort(), ["deleted", "last_auth_method"]);
    await store.setPassword(ada.id, "scrypt$one");
    const [left] = await store.identitiesOf(ada.id);
    assert.ok(left);
    assert.equal(await store.unlinkIdentity(ada.id, left), "deleted");
  },

  async "a hosted sign-up saves the account and its sign-in together, or neither"(store) {
    const key = id("hosted"), email = `${key}@example.test`;
    assert.equal(await store.createSupabaseUser({ id: key, email, displayName: "Hosted" }), true);
    assert.equal((await store.userByIdentity("supabase", key))?.id, key);
    assert.equal(await store.createSupabaseUser({ id: id("again"), email, displayName: "Again" }), false);
    const taken = id("taken"), fresh = `${taken}@example.test`;
    await store.linkIdentity("supabase", taken, key);
    assert.equal(await store.createSupabaseUser({ id: taken, email: fresh, displayName: "Taken" }), false);
    assert.equal(await store.userByEmail(fresh), null);
  },

  async "a session opens only its own account, until it ends"(store, other) {
    const ada = await person(store, "ada"), bea = await person(store, "bea");
    const [one, two, old] = [id("token"), id("token"), id("token")];
    const sessionId = await store.createSession(one, ada.id, soon(), "password", { label: "x".repeat(90) });
    await store.createSession(two, ada.id, soon(), "acme");
    await store.createSession(old, ada.id, past(), "password");
    const session = await other.session(one);
    same([session?.id, session?.user.id, session?.via, session?.label.length], [sessionId, ada.id, "password", 80]);
    assert.equal((await other.userBySession(two))?.id, ada.id);
    same([await store.session(old), await store.userBySession(old), await store.session("unknown")], [null, null, null]);
    await store.touchSession(one);
    const listed = await store.sessionsOf(ada.id, one);
    same(listed.map(row => row.current).sort(), [false, true]);
    assert.equal(await store.deleteSessionById(sessionId, bea.id), false);
    assert.ok(await store.session(one));
    assert.equal(await store.deleteSessionById(sessionId, ada.id), true);
    assert.equal(await other.userBySession(one), null);

    await store.createSession(one, ada.id, soon(), "password");
    await store.deleteSessionsOf(ada.id, one);
    same([(await store.userBySession(one))?.id, await store.userBySession(two)], [ada.id, null]);
    const key = id("key"), access = await grant(store, ada.id);
    await store.createAgentKey({ id: id("agent"), userId: ada.id, keyHash: key, label: "CLI", last4: "1234" });
    await store.revokeAccountCredentials(ada.id, one);
    same([(await other.userBySession(one))?.id, await other.userByAgentKey(key), await other.assistantGrantByAccess(access.access)], [ada.id, null, null]);
    await store.deleteSessionsOf(ada.id);
    assert.equal(await store.userBySession(one), null);
    await store.createSession(two, ada.id, soon(), "password");
    await store.deleteSession(two);
    assert.equal(await store.session(two), null);
  },

  async "a password reset link works once and ends every other way in"(store, other) {
    const ada = await person(store, "ada", { password: "scrypt$old" });
    const [first, link, expired] = [id("reset"), id("reset"), id("reset")];
    await store.createPasswordReset(first, ada.id, soon());
    await store.createPasswordReset(link, ada.id, soon());
    same([await store.userByPasswordReset(first), (await other.userByPasswordReset(link))?.id], [null, ada.id]);
    const session = id("token"), key = id("key");
    await store.createSession(session, ada.id, soon(), "password");
    await store.createAgentKey({ id: id("agent"), userId: ada.id, keyHash: key, label: "CLI", last4: "1234" });
    const access = await grant(store, ada.id);
    const used = await race(() => store.redeemPasswordReset(link, "scrypt$a"), () => other.redeemPasswordReset(link, "scrypt$b"));
    assert.equal(winners(used, answer => answer === null), 1);
    same([await store.userBySession(session), await store.userByAgentKey(key), await store.assistantGrantExists(access.id), await store.userByPasswordReset(link)],
      [null, null, false, null]);
    const won = used.find(answer => answer !== null && answer !== "rejected");
    assert.ok(typeof won === "object" && won && won.password_hash === (await store.userById(ada.id))?.password_hash && won.password_hash !== "scrypt$old");

    await store.createPasswordReset(expired, ada.id, past());
    same([await store.userByPasswordReset(expired), await store.redeemPasswordReset(expired, "scrypt$late")], [null, null]);
    const [a, b] = [id("reset"), id("reset")];
    assert.ok(!(await race(() => store.createPasswordReset(a, ada.id, soon()), () => other.createPasswordReset(b, ada.id, soon()))).includes("rejected"));
    assert.equal(winners([await store.userByPasswordReset(a), await store.userByPasswordReset(b)], row => row !== null), 1, "two requests at once leave one link");
  },

  async "a mailed reset link retires only the ones before it"(store, other) {
    const links = offered(store.resetMail, "reset emails");
    const ada = await person(store, "ada"), bea = await person(store, "bea");
    const [first, second, third, hers] = [id("reset"), id("reset"), id("reset"), id("reset")];
    await links.stage(hers, bea.id, soon());
    for (const link of [first, second, third]) await links.stage(link, ada.id, soon());
    const live = async () => Promise.all([first, second, third, hers].map(async link => (await other.userByPasswordReset(link)) !== null));
    await links.delivered(second);
    same(await live(), [false, true, true, true]);
    await links.delivered(first);
    same(await live(), [false, true, true, true], "a late reply for a retired link changes nothing");
    await links.discard(third);
    same(await live(), [false, true, false, true]);
  },

  async "an address confirmation link works once, for its own account and address"(store, other) {
    const ada = await person(store, "ada", { confirmed: false }), bea = await person(store, "bea", { confirmed: false });
    const [first, second, failed, stale] = [id("confirm"), id("confirm"), id("confirm"), id("confirm")];
    for (const link of [first, second, failed]) await store.createEmailConfirmation(link, ada.id, ada.email, soon());
    await store.finishEmailConfirmationMail(second, true);
    await store.finishEmailConfirmationMail(failed, false);
    same([await store.redeemEmailConfirmation(first, ada.id), await store.redeemEmailConfirmation(failed, ada.id)], [false, false]);
    assert.equal(await store.redeemEmailConfirmation(second, bea.id), false);
    same((await race(() => store.redeemEmailConfirmation(second, ada.id), () => other.redeemEmailConfirmation(second, ada.id))).sort(), [false, true]);
    assert.ok((await store.userById(ada.id))?.email_confirmed_at);
    await store.createEmailConfirmation(stale, bea.id, ada.email, soon());
    assert.equal(await store.redeemEmailConfirmation(stale, bea.id), false, "the account no longer has that address");
    await store.createEmailConfirmation(first, bea.id, bea.email, past());
    assert.equal(await store.redeemEmailConfirmation(first, bea.id), false);
    assert.equal((await store.userById(bea.id))?.email_confirmed_at, null);
  },

  async "only its owner can rename, list or delete a model"(store, other) {
    const ada = await person(store, "ada"), bea = await person(store, "bea");
    const first = await model(store, ada.id, "First");
    await assert.rejects(store.createModel({ id: first, ownerId: bea.id, name: "Taken" }));
    const second = await model(store, ada.id, "Second");
    await new Promise(resolve => setTimeout(resolve, 5));
    await store.touchModel(first);
    same((await other.modelsOf(ada.id)).map(row => row.id), [first, second], "the last one changed comes first");
    same([await store.countModelsOf(ada.id), await store.countModelsOf(bea.id)], [2, 0]);
    same([await store.renameModel(first, "Mine", bea.id), await store.renameModel(first, "Clinic", ada.id)], [false, true]);
    assert.equal((await other.modelById(first))?.name, "Clinic");
    same([await store.deleteModel(first, bea.id), await store.deleteModel(first, ada.id), await store.deleteModel(first, ada.id)], [false, true, false]);
    assert.equal(await store.modelById(first), null);
  },

  async "only its owner can make a model a template"(store, other) {
    offered(store.markTemplate, "templates");
    const ada = await person(store, "ada"), bea = await person(store, "bea");
    const plan = await model(store, ada.id);
    same([await store.markTemplate?.(plan, bea.id), (await other.modelById(plan))?.is_template], [false, false]);
    same([await store.markTemplate?.(plan, ada.id), (await other.modelById(plan))?.is_template], [true, true]);
  },

  async "what someone last reviewed is their own"(store, other) {
    for (const marker of [store.mainReviewMarker, store.setMainReviewMarker]) offered(marker, "review markers");
    const ada = await person(store, "ada"), bea = await person(store, "bea");
    const plan = await model(store, ada.id);
    await store.setMainReviewMarker?.(ada.id, plan, { versionId: "v1", revision: 1 });
    await store.setMainReviewMarker?.(ada.id, plan, { versionId: "v2", revision: 2 });
    same([await other.mainReviewMarker?.(ada.id, plan), await store.mainReviewMarker?.(bea.id, plan)], [{ versionId: "v2", revision: 2 }, null]);
  },

  async "what someone last reviewed on a branch is kept by branch"(store, other) {
    for (const marker of [store.branchReviewMarker, store.setBranchReviewMarker]) offered(marker, "review markers for branches");
    const ada = await person(store, "ada");
    const plan = await model(store, ada.id);
    await store.setBranchReviewMarker?.(ada.id, plan, "option-a", { versionId: "v3", revision: 3 });
    same([await other.branchReviewMarker?.(ada.id, plan, "option-a"), await store.branchReviewMarker?.(ada.id, plan, "option-b")], [{ versionId: "v3", revision: 3 }, null]);
    await assert.rejects(async () => store.setBranchReviewMarker?.(ada.id, plan, "no spaces", { versionId: "v3", revision: 3 }));
  },

  async "a name cut through an emoji is saved"(store, other) {
    const ada = await person(store, "ada");
    const cut = `${"a".repeat(119)}\u{1f3e0}`.slice(0, 120), kept = `${"a".repeat(119)}\ufffd`;
    const plan = await model(store, ada.id, cut);
    assert.equal((await other.modelById(plan))?.name, kept);
    assert.equal(await store.renameModel(plan, `\\ud83d ${cut.slice(8)}`, ada.id), true);
    assert.equal((await other.modelById(plan))?.name, `\\ud83d ${kept.slice(8)}`, "only the broken half changes");
    await store.renameUser(ada.id, "\u{1f3e0} Ada");
    assert.equal((await other.userById(ada.id))?.display_name, "\u{1f3e0} Ada");
  },

  async "a new model is reserved once per form and never past the limit"(store, other) {
    const ada = await person(store, "ada");
    const form = (key: string, name = "School"): ModelCreation => ({ owner_id: ada.id, creation_key: key, model_id: id("model"), name, starter: "blank",
      starter_hash: "a".repeat(64), state: "reserved" });
    const [a, b] = [form(id("form")), form(id("form"))];
    const answers = await race(() => store.reserveCreation(a, 1), () => other.reserveCreation(b, 1));
    assert.equal(winners(answers, answer => typeof answer === "object"), 1);
    assert.equal(winners(answers, answer => answer === "quota"), 1, "two forms at once can't both take the last slot");
    const won = typeof answers[0] === "object" ? a : b;
    const again = await store.reserveCreation({ ...won, model_id: id("model") }, 1);
    assert.ok(typeof again === "object" && again.model_id === won.model_id, "sending a form again gives the same model");
    assert.equal(await store.reserveCreation({ ...won, name: "Renamed" }, 1), "conflict");
    assert.equal(await store.reserveCreation({ ...form(id("form")), model_id: won.model_id }, 5), "id_used");
    same([(await other.creationByKey(ada.id, won.creation_key))?.model_id, await store.creationByKey(ada.id, "unknown")], [won.model_id, null]);
    same((await store.pendingCreations(ada.id)).map(row => row.model_id), [won.model_id]);
    const finished = await race(() => store.finishCreation(ada.id, won.creation_key, "ready"), () => other.finishCreation(ada.id, won.creation_key, "ready"));
    same(finished.map(row => row === "rejected" ? row : row.state), ["ready", "ready"]);
    assert.equal(await store.countModelsOf(ada.id), 1);
    assert.equal((await store.finishCreation(ada.id, won.creation_key, "abandoned")).state, "ready", "a finished model can't be abandoned");
    same(await store.pendingCreations(ada.id), []);
    await assert.rejects(store.finishCreation(ada.id, "unknown", "ready"));
    const dropped = form(id("form"));
    await store.reserveCreation(dropped, 2);
    assert.equal((await store.finishCreation(ada.id, dropped.creation_key, "abandoned")).state, "abandoned");
    assert.equal(await store.modelById(dropped.model_id), null);
  },

  async "sharing is the owner's, and taking it back works at once"(store, other) {
    const [ada, bea, cal] = [await person(store, "ada"), await person(store, "bea"), await person(store, "cal")];
    const plan = await model(store, ada.id);
    assert.equal(await store.accessTo(bea.id, plan), null);
    assert.equal(await store.accessTo(bea.id, "unknown"), null);
    assert.equal(await store.share({ modelId: plan, userId: cal.id, role: "edit", invitedBy: bea.id }), false);
    assert.equal(await store.share({ modelId: plan, userId: ada.id, role: "edit", invitedBy: ada.id }), false);
    const first = await shared(store, plan, ada.id, bea.id, "view");
    same([(await other.accessTo(ada.id, plan))?.access, (await other.accessTo(bea.id, plan))?.access], ["owner", "view"]);
    same((await other.sharedWith(bea.id)).map(row => [row.id, row.role, row.owner_name, row.team_names]), [[plan, "view", "ada", []]]);
    same(await store.modelEditors(plan), []);
    same([await store.changeShareRole(plan, bea.id, bea.id, first, "edit"), await store.changeShareRole(plan, bea.id, ada.id, id("grant"), "edit"),
      await store.changeShareRole(plan, bea.id, ada.id, first, "edit")], [false, false, true]);
    same(await other.modelEditors(plan), [{ id: bea.id, display_name: "bea" }]);
    same((await store.sharesOf(plan)).map(row => [row.grant_id, row.user_id, row.email, row.display_name, row.role]), [[first, bea.id, bea.email, "bea", "edit"]]);
    same([await store.unshare(plan, bea.id, bea.id), await store.unshare(plan, bea.id, ada.id)], [false, true]);
    same([await other.accessTo(bea.id, plan), await other.sharedWith(bea.id), await other.sharesOf(plan)], [null, [], []]);
    assert.notEqual(await shared(store, plan, ada.id, bea.id, "edit"), first, "sharing again is a new grant");
    same((await store.shareHistoryOf(plan, ada.id, 10)).map(row => [row.event_kind, row.previous_role, row.role]),
      [["granted", null, "edit"], ["removed", "edit", null], ["role_changed", "view", "edit"], ["granted", null, "view"]]);
    same([await store.shareHistoryOf(plan, bea.id, 10), (await store.shareHistoryOf(plan, ada.id, 1)).length, await store.shareHistoryOf(plan, ada.id, 0)], [[], 1, []]);
    same(await race(() => store.share({ modelId: plan, userId: cal.id, role: "view", invitedBy: ada.id }), () => other.share({ modelId: plan, userId: cal.id, role: "view", invitedBy: ada.id })), [true, true]);
    assert.equal((await store.sharesOf(plan)).filter(row => row.user_id === cal.id).length, 1);
  },

  async "a handover needs the recipient's own share, a free slot and one answer"(store, other) {
    const [ada, bea, cal] = [await person(store, "ada"), await person(store, "bea"), await person(store, "cal")];
    const { transfers } = store;
    const plan = await model(store, ada.id);
    assert.equal(await transfers.offer(id("offer"), plan, ada.id, bea.id, "view"), "ineligible");
    await shared(store, plan, ada.id, bea.id, "view");
    assert.equal(await transfers.offer(id("offer"), plan, bea.id, ada.id, "view"), "unavailable");
    const offer = id("offer");
    const made = await transfers.offer(offer, plan, ada.id, bea.id, "view");
    assert.ok(typeof made === "object" && made.state === "open");
    assert.equal(await transfers.offer(id("offer"), plan, ada.id, bea.id, "view"), "exists");
    same([(await transfers.outgoing(plan))?.id, (await transfers.inbox(bea.id)).map(row => row.id), (await transfers.forRecipient(offer, bea.id))?.id, await transfers.forRecipient(offer, cal.id)],
      [offer, [offer], offer, null]);
    same([await transfers.respond(offer, cal.id, "accept", 5), await transfers.respond(offer, bea.id, "accept", 0)], ["unavailable", "quota"]);
    const replies = await race(() => transfers.respond(offer, bea.id, "accept", 5), () => other.transfers.respond(offer, ada.id, "cancel", 5));
    const answer = (await transfers.forRecipient(offer, bea.id))?.state;
    assert.ok(answer === "accepted" || answer === "cancelled");
    same(replies.map(reply => typeof reply === "object" ? reply.state : reply), answer === "accepted" ? ["accepted", "unavailable"] : ["cancelled", "cancelled"], "each is told how it ended");
    same([(await store.accessTo(bea.id, plan))?.access, (await store.accessTo(ada.id, plan))?.access], answer === "accepted" ? ["owner", "view"] : ["view", "owner"]);
    const next = await model(store, ada.id);
    await shared(store, next, ada.id, bea.id, "edit");
    const second = id("offer");
    await transfers.offer(second, next, ada.id, bea.id, "none");
    await store.unshare(next, bea.id, ada.id);
    await shared(store, next, ada.id, bea.id, "edit");
    await transfers.respond(second, bea.id, "accept", 5);
    assert.equal((await store.modelById(next))?.owner_id, ada.id, "ending the share ends the offer that came with it");
  },

  async "an invitation is for one confirmed address, while its sender still has access"(store, other) {
    const [ada, bea, cal] = [await person(store, "ada"), await person(store, "bea", { confirmed: false }), await person(store, "cal")];
    const { invitations } = store;
    const plan = await model(store, ada.id);
    const invite = (inviterId: string, email: string, expiresAt = soon()) => {
      const row = { id: id("invitation"), modelId: plan, inviterId, email, role: "view" as const, tokenHash: id("invite"), expiresAt };
      return invitations.create(row).then(made => ({ ...row, made }));
    };
    assert.equal((await invite(cal.id, bea.email)).made, false);
    const sent = await invite(ada.id, bea.email);
    assert.equal(sent.made, true);
    same([(await invitations.byToken(sent.tokenHash))?.model_name, await invitations.byToken("unknown"), (await invitations.inbox(bea.email)).map(row => row.id), (await invitations.outgoing(plan, ada.id)).map(row => row.id)],
      ["Clinic", null, [sent.id], [sent.id]]);
    assert.equal(await invitations.respond(sent.id, bea.id, "accept"), "unavailable", "the address isn't confirmed");
    await store.confirmEmail(bea.id, bea.email);
    assert.equal(await invitations.respond(sent.id, cal.id, "accept"), "unavailable");
    same((await race(() => invitations.respond(sent.id, bea.id, "accept"), () => other.invitations.respond(sent.id, bea.id, "accept"))).sort(), ["accepted", "unavailable"]);
    assert.equal((await store.accessTo(bea.id, plan))?.access, "view");
    same((await invitations.accepted(plan)).map(row => [row.id, row.answered_by]), [[sent.id, bea.id]]);
    const withdrawn = await invite(ada.id, cal.email);
    same([await invitations.cancel(withdrawn.id, plan, bea.id), await invitations.cancel(withdrawn.id, plan, ada.id), await invitations.respond(withdrawn.id, cal.id, "accept")], [false, true, "unavailable"]);
    same((await invitations.answered(plan, ada.id, 10)).map(row => row.state).sort(), ["accepted", "cancelled"]);
    const late = await invite(ada.id, cal.email, past());
    same([await invitations.byToken(late.tokenHash), await invitations.respond(late.id, cal.id, "accept")], [null, "unavailable"]);
  },

  async "a stored file is recorded once and a sheet link opens only until it is revoked"(store, other) {
    const [ada, bea] = [await person(store, "ada"), await person(store, "bea")];
    const plan = await model(store, ada.id);
    const file: NewModelFile = { modelId: plan, createdBy: ada.id, kind: "issued_sheet", name: "A-101.pdf", contentType: "application/pdf", sizeBytes: 1200,
      sha256: "b".repeat(64), revision: 4, createdAt: new Date().toISOString(), storageKey: id("sheets") };
    same((await race(() => store.files.record(file), () => other.files.record(file))).sort(), ["exists", "saved"]);
    assert.equal(await store.files.record({ ...file, modelId: "unknown", storageKey: id("sheets") }), "no_model");
    const [row] = await store.files.of(plan);
    assert.ok(row);
    same([row.name, row.size_bytes, row.revision, row.created_by_name], ["A-101.pdf", 1200, 4, "ada"]);
    same([(await other.files.byId(row.id))?.storage_key, await store.files.byId("unknown")], [file.storageKey, null]);

    const link = { id: id("link"), modelId: plan, fileId: row.id, storageKey: file.storageKey, fileName: file.name, sheetNumber: "A-101", sha256: file.sha256, sizeBytes: file.sizeBytes,
      modelRevision: 4, linkedSourceRevisions: [], recipientEmail: "Client@Example.test", tokenHash: id("link"), grantedBy: ada.id, createdAt: new Date().toISOString(), expiresAt: soon().toISOString() };
    const { issuedSheetShares: links } = store;
    same([await links.create({ ...link, grantedBy: bea.id }), await links.create({ ...link, fileId: "unknown" }), await links.create(link)], ["forbidden", "no_file", "saved"]);
    const found = await other.issuedSheetShares.byTokenHash(link.tokenHash);
    same([found?.id, found?.recipient_email, found?.linked_source_revisions, found?.revoked_at], [link.id, "client@example.test", [], null]);
    same([(await links.ofModel(plan)).length, (await links.ofModel(plan, "unknown")).length, await links.byTokenHash("unknown")], [1, 0, null]);
    same([await links.revoke(link.id, plan, bea.id), await links.revoke(link.id, plan, ada.id), await links.revoke(link.id, plan, ada.id), await links.revoke("unknown", plan, ada.id)],
      ["forbidden", "revoked", "already_revoked", "not_found"]);
    assert.ok((await other.issuedSheetShares.byId(link.id))?.revoked_at);
  },

  async "an organization's share reaches its members and nobody else"(store, other) {
    const [ada, bea, cal] = [await person(store, "ada"), await person(store, "bea"), await person(store, "cal")];
    const plan = await model(store, ada.id);
    const studio = await team(store, ada, [bea]);
    const { organizations } = store;
    const share = { action: "share", team: studio, model: plan, grant: "view", previous: null } as const;
    same([await organizations.change(cal.id, share), await organizations.change(ada.id, share), await organizations.change(ada.id, share)], [false, true, false], "a second press no longer matches what was shared");
    same([(await other.accessTo(bea.id, plan))?.access, await other.accessTo(cal.id, plan)], ["view", null]);
    same((await store.sharedWith(bea.id)).map(row => [row.id, row.team_names]), [[plan, ["Studio"]]]);
    same([(await store.teamGrantsOf(plan)).map(row => row.role), await store.sharesOf(plan)], [["view"], []]);
    const roster = await organizations.read(ada.id, plan, true);
    same([roster.groups.map(group => [group.id, group.grant]), roster.members.map(member => member.id).sort()], [[[studio, "view"]], [ada.id, bea.id].sort()]);
    same((await organizations.read(cal.id)).groups, []);

    const catalog = { id: "door", kind: "part_type", name: "Door", revision: 1, base: 0, label: "A", body: "{}" } as const;
    const publish = (db: WebStore) => () => db.organizationLibrary(ada.id, studio, { action: "publish", rows: [catalog] });
    same((await race(publish(store), publish(other))).map(row => row === "rejected" ? row : row.status).sort(), ["conflict", "saved"]);
    same([await store.organizationLibrary(bea.id, studio, { action: "read", id: "door", revision: 1 }), await store.organizationLibrary(cal.id, studio, { action: "read", id: "door", revision: 1 })],
      [{ status: "read", body: "{}" }, { status: "unavailable" }]);

    assert.equal(await store.organizations.setOwnerSettings(ada.id, studio, ada.id, true, randomUUID()), false);
    const since = roster.members.find(member => member.id === bea.id)?.since;
    assert.ok(since);
    assert.equal(await organizations.change(ada.id, { action: "remove", team: studio, person: bea.id, since }), true);
    same([await other.accessTo(bea.id, plan), await other.sharedWith(bea.id)], [null, []]);
  },

  async "a company model stays with its company"(store) {
    const [ada, bea, cal, dee] = [await person(store, "ada"), await person(store, "bea"), await person(store, "cal"), await person(store, "dee")];
    const studio = await team(store, ada, [bea]);
    const partner = await team(store, cal, []);
    const { companyModels: company } = store;
    same([await company.custodian(bea.id, studio), await company.custodian(cal.id, studio)], [ada.id, null]);
    const audience = { organization_id: studio, organization_role: "edit", company_owned: true } as const;
    const form = { creation_key: id("form"), model_id: id("model"), name: "Library", starter: "blank", starter_hash: "a".repeat(64), state: "reserved", audience } as const;
    assert.equal(await store.reserveCreation({ ...form, owner_id: cal.id }, 5), "conflict");
    assert.equal(typeof await store.reserveCreation({ ...form, owner_id: bea.id }, 5), "object");
    await store.finishCreation(bea.id, form.creation_key, "ready");
    const plan = form.model_id;
    same([(await store.modelById(plan))?.owner_id, (await company.read(bea.id, plan))?.team, [...(await company.list(ada.id)).keys()], await company.read(cal.id, plan)], [ada.id, studio, [plan], null]);

    const own = await model(store, bea.id, "Own");
    assert.equal(await company.adoptionBlocked(bea.id, own, studio, 5), true, "the company needs edit access first");
    assert.equal(await store.organizations.change(bea.id, { action: "share", team: studio, model: own, grant: "edit", previous: null }), true);
    same([await company.adoptionBlocked(cal.id, own, studio, 5), await company.adopt(cal.id, own, studio, 5)], [true, false]);
    same([await company.adoptionBlocked(bea.id, own, studio, 5), await company.adopt(bea.id, own, studio, 5), (await store.modelById(own))?.owner_id], [false, true, ada.id]);

    const grantId = await shared(store, plan, ada.id, cal.id, "view");
    same([await company.offer(dee.id, plan, partner, grantId, true), await company.offer(cal.id, plan, partner, grantId, true)], [false, true]);
    same([(await company.offers(cal.id, plan)).map(row => row.team), await company.offers(dee.id, plan)], [[partner], []]);
    same([await company.share(cal.id, plan, partner, null, "view"), await company.share(ada.id, plan, partner, null, "view")], [false, true]);
    same((await company.partners(ada.id, plan)).filter(row => row.team === partner).map(row => row.grant), ["view"]);

    const pin: ForkPin = { id: id("permission"), modelId: plan, ownerId: ada.id, recipientId: cal.id, grantId, revision: 1 };
    const ask: ForkRequest = { ...pin, id: id("request"), state: "pending" };
    same([await company.fork(dee.id, pin, true), await company.answerFork(dee.id, ask, id("permission")), await company.requests(dee.id)], [false, false, []]);
    same([await company.personal(dee.id, plan, cal.id, grantId, "view", "edit"), await company.personal(ada.id, plan, cal.id, grantId, "edit", "view"), await company.personal(ada.id, plan, cal.id, grantId, "view", "edit")],
      [false, false, true]);
    assert.equal(await company.cancelInvite(dee.id, plan, id("invitation")), false);
    const why = "This project was commissioned by our firm.";
    same([await company.recoveries(dee.id), await company.recover(dee.id, plan, studio, ada.id, randomUUID(), "request", why, 5),
      await company.recoverByOwner(dee.id, plan, studio, ada.id, randomUUID(), why, 5, null, randomUUID())], [[], false, false]);
  },

  async "a copy needs a permission that is still in force"(store) {
    const forks = offered(store.forks, "copies");
    const [ada, bea] = [await person(store, "ada"), await person(store, "bea")];
    const plan = await model(store, ada.id);
    const grantId = await shared(store, plan, ada.id, bea.id, "view");
    const pin: ForkPin = { id: id("permission"), modelId: plan, ownerId: ada.id, recipientId: bea.id, grantId, revision: 3 };
    const copy = (key: string): ModelCreation => ({ owner_id: bea.id, creation_key: key, model_id: id("model"), name: "Copy", starter: "blank", starter_hash: "a".repeat(64), state: "reserved" });
    assert.equal(await store.reserveCreation(copy(id("form")), 5, pin), "conflict");
    const permission = { ...pin, id: id("permission") };
    assert.equal(await forks.set(permission, true, (await forks.previous(ada.id, plan)).get(grantId) ?? null), true);
    same((await forks.list(bea.id))?.map(row => [row.id, row.revision]), [[permission.id, 3]]);
    const form = copy(id("form"));
    assert.equal(typeof await store.reserveCreation(form, 5, permission), "object");
    await store.finishCreation(bea.id, form.creation_key, "ready");
    same([(await forks.origins(bea.id)).get(form.model_id), (await forks.origins(ada.id)).size], [{ modelId: plan, revision: 3, name: "Clinic" }, 0]);
    assert.equal(await forks.set(permission, false), true);
    assert.equal(await store.reserveCreation(copy(id("form")), 5, permission), "conflict");
    assert.equal((await forks.previous(ada.id, plan)).get(grantId), permission.id);
  },

  async "a request for a copy is the recipient's, and its owner answers it once"(store, other) {
    const requests = offered(store.forks?.requests, "requests for copies"), second = offered(other.forks?.requests, "requests for copies");
    const [ada, bea] = [await person(store, "ada"), await person(store, "bea")];
    const plan = await model(store, ada.id);
    const grantId = await shared(store, plan, ada.id, bea.id, "view");
    const ask: ForkRequest = { id: id("request"), modelId: plan, ownerId: ada.id, recipientId: bea.id, grantId, revision: 3, state: "pending" };
    const permissionId = id("permission");
    same([await requests.save(ask, "request", null, undefined, ada.id), await requests.save(ask, "request", null, undefined, bea.id)], [false, true]);
    same((await requests.list(ada.id))?.map(row => [row.id, row.state]), [[ask.id, "pending"]]);
    assert.equal(await requests.save(ask, "approve", null, permissionId, bea.id), false);
    const answers = await race(() => requests.save(ask, "approve", null, permissionId, ada.id), () => second.save(ask, "decline", null, undefined, ada.id));
    same([...answers].sort(), [false, true]);
    same((await store.forks?.list(bea.id))?.map(row => row.id), answers[0] === true ? [permissionId] : []);
  },

  async "reconciliation notes and private estimates are one person's, and the first save wins"(store, other) {
    const [ada, bea] = [await person(store, "ada"), await person(store, "bea")];
    const [from, to] = [await model(store, ada.id), await model(store, ada.id)];
    const { reconciliationReviews: reviews, privateEstimates: estimates } = store;
    same([await reviews.save(bea.id, to, from, 2, 2), await reviews.save(ada.id, to, from, 2, 2), await reviews.save(ada.id, to, from, 1, 3)], [false, true, false]);
    same([await other.reconciliationReviews.list(ada.id, to), await reviews.list(bea.id, to)], [new Map([[from, { revision: 2, destinationRevision: 2 }]]), new Map()]);
    same([await reviews.unlink(bea.id, to, from), await reviews.unlink(ada.id, to, from), await reviews.unlinked(ada.id, to)], [false, true, new Set([from])]);

    const save = (db: WebStore, amount: number) => () => db.privateEstimates.replace(ada.id, to, "main", "0", { rates: [amount] });
    const answers = await race(save(store, 1), save(other, 2));
    assert.equal(winners(answers, answer => answer === null), 1, "the one that lost is told so");
    const saved = await estimates.read(ada.id, to, "main");
    same([saved.book, await estimates.read(bea.id, to, "main")], [{ rates: [answers[0] === null ? 2 : 1] }, { revision: "0", book: null }]);
    assert.equal(await estimates.replace(ada.id, to, "main", randomUUID(), null), null);
    assert.ok(await estimates.replace(ada.id, to, "main", saved.revision, null));
  },

  async "an agent key opens its own account until it is deleted"(store, other) {
    const [ada, bea] = [await person(store, "ada"), await person(store, "bea")];
    const [one, two] = [{ id: id("agent"), hash: id("key") }, { id: id("agent"), hash: id("key") }];
    for (const key of [one, two]) await store.createAgentKey({ id: key.id, userId: ada.id, keyHash: key.hash, label: "CLI", last4: "1234" });
    await assert.rejects(store.createAgentKey({ id: id("agent"), userId: bea.id, keyHash: one.hash, label: "Copy", last4: "1234" }));
    same([(await other.userByAgentKey(one.hash))?.id, (await other.agentKeyByHash(two.hash))?.key.id, await store.agentKeyByHash("unknown")], [ada.id, two.id, null]);
    same(new Map((await store.agentKeysOf(ada.id)).map(key => [key.id, Boolean(key.last_used_at)])), new Map([[one.id, true], [two.id, true]]), "using a key is recorded");
    await store.deleteAgentKey(one.id, bea.id);
    assert.ok(await store.userByAgentKey(one.hash));
    await store.deleteAgentKey(one.id, ada.id);
    assert.equal(await other.userByAgentKey(one.hash), null);
    await store.deleteAgentKeysOf(ada.id);
    same(await store.agentKeysOf(ada.id), []);
  },

  async "sign-in codes and states work once"(store, other) {
    const ada = await person(store, "ada");
    const [provider, redirect] = [id("provider"), "https://app.example.test/callback"];
    await store.saveOAuthClient(provider, redirect, "one");
    await store.saveOAuthClient(provider, redirect, "two");
    same([(await other.oauthClient(provider, redirect))?.client_id, await store.oauthClient(provider, "https://other.example.test")], ["two", null]);
    await store.forgetOAuthClient(provider, redirect);
    assert.equal(await store.oauthClient(provider, redirect), null);

    const state = id("state");
    await store.saveOAuthState({ state, provider, codeVerifier: "verifier", returnTo: "/models" });
    const taken = await race(() => store.takeOAuthState(state), () => other.takeOAuthState(state));
    // A refusal is null. An error would stay in the list and fail.
    same(taken.filter(row => row !== null).map(row => row === "rejected" ? row : [row.provider, row.code_verifier, row.return_to]), [[provider, "verifier", "/models"]]);

    const code = { client_id: id("client"), user_id: ada.id, redirect_uri: redirect, code_challenge: "challenge", resource: "https://app.example.test/mcp", scope: "models" };
    const [live, late] = [id("code"), id("code")];
    await store.saveAssistantCode(live, code, soon());
    same((await race(() => store.takeAssistantCode(live), () => other.takeAssistantCode(live))).filter(row => row !== null), [code]);
    await store.saveAssistantCode(late, code, past());
    assert.equal(await store.takeAssistantCode(late), null);

    const before = await store.countAssistantClients();
    const client = { clientId: code.client_id, clientName: "Assistant", redirectUris: [redirect], kind: "registered" } as const;
    await store.saveAssistantClient(client);
    await store.saveAssistantClient({ ...client, tokenAuthMethod: "client_secret_post", secretHash: "digest" });
    const row = await other.assistantClient(client.clientId);
    same([row?.redirect_uris, row?.token_auth_method, row?.secret_hash, await store.countAssistantClients() - before], [[redirect], "client_secret_post", "digest", 1]);
    assert.equal(await store.assistantClient("unknown"), null);
  },

  async "a refresh token rotates once, and using an old one ends the sign-in"(store, other) {
    const [ada, bea] = [await person(store, "ada"), await person(store, "bea")];
    const first = await grant(store, ada.id);
    const next = () => ({ accessHash: id("access"), accessExpiresAt: new Date(Date.now() + 5 * MINUTE), refreshHash: id("refresh"), refreshExpiresAt: new Date(Date.now() + 5 * MINUTE) });
    assert.equal((await other.assistantGrantByAccess(first.access))?.user.id, ada.id);
    assert.equal(await store.rotateAssistantRefresh(first.refresh, "another-client", next()), null);
    const renewed = next();
    const rotated = await store.rotateAssistantRefresh(first.refresh, "client", renewed);
    assert.ok(rotated && "grant" in rotated);
    same([rotated.grant.id, Date.parse(rotated.grant.access_expires_at)], [first.id, renewed.accessExpiresAt.getTime()], "the answer is the renewed sign-in");
    same([await store.assistantGrantByAccess(first.access), (await store.assistantGrantByAccess(renewed.accessHash))?.grant.id], [null, first.id]);
    same(await other.rotateAssistantRefresh(first.refresh, "client", next()), { reused: true });
    same([await store.assistantGrantExists(first.id), await store.assistantGrantByAccess(renewed.accessHash)], [false, null]);

    const contested = await grant(store, ada.id);
    const tokens = [next(), next()] as const;
    const both = await race(() => store.rotateAssistantRefresh(contested.refresh, "client", tokens[0]), () => other.rotateAssistantRefresh(contested.refresh, "client", tokens[1]));
    const won = both.findIndex(answer => answer !== null && answer !== "rejected" && "grant" in answer);
    const lost = both[1 - won];
    assert.ok(won >= 0 && (lost === null || (typeof lost === "object" && "reused" in lost)), "one gets tokens, and the other is told no");
    // Told "unknown", the other changed nothing. Told "reused", it ended the sign-in, as any second use of a token does.
    assert.equal((await store.assistantGrantByAccess(tokens[won === 0 ? 0 : 1].accessHash))?.grant.id, lost === null ? contested.id : undefined);
    const expired = await grant(store, ada.id, { until: past() });
    same([await store.assistantGrantByAccess(expired.access), await store.rotateAssistantRefresh(expired.refresh, "client", next())], [null, null]);

    const mine = await grant(store, ada.id);
    await store.deleteAssistantGrant(mine.id, bea.id);
    assert.ok((await store.assistantGrantsOf(ada.id)).some(row => row.id === mine.id));
    await store.deleteAssistantGrant(mine.id, ada.id);
    const byToken = await grant(store, ada.id);
    same([await store.revokeAssistantToken(byToken.refresh), await store.revokeAssistantToken(byToken.refresh)], [byToken.id, null]);
    await store.deleteAssistantGrantsOf(ada.id);
    same(await store.assistantGrantsOf(ada.id), []);
  },

  async "an approval is answered once"(store, other) {
    const [ada, bea] = [await person(store, "ada"), await person(store, "bea")];
    const row = { id: id("approval"), user_id: ada.id, client_name: "Assistant", model_id: "model", model_name: "Clinic", summary: "Add a door", details: ["One", "Two"],
      kind: "edit", key: null, state: "waiting", outcome: null, landing: { commands: [1] }, created_at: Date.now() } as const;
    await store.saveAssistantApproval(row);
    same(await other.assistantApproval(row.id), row);
    assert.equal(await store.updateAssistantApproval({ ...row, user_id: bea.id, state: "approved" }, "waiting"), false);
    const answers = await race(() => store.updateAssistantApproval({ ...row, state: "approved", outcome: "a" }, "waiting"), () => other.updateAssistantApproval({ ...row, state: "declined", outcome: "b" }, "waiting"));
    same(answers.sort(), [false, true]);
    const answered = await store.assistantApproval(row.id);
    assert.ok(answered && answered.outcome);
    same([await store.updateAssistantApproval({ ...answered, state: "landed" }, answered.state, "something else"), await store.updateAssistantApproval({ ...answered, state: "landed", landing: null }, answered.state, answered.outcome)], [false, true]);
    await store.saveAssistantApproval({ ...row, state: "failed", outcome: "c", landing: null });
    same((await store.assistantApproval(row.id))?.state, "failed");

    const day = 24 * 60 * MINUTE;
    const [waiting, old] = [{ ...row, id: id("approval"), created_at: row.created_at - 2 * day }, { ...row, id: id("approval"), created_at: row.created_at - 9 * day }];
    for (const item of [waiting, old]) await store.saveAssistantApproval(item);
    await store.expireAssistantApprovals(row.created_at - day, row.created_at - 7 * day, "Too late");
    same([(await store.assistantApproval(waiting.id))?.outcome, (await store.assistantApproval(waiting.id))?.landing, await store.assistantApproval(old.id)], ["Too late", null, null]);
    same([(await store.assistantApprovalsOf(ada.id)).map(item => item.id), (await store.assistantApprovalsOf(ada.id, "expired")).map(item => item.id), await store.assistantApprovalsOf(bea.id)], [[row.id, waiting.id], [waiting.id], []]);
  },

  async "a kept script is its owner's, and only the newest stay"(store, other) {
    const [ada, bea] = [await person(store, "ada"), await person(store, "bea")];
    const keep = (key: string, userId: string, body: unknown, expiresAt = Date.now() + MINUTE) => store.saveKeptScript({ id: key, userId, body, expiresAt, keep: 2 });
    const [one, two, three, late] = [id("script"), id("script"), id("script"), id("script")];
    await keep(one, ada.id, { source: "one" });
    await keep(one, bea.id, { source: "taken" });
    same([await other.keptScript(one, ada.id), await other.keptScript(one, bea.id)], [{ source: "one" }, null]);
    await keep(late, ada.id, "late", Date.now() - 1);
    assert.equal(await store.keptScript(late, ada.id), null);
    for (const key of [two, three]) {
      await new Promise(resolve => setTimeout(resolve, 5));
      await keep(key, ada.id, [key]);
    }
    same([await store.keptScript(one, ada.id), await store.keptScript(two, ada.id), await store.keptScript(three, ada.id)], [null, [two], [three]]);
  },

  async "an assistant's connection ends with its sign-in"(store, other) {
    const ada = await person(store, "ada");
    const access = await grant(store, ada.id);
    const at = Date.now();
    const session = (seen: number) => ({ id: id("session"), user_id: ada.id, grant_id: access.id, family: "", families: ["views"], run_id: id("run"), init: { method: "initialize" }, last_seen_at: seen });
    const [one, two, three] = [session(at), session(at + 1), session(at + 2)];
    for (const row of [one, two, three]) await store.saveAssistantSession(row);
    await store.saveAssistantSession({ ...one, families: ["views", "sheets"] });
    same(await other.assistantSession(one.id), { ...one, families: ["views", "sheets"] });
    await store.touchAssistantSession(one.id, at + 3);
    await store.trimAssistantSessions(ada.id, 2);
    same([(await store.assistantSession(one.id))?.last_seen_at, await store.assistantSession(two.id), (await store.assistantSession(three.id))?.id], [at + 3, null, three.id]);
    await store.deleteAssistantSession(three.id);
    assert.equal(await store.assistantSession(three.id), null);
    const old = session(1000);
    await store.saveAssistantSession(old);
    await store.deleteAssistantSessionsBefore(2000);
    assert.equal(await store.assistantSession(old.id), null);
    await store.deleteAssistantGrant(access.id, ada.id);
    assert.equal(await other.assistantSession(one.id), null);
  },

  async "a linked host's models go when its pass does"(store, other) {
    const [ada, bea] = [await person(store, "ada"), await person(store, "bea")];
    const pass = (cipher: string) => store.saveLinkedGrant({ userId: ada.id, provider: "acme", clientId: "client", accessCipher: cipher, refreshCipher: cipher, accessExpiresAt: soon(), refreshExpiresAt: soon() });
    const host = (remote: string, label: string) => ({ remoteModelId: remote, remoteProjectId: "project", label, canEdit: true, openUrl: null });
    const list = (rows: ReturnType<typeof host>[]) => store.replaceLinkedModels(ada.id, "acme", rows, () => id("alias"));
    await pass("one");
    const first = await list([host("a", "Annex"), host("b", "Barn")]);
    same(first.map(row => [row.remote_model_id, row.label, row.can_edit, row.open_url]), [["a", "Annex", true, null], ["b", "Barn", true, null]]);
    const second = await list([host("b", "Barn 2"), host("c", "Chapel")]);
    assert.equal(second[0]?.alias_id, first[1]?.alias_id, "a model that stays keeps its local id");
    same([second.map(row => row.label), (await other.linkedModelsOf(ada.id, "acme")).length], [["Barn 2", "Chapel"], 2]);
    const alias = second[0]?.alias_id ?? "";
    same([(await store.linkedModelByAlias(ada.id, alias))?.label, await store.linkedModelByAlias(bea.id, alias)], ["Barn 2", null]);
    await store.markLinkedReconnect(ada.id, "acme", "x".repeat(400));
    const broken = await other.linkedGrant(ada.id, "acme");
    same([broken?.state, broken?.access_cipher, broken?.refresh_cipher, broken?.last_error?.length, await store.linkedModelsOf(ada.id, "acme")], ["reconnect", "", "", 300, []]);
    await pass("two");
    same([(await store.linkedGrant(ada.id, "acme"))?.state, (await store.linkedGrant(ada.id, "acme"))?.last_error], ["ok", null]);
    await list([host("a", "Annex")]);
    await store.deleteLinkedGrant(ada.id, "acme");
    same([await store.linkedGrant(ada.id, "acme"), await store.linkedModelsOf(ada.id, "acme")], [null, []]);
    assert.equal(await store.linkedOfferAnswered(ada.id, "acme"), false);
    await store.answerLinkedOffer(ada.id, "acme");
    await store.answerLinkedOffer(ada.id, "acme");
    same([await other.linkedOfferAnswered(ada.id, "acme"), await store.linkedOfferAnswered(bea.id, "acme")], [true, false]);
  },
};

/** Runs every check in order, each to its end, and says which failed or were skipped, and why. `open` is called twice and must reach the same database both times. */
export async function runWebStoreConformance(open: () => WebStore | Promise<WebStore>): Promise<readonly StoreCheckResult[]> {
  const store = await open();
  try {
    const other = await open();
    try {
      const results: StoreCheckResult[] = [];
      for (const [check, run] of Object.entries(WEB_STORE_CHECKS)) {
        try {
          await run(store, other);
          results.push({ check, outcome: "passed", detail: "" });
        } catch (err) {
          results.push({ check, outcome: err instanceof Skipped ? "skipped" : "failed", detail: err instanceof Error ? err.message : String(err) });
        }
      }
      return results;
    } finally { await other.close(); }
  } finally { await store.close(); }
}
