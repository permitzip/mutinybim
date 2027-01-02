/**
 * The records store on a direct connection to any Postgres: your own server,
 * Neon, RDS or Supabase's direct address (MUTINYBIM_WEB_DATABASE_URL).
 *
 * It shares its schema, SQL functions and most of its code with `db-supabase.ts`.
 * `sqlRequests` answers that store's requests with parameterized SQL, and
 * refuses kinds it doesn't make. Steps that belong together share a transaction.
 */
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { createConnection, isIP, type Socket } from "node:net";
import tls, { type SecureContext, type TLSSocket } from "node:tls";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { z } from "zod";
import { withinLimit } from "./answer-limit";
import type { DatabaseConfig } from "./config";
import type { ShareRow, WebStore } from "./db";
import { hostedStore, jsonForPostgres, restOver, RestError, type RestRequest } from "./db-supabase";
import { readRows } from "./model-audience";

/** For one statement or one transaction, with the wait for a connection. Postgres gives up on a statement first. */
const CALL_LIMIT_MS = 10_000;
const SERVER_LIMIT_MS = 8_000;
/** The key exchanges docs/CRYPTOGRAPHY.md approves, the hybrids first. Plain P-256 and X25519 are refused. */
const KEY_EXCHANGE = "SecP384r1MLKEM1024:X25519MLKEM768:P-384";
const CIPHER = "TLS_AES_256_GCM_SHA384"; // the AES-256 that page asks for

/** Runs one statement with its values kept apart from its text. */
type Run = (text: string, values?: readonly string[]) => Promise<readonly unknown[]>;
interface Connection {
  /** Resolves once the server has signed the app in and answered. */
  readonly ready: Promise<unknown>;
  readonly run: Run;
  readonly lost: () => boolean;
  /** Ends it at once, whatever it is doing. */
  readonly drop: () => void;
  readonly close: () => Promise<void>;
}

/** The TLS this app accepts. Node before 22.20 and 24.5 has an OpenSSL without the hybrids, and says so only by throwing. */
function approvedTls(): SecureContext {
  try { return tls.createSecureContext({ minVersion: "TLSv1.3", ciphers: CIPHER, ecdhCurve: KEY_EXCHANGE }); }
  catch (cause) { throw new Error(`[mutinybim-web] Node ${process.versions.node} can't make the TLS connection this app needs to reach Postgres. Use Node 22.20 or later, or 24.5 or later.`, { cause }); }
}

/** Every certificate, from the server's own to the trusted root, needs a key docs/CRYPTOGRAPHY.md approves. TLS settings can't ask for that. */
function refuseWeakKeys(wire: TLSSocket): void {
  // Not imported by name: a Node older than this needs would then refuse the whole app, whatever store it uses.
  const roots = tls.getCACertificates("default").map(pem => new X509Certificate(pem)).filter(({ subject, issuer }) => subject === issuer);
  // Not getPeerX509Certificate, whose chain leaves out a root that the server didn't send.
  for (let link = wire.getPeerCertificate(true); ; link = link.issuerCertificate) {
    if (!Buffer.isBuffer(link?.raw)) throw new Error("its chain of certificates can't be read up to the root");
    const { subject, publicKey } = new X509Certificate(link.raw);
    const { asymmetricKeyType: type = "unknown", asymmetricKeyDetails: { modulusLength = 0, namedCurve = "" } = {} } = publicKey;
    if (!(type.startsWith("rsa") ? modulusLength >= 3072 : namedCurve === "secp384r1")) {
      throw new Error(`the key of the certificate "${subject.replaceAll("\n", ", ")}" is ${modulusLength ? `RSA-${modulusLength}` : namedCurve || type}. Every certificate up to the root needs RSA-3072 or larger, or P-384. See Postgres in the web app's README`);
    }
    // A server may also send a trusted root signed by an older one. Trust ends at the root, so that one's key doesn't matter.
    if (link.issuerCertificate === link || roots.some(root => root.subject === subject && root.publicKey.equals(publicKey))) return;
  }
}

/** Starts TLS as Postgres does: ask, read one byte, then shake hands. */
async function secured(socket: Socket, host: string, secureContext: SecureContext): Promise<Socket> {
  socket.write(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]));
  const closed = once(socket, "close").then(() => { throw new Error("the connection closed"); });
  const reply: unknown = await Promise.race([once(socket, "data"), closed]); // a list of one chunk
  // Anything after that byte wasn't encrypted, so it can't be trusted.
  if (String(reply) !== "S") throw new Error("the server doesn't offer TLS");
  const wire = tls.connect({ socket, secureContext, host, servername: isIP(host) ? undefined : host, rejectUnauthorized: true });
  await once(wire, "secureConnect");
  refuseWeakKeys(wire); // before anything is sent, the password included
  return wire.on("error", () => undefined);
}

/** One connection for one call at a time. Its socket is made here, so ending it always works. A lost one is replaced, never revived. */
function dial(database: DatabaseConfig, limits: Record<string, number>): Connection {
  const { host, port } = database;
  // This app always uses a single writable primary. postgres.js would otherwise try to switch
  // servers on the same single-use socket, or reject a healthy primary for an unrelated client setting.
  if (process.env.PGTARGETSESSIONATTRS) throw new Error("[mutinybim-web] Unset PGTARGETSESSIONATTRS (target_session_attrs). This app requires a direct connection to the primary.");
  const secureContext = database.tls && approvedTls();
  let handed = false;
  const sql = postgres({
    // The client splits an IPv6 address at its colons, and dials again without a pause when a server hangs up. So it gets a finished socket, once.
    // An empty string would make postgres.js use PGPASSWORD, possibly for an entirely different server.
    host: "database", port, database: database.database, username: database.user, password: () => database.password, ssl: false,
    ...{ // documented by the client, but missing from its types
      socket: async () => {
        const wire = await opened;
        if (handed || wire.destroyed) throw new Error("the connection closed");
        handed = true;
        refuseMd5(wire);
        return wire;
      },
    },
    max: 1, connect_timeout: 0, idle_timeout: 0, max_lifetime: null, fetch_types: false, debug: false, onnotice: () => undefined,
    connection: { application_name: "mutinybim-web", TimeZone: "UTC", default_transaction_isolation: "read committed", ...limits },
    // A time goes as the text Postgres reads. The client's own rule would turn "now" into an invalid date.
    types: { date: { to: 1184, from: [1082, 1114, 1184], serialize: String, parse: String } },
  });
  // After the client, which throws on a setting it can't read. It asks for the socket when it is first used.
  const socket = createConnection({ host, port }).on("error", () => undefined);
  const opened = once(socket, "connect").then(() => secureContext ? secured(socket, host, secureContext) : socket);
  opened.catch(() => undefined);
  const run: Run = async (text, values = []) => sql.unsafe(text, [...values], { prepare: true });
  return {
    ready: run("select 1"), run, lost: () => socket.destroyed, drop: () => { socket.destroy(); },
    // A server that never answers the goodbye would keep the socket half open.
    close: async () => { await sql.end({ timeout: 1 }); socket.destroy(); },
  };
}

/** Refuses a server that is set to MD5 sign-in, before the client answers with a hash. It is no defence against a hostile server. */
function refuseMd5(wire: Socket): void {
  let start = Buffer.alloc(0);
  const read = (chunk: Buffer) => {
    start = Buffer.concat([start, chunk]);
    if (start.length < 9) return; // it may arrive in pieces
    wire.off("data", read);
    if (start[0] === 0x52 && start.readInt32BE(5) === 5) wire.destroy(new Error("it asks for an MD5 password. Set password_encryption to scram-sha-256, and set the password again"));
  };
  wire.on("data", read);
}

function reason(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  // Node gives no message when it tried several addresses, only a code.
  const text = error.message || ("code" in error ? String(error.code) : error.name);
  return text.includes("CONNECTION_") ? "the connection closed" : text;
}

/**
 * Does `work` on a connection, and drops the connection unless Postgres refused a statement of `work`. Says what is known
 * of this one request: it wasn't sent before `ready`, and after that a lost answer may hide a saved change.
 */
async function on<T>(connection: Connection, signal: AbortSignal | null, work: (run: Run) => Promise<T>): Promise<T> {
  let asked = false, answered = true;
  const run: Run = async (text, values) => {
    answered = false;
    const rows = await connection.run(text, values);
    answered = true;
    return rows;
  };
  const late = new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new Error("no answer in time")), { once: true }));
  try {
    return await Promise.race([late, connection.ready.then(() => { asked = true; return work(run); })]);
  } catch (error) {
    if (error instanceof postgres.PostgresError) {
      if (!asked || error.severity !== "ERROR") connection.drop(); // one that never became ready would fail every later call
      // Its `detail` can quote a row, so that stays out of logs.
      throw new RestError(`[mutinybim-web postgres-db] ${error.message}`, error.code);
    }
    // The store's own refusal, with no statement waiting.
    if (asked && answered && !signal?.aborted) throw error;
    connection.drop();
    // What Postgres 17 and 18 answer with their default settings. OpenSSL's own words don't say what to change.
    if (reason(error).includes("alert handshake failure")) {
      throw new Error("[mutinybim-web] the Postgres server offers no TLS key exchange or cipher this app accepts. Set ssl_ecdh_curve (Postgres 17) or ssl_groups (18) to secp384r1. See Postgres in the web app's README.");
    }
    throw new Error(asked ? `[mutinybim-web] the Postgres connection failed during a request: ${reason(error)}. A change it was making may have been saved.`
      : `[mutinybim-web] the Postgres server in MUTINYBIM_WEB_DATABASE_URL can't be reached: ${reason(error)}. This request wasn't sent.`, { cause: error });
  }
}
/** All of it or none of it. A failure drops the connection, so Postgres undoes what was done. */
async function together<T>(connection: Connection, signal: AbortSignal | null, work: (run: Run) => Promise<T>): Promise<T> {
  try {
    return await on(connection, signal, async run => {
      await run("begin");
      const result = await work(run);
      await run("commit");
      return result;
    });
  } catch (error) { connection.drop(); throw error; }
}

const IDLE_MS = 60_000;
/** Up to `size` connections, each used by one call at a time. Waiting for one counts toward the call's limit. */
function pool(size: number, open: () => Connection) {
  const idle: { readonly connection: Connection; readonly timer: NodeJS.Timeout }[] = [], waiting: (() => void)[] = [];
  let busy = 0, closing: Promise<void> | undefined, leaving = Promise.resolve();
  const take = (signal: AbortSignal | null) => new Promise<void>((resolve, reject) => {
    if (busy < size) { busy++; resolve(); return; }
    const turn = () => { signal?.removeEventListener("abort", leave); resolve(); };
    const leave = () => {
      waiting.splice(waiting.indexOf(turn), 1);
      reject(new Error("[mutinybim-web] every Postgres connection is busy. This request wasn't sent."));
    };
    waiting.push(turn);
    signal?.addEventListener("abort", leave, { once: true });
  });
  const give = () => { const next = waiting.shift(); if (next) next(); else busy--; };
  const keep = (connection: Connection) => {
    const kept = { connection, timer: setTimeout(() => { idle.splice(idle.indexOf(kept), 1); const before = leaving; leaving = connection.close().then(() => before); }, IDLE_MS).unref() };
    idle.push(kept);
  };
  const spare = (): Connection | undefined => {
    for (let next = idle.pop(); next; next = idle.pop()) {
      clearTimeout(next.timer);
      if (!next.connection.lost()) return next.connection;
    }
    return undefined;
  };
  return {
    call: <T>(use: typeof on, work: (run: Run) => Promise<T>) => withinLimit(CALL_LIMIT_MS, async signal => {
      if (closing) throw new Error("[mutinybim-web] the records store is closed. This request wasn't sent.");
      await take(signal);
      try {
        const connection = spare() ?? open();
        try { return await use(connection, signal, work); }
        finally { if (!connection.lost()) keep(connection); }
      } finally { give(); }
    }),
    /** Waits for the statements that are running, and for idle connections that are closing. Finish the store's own operations first, as the app does. */
    close: () => closing ??= (async () => {
      await Promise.all(Array.from({ length: size }, () => take(null)));
      await Promise.all(idle.splice(0).map(({ connection, timer }) => { clearTimeout(timer); return connection.close(); }));
      await leaving;
    })(),
  };
}

const answer = z.tuple([z.looseObject({ data: z.string().nullable() })]);
/** Rows leave Postgres as one JSON list, in the same shapes PostgREST gives the shared store. */
async function readJson(run: Run, text: string, values: readonly string[]): Promise<unknown> {
  const [{ data }] = answer.parse(await run(text, values));
  return data === null ? null : JSON.parse(data) as unknown;
}
const listOf = (select: string) => `select coalesce(json_agg(r), '[]')::text as data from (${select}) r`;

const unsupported = (what: string) => new Error(`[mutinybim-web postgres-db] ${what} isn't supported`);
const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
function name(value: string): string {
  if (!NAME.test(value)) throw new Error(`[mutinybim-web postgres-db] "${value}" is not a name this store uses`);
  return `"${value}"`;
}
const COMPARE: ReadonlyMap<string, string> = new Map([["eq", "="], ["neq", "<>"], ["gt", ">"], ["lt", "<"]]);

function condition(column: string, filter: string, values: string[]): string {
  if (filter === "not.is.null") return `t.${name(column)} is not null`;
  const [, operator = "", value = ""] = /^([a-z]+)\.(.*)$/s.exec(filter) ?? [];
  const compare = COMPARE.get(operator);
  if (!compare) throw unsupported(`the filter on ${column}`);
  values.push(value);
  return `t.${name(column)} ${compare} $${values.length}`;
}

function columns(select: string): string {
  if (select === "*") return "t.*";
  return select.split(",").map(item => {
    const [column = "", source, ...more] = item.split(":");
    if (more.length) throw unsupported("that select");
    return source === undefined ? `t.${name(column)}` : `t.${name(source)} as ${name(column)}`;
  }).join(", ");
}

function ordering(order: string): string {
  return order.split(",").map(item => {
    const [column = "", direction = "asc", ...more] = item.split(".");
    if (more.length || (direction !== "asc" && direction !== "desc")) throw unsupported("that order");
    return `t.${name(column)} ${direction}`;
  }).join(", ");
}

/** What each request may ask for besides filters. Anything else is refused, never left out. */
const LANGUAGE: ReadonlyMap<string, { readonly settings: readonly string[]; readonly prefer: readonly string[] }> = new Map([
  ["GET", { settings: ["select", "order", "limit"], prefer: [""] }],
  ["HEAD", { settings: ["select"], prefer: ["count=exact"] }],
  ["POST", { settings: ["select", "on_conflict"], prefer: ["", "return=representation", "resolution=merge-duplicates", "resolution=ignore-duplicates"] }],
  ["PATCH", { settings: ["select"], prefer: ["", "return=representation"] }],
  ["DELETE", { settings: ["select"], prefer: ["", "return=representation"] }],
]);
const SETTINGS = new Set(["select", "order", "limit", "on_conflict"]);

const record = z.record(z.string(), z.unknown());
const signature = z.array(z.object({ many: z.boolean(), nothing: z.boolean(), args: z.array(z.object({ name: z.string(), type: z.string() })) }));
type Signature = z.infer<typeof signature>[number];
/** What each SQL function takes and gives back, read from the database once. */
type Signatures = Map<string, Signature>;

async function signatureOf(run: Run, known: Signatures, fn: string): Promise<Signature> {
  const before = known.get(fn);
  if (before) return before;
  const found = signature.parse(await readJson(run, listOf(`select p.proretset as many, p.prorettype = 'void'::regtype as nothing,
    coalesce((select json_agg(json_build_object('name', n.name, 'type', format_type(a.type, null)))
      from unnest(p.proargtypes::oid[]) with ordinality a(type, at) join unnest(p.proargnames) with ordinality n(name, at) using (at)), '[]') as args
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1`), [fn]));
  const [only, another] = found;
  if (!only || another) throw new RestError(`[mutinybim-web postgres-db] the database has ${only ? "more than one" : "no"} function ${fn}. Run npm run web:migrate.`, "42883");
  known.set(fn, only);
  return only;
}

async function call(run: Run, known: Signatures, fn: string, body: unknown): Promise<unknown> {
  const given = jsonForPostgres(record.parse(body));
  const { many, nothing, args } = await signatureOf(run, known, fn);
  const names = Object.keys(record.parse(JSON.parse(given)));
  const typed = names.map(key => {
    const arg = args.find(item => item.name === key);
    if (!arg) throw new Error(`[mutinybim-web postgres-db] ${fn} takes no ${key}`);
    return `${name(key)} ${arg.type}`;
  });
  const result = nothing ? "null" : many ? "coalesce(json_agg(r), '[]')::text" : "(json_agg(r)->0)::text";
  const from = `public.${name(fn)}(${names.map(key => `${name(key)} => a.${name(key)}`).join(", ")}) r`;
  return names.length
    ? readJson(run, `select ${result} as data from json_to_record($1::text::json) as a(${typed.join(", ")}), ${from}`, [given])
    : readJson(run, `select ${result} as data from ${from}`, []);
}

/** Answers the shared store's requests with SQL. */
export function sqlRequests(run: Run, known: Signatures = new Map()): RestRequest {
  return async (pathAndQuery, init = {}) => {
    const url = new URL(pathAndQuery, "http://database.invalid");
    const [, fn, table] = /^\/rest\/v1\/(?:rpc\/([^/]+)|([^/]+))$/.exec(url.pathname) ?? [];
    const method = init.method ?? "GET", prefer = init.prefer ?? "";
    const allowed = LANGUAGE.get(method);
    if (!allowed?.prefer.includes(prefer)) throw unsupported(`${method} with "${prefer}"`);
    if (fn !== undefined && (method !== "POST" || prefer || url.search)) throw unsupported("that function call");
    if (fn !== undefined) return { data: await call(run, known, fn, init.body), contentRange: null };
    const target = `public.${name(table ?? "")}`;

    const values: string[] = [];
    // The saved row is always $1, so it comes before the filters.
    const saves = method === "POST" || method === "PATCH";
    if (!saves && init.body !== undefined) throw unsupported(`${method} with a body`);
    const payload = saves ? record.parse(init.body) : {};
    const keys = Object.keys(payload).filter(key => payload[key] !== undefined).map(name);
    if (saves) values.push(jsonForPostgres(payload));
    const filters: string[] = [];
    const settings = new Map<string, string>();
    for (const [key, value] of url.searchParams) {
      if (!SETTINGS.has(key)) filters.push(condition(key, value, values));
      else if (settings.has(key) || !allowed.settings.includes(key)) throw unsupported(`this ${key}`);
      else settings.set(key, value);
    }
    if (method === "POST" && filters.length) throw unsupported("a filter on a new row");
    const conflict = (settings.get("on_conflict")?.split(",") ?? []).map(name).join(", ");
    if (Boolean(conflict) !== prefer.startsWith("resolution=")) throw unsupported("half a conflict rule");
    const selected = columns(settings.get("select") ?? "*");
    const sorted = settings.get("order"), most = settings.get("limit");
    if (most !== undefined && !/^\d{1,9}$/.test(most)) throw unsupported("that limit");
    const order = sorted === undefined ? "" : ` order by ${ordering(sorted)}`;
    const limit = most === undefined ? "" : ` limit ${Number(most)}`;
    const where = filters.length ? ` where ${filters.join(" and ")}` : "";
    const write = async (text: string) => {
      if (prefer !== "return=representation") { await run(text, values); return { data: null, contentRange: null }; }
      return { data: await readJson(run, `with t as (${text} returning t.*) select coalesce(json_agg(r), '[]')::text as data from (select ${selected} from t) r`, values), contentRange: null };
    };

    if (method === "GET") return { data: await readJson(run, listOf(`select ${selected} from ${target} t${where}${order}${limit}`), values), contentRange: null };
    if (method === "HEAD") return { data: null, contentRange: `*/${z.string().parse(answer.parse(await run(`select count(*)::text as data from ${target} t${where}`, values))[0].data)}` };
    if (method === "POST") {
      const clash = !conflict ? "" : prefer === "resolution=ignore-duplicates" ? ` on conflict (${conflict}) do nothing`
        : ` on conflict (${conflict}) do update set ${keys.map(key => `${key} = excluded.${key}`).join(", ")}`;
      return write(`insert into ${target} as t (${keys.join(", ")}) select ${keys.join(", ")} from json_populate_record(null::${target}, $1::text::json)${clash}`);
    }
    // A change meant for one row must never reach them all.
    if (!where) throw new Error(`[mutinybim-web postgres-db] ${method} ${table} has no filter`);
    if (method === "DELETE") return write(`delete from ${target} t${where}`);
    return write(`update ${target} t set ${keys.map(key => `${key} = b.${key}`).join(", ")} from json_populate_record(null::${target}, $1::text::json) b${where}`);
  };
}

const shareRows: z.ZodType<ShareRow> = z.object({
  grant_id: z.string(), user_id: z.string(), email: z.string(), display_name: z.string(), role: z.enum(["view", "edit"]), created_at: z.string(),
});
const editorRows = z.object({ id: z.string(), display_name: z.string() });

export function openPostgresStore(database: DatabaseConfig): WebStore {
  const connections = pool(8, () => dial(database, { statement_timeout: SERVER_LIMIT_MS, lock_timeout: SERVER_LIMIT_MS, idle_in_transaction_session_timeout: CALL_LIMIT_MS }));
  const known: Signatures = new Map();
  const run: Run = (text, values) => connections.call(on, one => one(text, values));
  const inOneStep = (work: (store: WebStore) => Promise<void>) =>
    connections.call<void>(together, one => work(hostedStore(restOver(sqlRequests(one, known)))));

  const rest = restOver(sqlRequests(run, known));
  return {
    ...hostedStore(rest),
    resetMail: {
      async stage(tokenHash, userId, expiresAt) {
        await rest.rpc("web_create_password_reset", { p_token_hash: tokenHash, p_user_id: userId, p_expires_at: expiresAt.toISOString(), p_replace: false });
      },
      // Mail replies may arrive out of order. Only links made before the delivered one are retired, and only while it still works.
      async delivered(tokenHash) {
        await run(`delete from public.password_resets r using public.password_resets d
          where d.token_hash = $1 and d.expires_at > now() and r.user_id = d.user_id and r.issue_order < d.issue_order`, [tokenHash]);
      },
      async discard(tokenHash) { await run("delete from public.password_resets where token_hash = $1", [tokenHash]); },
    },
    markLinkedReconnect: (userId, provider, error) => inOneStep(store => store.markLinkedReconnect(userId, provider, error)),
    deleteLinkedGrant: (userId, provider) => inOneStep(store => store.deleteLinkedGrant(userId, provider)),
    // The two reads that PostgREST needs an embed or several pages for.
    async sharesOf(modelId) {
      return readRows(shareRows, await readJson(run, listOf(`select s.grant_id, s.user_id, u.email, u.display_name, s.role, s.created_at
        from public.model_shares s join public.users u on u.id = s.user_id where s.model_id = $1 order by s.created_at`), [modelId]), "shares");
    },
    async modelEditors(modelId) {
      return readRows(editorRows, await readJson(run, listOf(`select u.id, u.display_name from public.users u where exists
        (select 1 from public.model_share_sources s where s.user_id = u.id and s.model_id = $1 and s.role = 'edit') order by u.id`), [modelId]), "editors");
    },
    close: () => connections.close(),
  };
}

const MIGRATIONS = fileURLToPath(new URL("../db/migrations/", import.meta.url));
// A partial install can still have a valid ledger for every file it shipped. This list belongs
// to the executable, independently of the SQL directory. Add each new web migration here too.
const EXPECTED_MIGRATIONS = [
  "20261124000000_mutinybim_web_initial.sql",
  "20261125000000_model_handover.sql",
  "20261126000000_team_model_access.sql",
  "20261126010000_oidc_email_confirmation.sql",
  "20261126020000_password_reset_redeem.sql",
  "20261126040000_supabase_user_identity.sql",
  "20261127000000_email_confirmation_links.sql",
  "20261127010000_model_invitations.sql",
  "20261127020000_operator_email_confirmation.sql",
  "20261127030000_update_model_share_role.sql",
  "20261130000000_model_files.sql",
  "20261207000000_session_tracking_and_security.sql",
  "20261212000000_library_assets_materials.sql",
  "20261217000000_hosted_uploads.sql",
  "20261218000000_personal_storage.sql",
  "20261218000001_ifc_references.sql",
  "20261223000000_model_templates.sql",
  "20261227000000_model_mesh_files.sql",
  "20261227000001_model_files_together.sql",
  "20261228000000_main_review_markers.sql",
  "20261229000000_organizations.sql",
  "20261229010000_shared_model_invitations.sql",
  "20261229220000_organization_permissions.sql",
  "20261230000000_issued_sheet_shares.sql",
  "20261230100000_upload_briefs_and_audience.sql",
  "20261230160000_organization_library.sql",
  "20261231000000_upload_folders.sql",
  "20261231010000_organization_role_settings.sql",
  "20261231020000_organization_showcase_covers.sql",
  "20261231030000_branch_review_markers.sql",
  "20261231040000_model_share_events.sql",
  "20261231050000_organization_library_member_additions.sql",
  "20261231060000_organization_co_owners.sql",
  "20261231070000_model_fork_permissions.sql",
  "20261231070000_private_estimates.sql",
  "20261231080000_model_fork_origins.sql",
  "20261231090000_reconciliation_reviews.sql",
  "20261231100000_reconciliation_unlinks.sql",
  "20261231110000_model_fork_requests.sql",
  "20270101050000_company_models.sql",
  "20270101060000_company_personal_shares.sql",
  "20270101070000_company_partner_offers.sql",
  "20270101080000_company_model_recovery.sql",
  "20270101090000_company_owner_settings.sql",
  "20270101100000_password_reset_create.sql",
];
async function migrations() {
  const names = (await readdir(MIGRATIONS)).filter(file => file.endsWith(".sql")).sort();
  if (!names.length) throw new Error(`[mutinybim-web] this install has no migrations in ${MIGRATIONS}. Install the app again.`);
  const missing = EXPECTED_MIGRATIONS.find(file => !names.includes(file));
  const extra = names.find(file => !EXPECTED_MIGRATIONS.includes(file));
  if (missing || extra) throw new Error(`[mutinybim-web] this install's web migrations don't match the app (${missing ? `missing ${missing}` : `unexpected ${extra}`}). Install the app again.`);
  return Promise.all(names.map(async file => {
    const text = (await readFile(MIGRATIONS + file, "utf8")).replaceAll("\r\n", "\n");
    return { file, text, sha384: createHash("sha384").update(text).digest("hex") };
  }));
}

/** The migrations grant to and revoke from these. The app itself connects as the tables' owner. */
const PREPARE = `
do $$ declare wanted text; begin
  foreach wanted in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select 1 from pg_roles where rolname = wanted) then
      begin execute format('create role %I nologin', wanted);
      exception when duplicate_object or unique_violation then null; end;
    end if;
  end loop;
end $$;
create table public.web_migrations (file text primary key, sha384 text not null, applied_at timestamptz not null default now());
alter table public.web_migrations enable row level security;
revoke all on public.web_migrations from public, anon, authenticated;`;

const first = <T extends z.ZodType>(row: T) => z.tuple([row]);
const applied = z.array(z.object({ file: z.string(), sha384: z.string() }));
/** What each migration was when this database applied it, or null before the first one. */
async function ledgerOf(run: Run): Promise<Map<string, string> | null> {
  const [{ owner, role, readonly }] = first(z.object({ owner: z.string().nullable(), role: z.string(), readonly: z.string() })).parse(await run(`select current_user::text as role,
    current_setting('transaction_read_only') as readonly,
    (select pg_get_userbyid(relowner)::text from pg_class where oid = to_regclass('public.web_migrations')) as owner`));
  if (readonly === "on") throw new Error("[mutinybim-web] the database in MUTINYBIM_WEB_DATABASE_URL is read-only for this role, or a standby. Use the primary, and a role that can write.");
  if (owner === null) return null;
  // Row security is on with no policies, so any role but the owner would quietly see no rows at all.
  if (owner !== role) throw new Error(`[mutinybim-web] MUTINYBIM_WEB_DATABASE_URL signs in as ${role}, but ${owner} owns the app's tables. Sign in as ${owner}.`);
  // Another app's table can have this name. Read this way, one without our columns is no error, and migrate refuses it by name.
  return new Map(applied.parse(await readJson(run, listOf("select coalesce(to_json(m)->>'file', '') as file, coalesce(to_json(m)->>'sha384', '') as sha384 from public.web_migrations m"), [])).map(row => [row.file, row.sha384]));
}
const changed = (file: string) => new Error(`[mutinybim-web] ${file} was changed after this database applied it. Restore the file, and put the change in a new one.`);

/** The first table, view, sequence, function or type in `public` that isn't an extension's. Rarer kinds, such as collations and operators, aren't looked for. */
const OCCUPANT = `select coalesce((select kind || ' ' || name from (
  select 'pg_class'::regclass as class, oid, case when relkind in ('v', 'm') then 'view' when relkind = 'S' then 'sequence' else 'table' end as kind, relname::text as name
    from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'f', 'v', 'm', 'S')
  union all select 'pg_proc'::regclass, oid, 'function', proname::text from pg_proc where pronamespace = 'public'::regnamespace
  union all select 'pg_type'::regclass, oid, 'type', typname::text from pg_type where typnamespace = 'public'::regnamespace and (typtype in ('e', 'd', 'r', 'p')
    or typtype = 'b' and typcategory <> 'A' or typtype = 'c' and exists (select 1 from pg_class c where c.oid = typrelid and c.relkind = 'c'))
) o where not exists (select 1 from pg_depend d where d.classid = o.class and d.objid = o.oid and d.deptype = 'e') order by kind, name limit 1), '') as name`;
const named = z.object({ name: z.string() });

/** Brings the database up to this version of the app. Returns the files it applied. Safe to run twice, or from two places at once. */
export async function migratePostgres(database: DatabaseConfig): Promise<readonly string[]> {
  const files = await migrations();
  const connection = dial(database, {});
  const ran: string[] = [];
  try {
    await withinLimit(CALL_LIMIT_MS, signal => on(connection, signal, async () => undefined));
    for (const { file, text, sha384 } of files) {
      // One step, so a failure leaves the database as it was. Only reaching the server has a time limit.
      await together(connection, null, async run => {
        await run("select pg_advisory_xact_lock(hashtextextended('mutinybim-web:migrations', 0))");
        const before = await ledgerOf(run);
        // The ledger and the first file are saved in one step, so one without that file isn't ours.
        if (!before?.has(files[0]?.file ?? "")) {
          const [{ name: occupant }] = first(named).parse(await run(OCCUPANT));
          if (occupant) throw new Error(`[mutinybim-web] this database already holds something web:migrate didn't make: the ${occupant}. Use an empty database. A Supabase project set up by hand keeps working through MUTINYBIM_WEB_SUPABASE_SECRET_KEY.`);
          await run(PREPARE);
        }
        const then = before?.get(file);
        if (then === sha384) return;
        if (then !== undefined) throw changed(file);
        await run(text);
        await run("insert into public.web_migrations (file, sha384) values ($1, $2)", [file, sha384]);
        ran.push(file);
      });
    }
    return ran;
  } finally { await connection.close(); }
}

/** Tables, views and functions this role can't use in full. One that was dropped isn't noticed. */
const UNUSABLE = `select relname::text as name from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v')
    and (row_security_active(oid) or not has_table_privilege(oid, 'select')
      or (relkind <> 'v' and not (has_table_privilege(oid, 'insert') and has_table_privilege(oid, 'update') and has_table_privilege(oid, 'delete'))))
  union all select proname::text from pg_proc where pronamespace = 'public'::regnamespace and not has_function_privilege(oid, 'execute')`;

/** Refuses to start on a database this version can't use, before anyone is told their account is missing. */
export async function checkPostgres(database: DatabaseConfig): Promise<void> {
  const connection = dial(database, { statement_timeout: SERVER_LIMIT_MS });
  try {
    await withinLimit(CALL_LIMIT_MS, signal => on(connection, signal, async run => {
      const files = await migrations();
      const done = await ledgerOf(run) ?? new Map<string, string>();
      const missing = files.filter(({ file }) => !done.has(file));
      if (missing.length) throw new Error(`[mutinybim-web] the database is missing ${missing.length} of this version's migrations, from ${missing[0]?.file}. Run npm run web:migrate.`);
      const other = files.find(({ file, sha384 }) => done.get(file) !== sha384);
      if (other) throw changed(other.file);
      // Someone may keep a table of their own beside ours. Only ours matter.
      const names = new Set(files.flatMap(({ text }) => Array.from(text.matchAll(/public\.(\w+)/g), match => match[1])));
      const ours = z.array(named).parse(await run(UNUSABLE)).find(row => names.has(row.name));
      if (ours) throw new Error(`[mutinybim-web] the role in MUTINYBIM_WEB_DATABASE_URL can't fully use ${ours.name}. Give it back its rights on that, as the tables' owner.`);
    }));
  } finally { await connection.close(); }
}
