/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import files from "node:fs/promises";
import net, { createServer, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import tls from "node:tls";
import { inspect } from "node:util";
import { parseDatabase, readConfig } from "../src/config";
import { checkPostgres, migratePostgres, openPostgresStore, sqlRequests } from "../src/db-postgres";
import { inNewDatabase, withPostgres } from "./postgres-database";

const read = (url: string, more: NodeJS.ProcessEnv = {}) => parseDatabase({ MUTINYBIM_WEB_DATABASE_URL: url, ...more });

test("a database address is read, and anything but this computer gets checked TLS", () => {
  expect(read("postgres://ann:p%40ss@db.example.com/records?sslmode=require&channel_binding=require"))
    .toEqual({ host: "db.example.com", port: 5432, database: "records", user: "ann", password: "p@ss", tls: true });
  expect(read("postgresql://ann:x@db.example.com:6000/records")?.tls).toBe(true);
  expect(read("postgres://ann:x@db.example.com/records?sslmode=prefer")?.tls).toBe(true);
  expect(read("postgres://ann:x@[::1]:6000/records")).toMatchObject({ host: "::1", port: 6000, tls: false });
  expect(read("postgres://ann:x@localhost/records?sslmode=verify-full")?.tls).toBe(true);
  expect(readConfig({}).database).toBeNull();
});

test("a wrong database address is refused without repeating it", () => {
  const secret = "hunter2";
  const wrong: [string, NodeJS.ProcessEnv?][] = [
    [`mysql://ann:${secret}@db.example.com/records`], [`postgres://ann:${secret}@db.example.com`], [`postgres://ann:${secret}%zz@db.example.com/records`],
    [`postgres://ann:${secret}@a.example.com,b.example.com/records`], [`${secret}`], [`postgres://ann:${secret}@db.example.com/records?sslmode=disable`],
    [`postgres://ann:${secret}@db.example.com/records?sslmode=${secret}`], [`postgres://ann:${secret}@db.example.com/records?options=${secret}`],
    [`postgres://ann:p@x/y?${secret}@db.example.com/records`], // "@" and "?" in a password, not escaped
    [`postgres://ann:${secret}@db.example.com/records`, { MUTINYBIM_WEB_SUPABASE_SECRET_KEY: "key" }],
  ];
  for (const [url, more] of wrong) {
    let message = "";
    try { read(url, more); } catch (error) { message = String(error); }
    expect(message).toContain("MUTINYBIM_WEB_DATABASE_URL");
    expect(message).not.toContain(secret);
  }
});

test("values stay out of the SQL, and requests outside the store's language are refused", async () => {
  const sent: [string, readonly string[]][] = [];
  const request = sqlRequests(async (text, values = []) => { sent.push([text, values]); return [{ data: "[]" }]; });
  const hostile = "x' or 1=1 --";
  await request(`/rest/v1/users?${new URLSearchParams({ select: "id", email: `eq.${hostile}` })}`);
  await request("/rest/v1/users?id=eq.a", { method: "PATCH", body: { display_name: hostile } });
  expect(sent.map(([text]) => text.includes(hostile))).toEqual([false, false]);
  expect(sent.map(([, values]) => values)).toEqual([[hostile], [JSON.stringify({ display_name: hostile }), "a"]]);

  const refused: Parameters<typeof request>[] = [
    ["/rest/v1/users", { method: "DELETE" }], ["/rest/v1/users", { method: "PATCH", body: { display_name: "x" } }],
    ["/rest/v1/users?or=(id.eq.a,id.eq.b)"], ["/rest/v1/users?id=in.(a)"], ["/rest/v1/users?id=eqx"], ["/rest/v1/users?id=is.null"], ["/rest/v1/users", { body: {} }], ["/rest/v1/users?id=eq.a", { method: "DELETE", body: {} }], ["/rest/v1/users?select=id,models(id)"],
    ["/rest/v1/users%22?id=eq.a"], [`/rest/v1/users?${new URLSearchParams({ [`id" or "id`]: "eq.a" })}`], ["/rest/v1/users?order=id.sideways"],
    ["/rest/v1/users?limit=all"], ["/rest/v1/users?limit=1%3B"], ["/rest/v1/users?limit=1&limit=2"], ["/rest/v1/users?order=id.desc.nullslast"],
    ["/rest/v1/users?select=a:b:c"], ["/rest/v1/users?select=id::text"], ["/rest/v1/users?select=id&select=email"], ["/rest/v1/users?id=eq.a&limit=1", { method: "DELETE" }],
    ["/rest/v1/users", { prefer: "count=exact" }], ["/rest/v1/users?id=eq.a", { method: "DELETE", prefer: "return=minimal" }],
    ["/rest/v1/users?on_conflict=id", { method: "POST", body: { id: "a" } }], ["/rest/v1/users?id=eq.a", { method: "POST", body: { id: "a" } }],
    ["/rest/v1/rpc/web_members?select=id", { method: "POST", body: {} }], ["/rest/v1/rpc/web_members"], ["/auth/v1/users"],
  ];
  for (const args of refused) await expect(request(...args)).rejects.toThrow();
  for (const method of ["PUT", "OPTIONS"]) await expect(Reflect.apply(request, null, ["/rest/v1/users?id=eq.a", { method, body: { display_name: "x" } }])).rejects.toThrow("isn't supported");
  await expect(request("/rest/v1/users?id=eq.a", { method: "PATCH", body: { display_name: "a\0b" } })).rejects.toThrow("NUL");
  expect(sent).toHaveLength(2);
});

interface Fake {
  readonly answers?: number; // statements of each caller, before it goes silent. Without any setting, it hangs up on every caller.
  readonly host?: string;
  readonly busy?: boolean; // answers the first caller's first statement with an error that Postgres would go on after
  readonly ask?: Buffer; // asks for the password in this way instead of signing anyone in
  readonly reply?: "S" | "N"; // answers the request for TLS with this, and hangs up after the next message
  readonly tls?: { readonly key: Buffer; readonly cert: Buffer };
}
/** A server that speaks just enough, and never ends its side of a connection. */
async function fakeServer({ answers, busy = false, host = "127.0.0.1", ask, reply, tls: secret }: Fake = {}) {
  const message = (type: string, body: string | Buffer) => {
    const head = Buffer.alloc(5, type);
    head.writeInt32BE(Buffer.byteLength(body) + 4, 1);
    return Buffer.concat([head, Buffer.from(body)]);
  };
  const ready = message("Z", "I");
  const seen = { dials: 0, sockets: new Set<Socket>(), sent: [] as Buffer[] };
  const speak = (socket: Socket) => {
    let left = answers ?? 0, failing = busy && seen.dials === 1;
    socket.on("error", () => undefined).once("data", hello => {
      seen.sent.push(hello);
      if (ask) { // in two pieces, as a network may deliver it
        const asking = message("R", ask);
        socket.setNoDelay(true).write(asking.subarray(0, 8));
        setTimeout(() => { socket.write(asking.subarray(8)); }, 50);
      } else socket.write(Buffer.concat([message("R", Buffer.alloc(4)), ready]));
      socket.on("data", chunk => {
        seen.sent.push(chunk);
        if (failing || left-- > 0) socket.write(Buffer.concat([failing ? message("E", "SERROR\0VERROR\0C53200\0Mout of memory\0\0") : message("C", "SELECT 1\0"), ready]));
        failing = false;
      });
    });
  };
  const server = createServer({ allowHalfOpen: true }, socket => {
    seen.dials++;
    seen.sockets.add(socket.on("error", () => undefined));
    if (reply) socket.once("data", () => socket.on("data", chunk => { seen.sent.push(chunk); socket.destroy(); }).write(reply));
    else if (secret) socket.once("data", () => { socket.write("S"); speak(new tls.TLSSocket(socket, { isServer: true, ...secret })); });
    else if (ask || answers !== undefined) speak(socket);
    else socket.destroy();
  }).listen(0, host);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { seen, database: { host, port, database: "records", user: "ann", password: "hunter2", tls: Boolean(secret ?? reply) },
    stop() { server.close(); for (const socket of seen.sockets) socket.destroy(); } };
}
/** How a call fails, and how long it took. */
async function failure(call: () => Promise<unknown>): Promise<{ text: string; seconds: number }> {
  const start = performance.now();
  try { await call(); } catch (error) { return { text: String(error), seconds: (performance.now() - start) / 1000 }; }
  throw new Error("the call went through");
}
/** Counts the sockets made since, and the ones still open. */
function watchSockets() {
  const made: Socket[] = [];
  const dial = net.createConnection;
  const spy = jest.spyOn(net, "createConnection").mockImplementation((...args: unknown[]) => {
    const socket: Socket = Reflect.apply(dial, net, args);
    made.push(socket);
    return socket;
  });
  return { made, open: () => made.filter(socket => !socket.destroyed).length, stop: () => { spy.mockRestore(); } };
}

test("a server that goes silent or hangs up ends the call, closes the connection, and says what may have been saved", async () => {
  const servers = [await fakeServer({ answers: 0 }), await fakeServer(), await fakeServer({ host: "::1" }), await fakeServer({ answers: 1 })] as const;
  const [silent, hangsUp, six, halfway] = servers;
  const sockets = watchSockets();
  const store = openPostgresStore(halfway.database);
  try {
    const [start, writes, refused, overSix] = await Promise.all([
      failure(() => checkPostgres(silent.database)), Promise.all(Array.from({ length: 16 }, () => failure(() => store.renameUser("ann", "Ann")))),
      failure(() => checkPostgres(hangsUp.database)), failure(() => checkPostgres(six.database)),
    ]);
    for (const { text } of [start, refused, overSix]) expect(text).toMatch(/can't be reached: .*This request wasn't sent/);
    // Eight writes were sent. The others waited for a connection, and most of those weren't.
    for (const { text } of writes) expect(text).toMatch(/may have been saved|This request wasn't sent/);
    expect(writes.filter(({ text }) => text.includes("may have been saved")).length).toBeGreaterThanOrEqual(8);
    for (const { seconds } of [start, ...writes]) expect(Math.round(seconds)).toBeLessThanOrEqual(12);
    for (const { seconds } of [refused, overSix]) expect(seconds).toBeLessThan(5);
    expect([silent, hangsUp, six].map(({ seen }) => seen.dials)).toEqual([1, 1, 1]); // the whole IPv6 address was dialled
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(sockets.made.length).toBeGreaterThanOrEqual(11);
    expect(sockets.open()).toBe(0);
  } finally {
    sockets.stop();
    await store.close();
    for (const server of servers) server.stop();
  }
}, 30_000);

async function withServer(options: Fake, work: (server: Awaited<ReturnType<typeof fakeServer>>, sockets: ReturnType<typeof watchSockets>) => Promise<void>) {
  const server = await fakeServer(options), sockets = watchSockets();
  try { await work(server, sockets); } finally { sockets.stop(); server.stop(); }
}
const wait = setTimeout, pause = (ms: number) => new Promise(resolve => wait(resolve, ms));

test.each([60_000, 50])("a connection whose first statement fails is replaced, and closing leaves no socket open when the server never says goodbye (idle for %i ms)", idle => withServer({ answers: 2, busy: true }, async ({ database }, sockets) => {
  const clock = jest.spyOn(globalThis, "setTimeout").mockImplementation((...[work, ms, ...args]) => wait(work, ms === 60_000 ? idle : ms, ...args));
  try {
    const store = openPostgresStore(database);
    await expect(store.renameUser("ann", "Ann")).rejects.toThrow("out of memory");
    await store.renameUser("ann", "Ann");
    await pause(200); // by now the shorter wait is over, and that connection is closing
    expect([sockets.made.length, sockets.open()]).toEqual([2, 1]);
    expect(await Promise.race([store.close().then(() => "first"), store.close().then(() => "second")])).toBe("first");
    expect(sockets.open()).toBe(0);
  } finally { clock.mockRestore(); }
}));

test("the client's own environment settings can't leave a socket open or put values in a printed error", () => withServer({ answers: 1 }, async ({ seen, database }, sockets) => {
  const env = jest.replaceProperty(process, "env", { ...process.env, PGTARGETSESSIONATTRS: "any" });
  try {
    await expect(checkPostgres(database)).rejects.toThrow("target_session_attrs");
    expect(sockets.made).toEqual([]);
    env.replaceValue({ ...process.env, PGTARGETSESSIONATTRS: "", PGDEBUG: "1" });
    const store = openPostgresStore(database);
    const lost = store.setPassword("ann", "scrypt$secret").catch((error: unknown) => inspect(error, { depth: 9 }));
    while (!seen.sent.some(text => text.includes("update public"))) await pause(10);
    for (const socket of seen.sockets) socket.destroy();
    expect(await lost).toContain("may have been saved");
    expect(await lost).not.toContain("scrypt$secret");
    await store.close();
  } finally { env.restore(); }
}));

test("an empty URL password does not take the password of another Postgres client", () => withServer({ ask: Buffer.from([0, 0, 0, 3]) }, async ({ seen, database }) => {
  const env = jest.replaceProperty(process, "env", { ...process.env, PGPASSWORD: "another-local-client" });
  try {
    const result = failure(() => checkPostgres({ ...database, password: "" }));
    // Only count bytes. The response for an empty password has a five-byte header and a NUL.
    for (let i = 0; i < 200 && seen.sent.length < 2; i++) await pause(10);
    for (const socket of seen.sockets) socket.destroy();
    await result;
    expect(Buffer.concat(seen.sent.slice(1))).toHaveLength(6);
  } finally { env.restore(); }
}));

test("an inherited standby preference is refused before opening a socket", () => withServer({}, async ({ database }, sockets) => {
  const env = jest.replaceProperty(process, "env", { ...process.env, PGTARGETSESSIONATTRS: "prefer-standby" });
  try {
    await expect(checkPostgres(database)).rejects.toThrow("PGTARGETSESSIONATTRS");
    expect(sockets.made).toHaveLength(0);
  } finally { env.restore(); }
}));

test("an MD5 sign-in is refused before the password's hash is sent", () => withServer({ ask: Buffer.from([0, 0, 0, 5, 1, 2, 3, 4]) }, async ({ seen, database }) => {
  await expect(checkPostgres(database)).rejects.toThrow("asks for an MD5 password");
  await pause(100);
  expect(seen.sent).toHaveLength(1); // only its name
}));

test("a Node without the approved key exchanges is named before anything is dialled", () => withServer({ reply: "S" }, async ({ database }, sockets) => {
  const old = jest.spyOn(tls, "createSecureContext").mockImplementation(() => { throw new Error("Failed to set ECDH curve"); });
  try { await expect(checkPostgres(database)).rejects.toThrow("Use Node 22.20 or later"); } finally { old.mockRestore(); }
  expect(sockets.made).toEqual([]);
}));

/** Node 22.13 to 22.19 run the app, but can't make this TLS connection. */
const modernTls = (() => { try { return Boolean(tls.createSecureContext({ ecdhCurve: "X25519MLKEM768" })); } catch { return false; } })();
(modernTls && spawnSync("openssl", ["version"]).status === 0 ? test : test.skip)("a certificate that isn't trusted is named as the reason, and nobody signs in", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "web-tls-"));
  try {
    const [key, cert] = [path.join(dir, "key.pem"), path.join(dir, "cert.pem")];
    spawnSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-384", "-nodes", "-keyout", key, "-out", cert, "-subj", "/CN=127.0.0.1", "-days", "2", "-sha384"]);
    await withServer({ answers: 9, tls: { key: readFileSync(key), cert: readFileSync(cert) } }, async ({ seen, database }, sockets) => {
      await expect(checkPostgres(database)).rejects.toThrow(/can't be reached: (?:Error: )?self-signed certificate.*\. This request wasn't sent/);
      expect([seen.sent, sockets.open()]).toEqual([[], 0]);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

(modernTls && /OpenSSL [3-9]/.test(String(spawnSync("openssl", ["version"]).stdout)) ? test : test.skip)("a weak key anywhere up to the trusted root is refused before anything is sent", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "web-tls-")), file = (name: string) => path.join(dir, name);
  const pem = (...names: string[]) => Buffer.concat(names.map(name => readFileSync(file(`${name}.pem`))));
  /** A certificate for `subject`, signed by `by` or itself, with a new key of this kind, or the key `subject` has. */
  const make = (name: string, kind: string, by?: string, ca = true, subject = name) => {
    const key = kind === "same" ? ["-key", file(`${subject}.key`)] : ["-newkey", ...(kind.startsWith("rsa") ? [kind] : ["ec", "-pkeyopt", `ec_paramgen_curve:${kind}`]), "-nodes", "-keyout", file(`${name}.key`)];
    const made = spawnSync("openssl", ["req", "-x509", ...key, "-out", file(`${name}.pem`), "-subj", `/CN=${subject}`, "-days", "2", "-sha384",
      ...(by ? ["-CA", file(`${by}.pem`), "-CAkey", file(`${by}.key`)] : []), "-addext", ca ? "basicConstraints=critical,CA:true" : "subjectAltName=IP:127.0.0.1"]);
    if (made.status !== 0) throw new Error(String(made.stderr));
  };
  const real = tls.createSecureContext, trusted = ["root", "weak-root", "listed-middle"]; // someone's own file can list more than roots
  const trusting = jest.spyOn(tls, "createSecureContext").mockImplementation(options => real({ ...options, ca: options?.key ? undefined : pem(...trusted) }));
  const listing = jest.spyOn(tls, "getCACertificates").mockImplementation(() => trusted.map(name => String(pem(name))));
  try {
    make("root", "P-384"); make("weak-root", "rsa:2048"); make("unknown-root", "P-384");
    make("middle", "P-384", "root"); make("weak-middle", "P-256", "root"); make("listed-middle", "P-384", "weak-root");
    make("root-by-weak", "same", "weak-root", true, "root"); make("root-by-unknown", "same", "unknown-root", true, "root");
    const chains: [name: string, key: string, by: string, sent: string[], refused?: string][] = [
      ["rsa-3072", "rsa:3072", "middle", ["middle"]], ["p-384", "P-384", "root", []],
      // The trusted root, also signed by an older root, as public authorities send it.
      ["crossed-weak", "P-384", "middle", ["middle", "root-by-weak"]], ["crossed-unknown", "P-384", "middle", ["middle", "root-by-unknown"]],
      ["rsa-2048", "rsa:2048", "middle", ["middle"], '"CN=rsa-2048" is RSA-2048'], ["p-256", "P-256", "root", [], '"CN=p-256" is prime256v1'],
      ["under-weak-middle", "P-384", "weak-middle", ["weak-middle"], '"CN=weak-middle" is prime256v1'], ["under-weak-root", "P-384", "weak-root", [], '"CN=weak-root" is RSA-2048'],
      ["under-listed-middle", "P-384", "listed-middle", ["listed-middle"], '"CN=weak-root" is RSA-2048'],
    ];
    for (const [name, key, by, sent, refused] of chains) {
      make(name, key, by, false);
      await withServer({ answers: 0, tls: { key: readFileSync(file(`${name}.key`)), cert: pem(name, ...sent) } }, async ({ seen, database }, sockets) => {
        const call = failure(() => checkPostgres(database));
        if (refused) {
          expect((await call).text).toContain(`can't be reached: the key of the certificate ${refused}.`);
          expect([seen.sent, sockets.open()]).toEqual([[], 0]);
        } else {
          // It went on to sign in, unless it failed first.
          await Promise.race([call, (async () => { while (!seen.sent.length) await pause(10); })()]);
          for (const socket of seen.sockets) socket.destroy();
          const { text } = await call;
          expect([name, seen.sent.length > 0, text]).toEqual([name, true, expect.any(String)]);
        }
      });
    }
  } finally { trusting.mockRestore(); listing.mockRestore(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

(modernTls ? test : test.skip)("the connection offers TLS 1.3 with the approved key exchanges, and never goes on without TLS", async () => {
  await withServer({ reply: "S" }, async ({ seen, database }) => {
    await expect(checkPostgres(database)).rejects.toThrow("can't be reached");
    const hello = Buffer.concat(seen.sent).toString("hex");
    expect(hello).toContain("000a00080006" + "11ed" + "11ec" + "0018"); // supported_groups: SecP384r1MLKEM1024, X25519MLKEM768, P-384
    expect(hello).toContain("0002" + "1302" + "0100"); // cipher_suites: only TLS_AES_256_GCM_SHA384
    expect(hello).toContain("002b000302" + "0304"); // supported_versions: TLS 1.3
  });
  await withServer({ reply: "N" }, async ({ seen, database }) => {
    await expect(checkPostgres(database)).rejects.toThrow("doesn't offer TLS");
    await pause(100);
    expect(seen.sent).toEqual([]);
  });
});

withPostgres("a partial installation cannot migrate or start without the reset migration", () => inNewDatabase(async (database, sql) => {
  const reader: { readdir(folder: string): Promise<string[]> } = files;
  const last = "20270101100000_password_reset_create.sql";
  const names = (await reader.readdir(path.join(__dirname, "../db/migrations"))).filter(file => file.endsWith(".sql"));
  expect(names).toContain(last);
  const listing = jest.spyOn(reader, "readdir").mockResolvedValue(names.filter(file => file !== last));
  try {
    await expect(migratePostgres(database)).rejects.toThrow(`missing ${last}`);
    expect((await sql`select to_regclass('public.web_migrations') is null as empty`)[0]?.empty).toBe(true);
    await expect(checkPostgres(database)).rejects.toThrow(`missing ${last}`);
  } finally { listing.mockRestore(); }
}), 120_000);

withPostgres("migrations run once, from several places, and a changed or foreign database is refused", () => inNewDatabase(async (database, sql) => {
  await expect(checkPostgres(database)).rejects.toThrow("web:migrate");
  const [one, two] = await Promise.all([migratePostgres(database), migratePostgres(database)]);
  expect(one.length + two.length).toBe((await sql`select 1 from public.web_migrations`).length);
  expect(await migratePostgres(database)).toEqual([]);
  await checkPostgres(database);

  // A role that could do some of it would fail later, for one person, in the middle of something.
  const partial = { ...database, user: database.database, password: "x" };
  const role = sql(partial.user);
  await sql`create role ${role} login bypassrls password 'x'`;
  try {
    await sql`grant usage on schema public to ${role}`;
    await sql`grant all on all tables in schema public to ${role}`;
    await sql`grant execute on all functions in schema public to ${role}`;
    for (const use of [checkPostgres, migratePostgres]) await expect(use(partial)).rejects.toThrow(`${database.user} owns the app's tables`);
    await sql`alter table public.web_migrations owner to ${role}`;
    await checkPostgres(partial);
    for (const [right, on] of [["update", "private_estimates"], ["select", "organization_roster"], ["execute", "web_create_password_reset"]]) {
      const target = right === "execute" ? `function public.${on}` : `public.${on}`;
      await sql.unsafe(`revoke ${right} on ${target} from ${partial.user}`);
      await expect(checkPostgres(partial)).rejects.toThrow(`can't fully use ${on}`);
      await sql.unsafe(`grant ${right} on ${target} to ${partial.user}`);
    }
    await sql`alter role ${role} nobypassrls`;
    await expect(checkPostgres(partial)).rejects.toThrow("can't fully use");
    await sql`alter table public.web_migrations owner to current_user`;
  } finally { await sql`drop owned by ${role}`; await sql`drop role ${role}`; }
  await sql`create table public.kept_by_someone_else (id text)`;
  await checkPostgres(database);

  await sql`alter database ${sql(database.database)} set default_transaction_read_only = on`;
  await expect(checkPostgres(database)).rejects.toThrow("read-only");
  await sql`alter database ${sql(database.database)} reset default_transaction_read_only`;

  const last = one.concat(two).sort().at(-1) ?? "";
  await sql`update public.web_migrations set sha384 = 'other' where file = ${last}`;
  await expect(migratePostgres(database)).rejects.toThrow(last);
  await expect(checkPostgres(database)).rejects.toThrow("was changed");
  await sql`delete from public.web_migrations where file = ${last}`;
  await expect(checkPostgres(database)).rejects.toThrow(last);
  await sql`drop table public.web_migrations`;
  await expect(migratePostgres(database)).rejects.toThrow("didn't make");
}), 120_000);

withPostgres("a database in use is refused before anything changes, and a failed first run leaves nothing behind", () => inNewDatabase(async (database, sql) => {
  const traces = async () => (await sql`select to_regclass('public.web_migrations') is null as none`)[0]?.none;
  for (const [make, kind, name] of [
    ["create table public.notes (id text)", "table", "notes"], ["create view public.notes as select 1 as one", "view", "notes"],
    ["create function public.notes() returns int language sql as 'select 1'", "function", "notes"], ["create type public.notes as enum ('a')", "type", "notes"],
    ["create type public.notes as (a int)", "type", "notes"], ["create type public.notes", "type", "notes"],
    ["create table public.web_migrations (version int)", "table", "web_migrations"], ["create table public.web_migrations (file text, sha384 text)", "table", "web_migrations"],
  ]) {
    await sql.unsafe(make ?? "");
    await expect(checkPostgres(database)).rejects.toThrow("web:migrate");
    await expect(migratePostgres(database)).rejects.toThrow(`the ${kind} ${name}`);
    await sql.unsafe(`drop ${kind} public.${name}`);
    expect(await traces()).toBe(true);
  }
  // Nothing is in the way, but the first migration can't finish: this runs when it makes its first table.
  await sql.unsafe(`create schema guard; create function guard.stop() returns event_trigger language plpgsql as $$ begin
    if to_regclass('public.users') is not null then raise exception 'stopped'; end if; end $$;
    create event trigger guard_stop on ddl_command_end when tag in ('CREATE TABLE') execute function guard.stop()`);
  await expect(migratePostgres(database)).rejects.toThrow("stopped");
  expect(await traces()).toBe(true);
  // A run that stopped halfway goes on where it was.
  await sql.unsafe(`create or replace function guard.stop() returns event_trigger language plpgsql as $$ begin
    if to_regclass('public.model_files') is not null then raise exception 'stopped'; end if; end $$`);
  // An extension's own functions are no reason to refuse.
  await sql`create extension pg_trgm schema public`;
  await expect(migratePostgres(database)).rejects.toThrow("stopped");
  await sql`drop event trigger guard_stop`;
  expect((await migratePostgres(database))[0]).toBe("20261130000000_model_files.sql");
  await checkPostgres(database);
}), 120_000);

withPostgres("steps that belong together are undone together, and a stuck row fails instead of hanging", () => inNewDatabase(async (database, sql) => {
  await migratePostgres(database);
  await sql`alter database ${sql(database.database)} set default_transaction_isolation = 'repeatable read'`; // alone, it lets two calls at once each keep a link
  const store = openPostgresStore(database);
  try {
    const id = randomUUID(), later = new Date(Date.now() + 60_000);
    await store.createUser({ id, email: `${id}@example.test`, displayName: "Ann", passwordHash: null });
    await Promise.all(["one", "two"].map(link => store.createPasswordReset(link, id, later)));
    expect(await sql`select 1 from public.password_resets`).toHaveLength(1);
    await store.createPasswordReset("first", id, later);
    await sql`alter table public.password_resets add constraint refuse_second check (token_hash <> 'second')`;
    await expect(store.createPasswordReset("second", id, later)).rejects.toThrow("refuse_second");
    expect((await store.userByPasswordReset("first"))?.id).toBe(id);

    for (const link of ["second-to-last", "last"]) await store.resetMail?.stage(link, id, later);
    await sql`update public.password_resets set created_at = now() - interval '1 day' where token_hash = 'last'`; // as if the clock was set back
    await store.resetMail?.delivered("last");
    expect((await sql`select token_hash from public.password_resets`).map(row => row.token_hash)).toEqual(["last"]);

    await store.saveLinkedGrant({ userId: id, provider: "acme", clientId: "c", accessCipher: "a", refreshCipher: "r", accessExpiresAt: later, refreshExpiresAt: later });
    await sql`alter table public.linked_models rename to hidden_models`;
    await expect(store.deleteLinkedGrant(id, "acme")).rejects.toThrow("linked_models");
    expect((await store.linkedGrant(id, "acme"))?.state).toBe("ok");

    await sql.begin(async tx => {
      await tx`select 1 from public.users where id = ${id} for update`;
      await expect(store.renameUser(id, "Bob")).rejects.toThrow("timeout");
    });
    expect((await store.userById(id))?.display_name).toBe("Ann");

    expect((await Promise.all(Array.from({ length: 40 }, () => store.userById(id)))).every(row => row?.id === id)).toBe(true);

    // Connections that end while idle, as in a database restart, are replaced. No call fails.
    await sql`select pg_terminate_backend(pid, 5000) from pg_stat_activity where datname = current_database() and application_name = 'mutinybim-web'`;
    await new Promise(resolve => setTimeout(resolve, 300));
    await store.renameUser(id, "Cleo");
    expect((await store.userById(id))?.display_name).toBe("Cleo");

    // With an optional function gone, Supabase's store answers "not installed". Here every function was installed, so it's an error.
    await sql`drop function public.web_fork_permissions`;
    await expect(store.forks?.list(id)).rejects.toThrow("no function web_fork_permissions");
    const last = store.renameUser(id, "Dot");
    await store.close();
    await last; // closing waits for it
    await expect(store.userById(id)).rejects.toThrow("is closed");
  } finally { await store.close(); }
}), 120_000);
