/**
 * @jest-environment node
 *
 * Units of the MutinyBIM authority that need no database: configuration
 * guards, owner routing and the lease keeper. A host plug-in's authorizer is
 * tested with the plug-in (host-contract.test.ts for the open ones).
 * The database-backed lease behaviour is proven by drills/in-process.ts and
 * drills/deployed.ts (see README.md, "Drills").
 */
import { createHash } from "node:crypto";
import { isPipelinedStore } from "@permitzip/bim-sync";
import { PostgresCommitStore, type Sql } from "../pg-store";
import { isForbiddenDbRef, loadConfig, servedModelId } from "../config";
import { decideRoute, isFlyMachineId } from "../routing";
import { LeaseKeeper, openOnce } from "../lease";

const REF = "testref0000000000001";
const baseEnv = {
  NODE_ENV: "test" as const,
  MUTINYBIM_DB_URL: `postgresql://postgres:x@db.${REF}.supabase.co:5432/postgres`,
  MUTINYBIM_DISPOSABLE_PROJECT_REF: REF,
  MUTINYBIM_SUPABASE_URL: `https://${REF}.supabase.co`,
  BIM_AUTHORITY_SERVED_MODELS: "demo-b,site-7301-b",
};

it("commits native saves individually while hosted stores can pipeline edits", () => {
  const options = { modelId: "east-plant", owner: "authority", ownerMachine: null, leaseTtlMs: 10_000 };
  const native = new PostgresCommitStore({} as Sql, { ...options, nativeSaveOrder: true });
  const hosted = new PostgresCommitStore({} as Sql, options);
  expect([native.allowsGroupCommit, isPipelinedStore(native)]).toEqual([false, false]);
  expect([hosted.allowsGroupCommit, isPipelinedStore(hosted)]).toEqual([true, true]);
});

describe("configuration", () => {
  it("serves a native database explicitly with its own sessions", () => {
    const native = { MUTINYBIM_AUTH_MODE: "native", MUTINYBIM_DB_URL: "postgresql://operator@db.invalid/plant",
      BIM_AUTHORITY_SERVED_MODELS: "east-plant" };
    expect(loadConfig(native)).toMatchObject({ authMode: "native", dbRef: "native", hostModule: null, testAuthUrl: null });
    expect(loadConfig(baseEnv).authMode).toBe("hosted");
    expect(() => loadConfig({ ...native, MUTINYBIM_AUTHORIZER_MODULE: "./host.ts" })).toThrow(/cannot be combined/);
    expect(() => loadConfig({ ...native, MUTINYBIM_SUPABASE_URL: "http://localhost:5678" })).toThrow(/cannot be combined/);
    expect(() => loadConfig({ ...native, MUTINYBIM_AUTH_MODE: "auto" })).toThrow(/MUTINYBIM_AUTH_MODE/);
  });

  it("a laptop test authority takes a database and sign-ins on this machine only, and is refused on Fly", () => {
    const local = {
      NODE_ENV: "test" as const,
      MUTINYBIM_LOCAL_STACK: "1",
      MUTINYBIM_DB_URL: "postgresql://postgres:x@127.0.0.1:55732/postgres",
      MUTINYBIM_SUPABASE_URL: "http://127.0.0.1:54321",
      BIM_AUTHORITY_SERVED_MODELS: "local",
    };
    expect(loadConfig(local).testAuthUrl).toBe("http://127.0.0.1:54321");
    expect(loadConfig(local).local).toBe(true);
    expect(() => loadConfig({ ...local, MUTINYBIM_DB_URL: `postgresql://postgres:x@db.${REF}.supabase.co:5432/postgres` })).toThrow(/must be on this machine/);
    expect(() => loadConfig({ ...local, FLY_APP_NAME: "mutinybim-example" })).toThrow(/refused on Fly/);
    expect(() => loadConfig({ ...local, MUTINYBIM_LOCAL_STACK: "0" })).toThrow(/MUTINYBIM_DISPOSABLE_PROJECT_REF is required/);
    expect(() => loadConfig({ ...baseEnv, MUTINYBIM_SUPABASE_URL: "http://127.0.0.1:54321" })).toThrow(/must be https:\/\/<ref>\.supabase\.co/);
  });

  it("needs a sign-in source: a host plug-in, test logins, or both", () => {
    const { MUTINYBIM_SUPABASE_URL: _testLogins, ...noLogins } = baseEnv;
    expect(() => loadConfig(noLogins)).toThrow(/no sign-in source: set MUTINYBIM_AUTHORIZER_MODULE/);
    expect(loadConfig({ ...noLogins, MUTINYBIM_AUTHORIZER_MODULE: "./src/host/single-user.ts" }).hostModule).toBe("./src/host/single-user.ts");
    expect(loadConfig(baseEnv).hostModule).toBeNull();
  });

  it("serves only the listed models, through aliases", () => {
    const config = loadConfig({ ...baseEnv, BIM_AUTHORITY_MODEL_ALIASES: "site-7301=site-7301-b" });
    expect(servedModelId(config, "site-7301")).toBe("site-7301-b");
    expect(servedModelId(config, "demo-b")).toBe("demo-b");
    expect(servedModelId(config, "demo-a")).toBeNull();
    expect(config.preload).toEqual([]);
  });

  it("serves a host's on-demand models only through the host's answer", () => {
    const config = loadConfig(baseEnv);
    expect(servedModelId(config, "project-42")).toBeNull();
    const onDemand = { ...config, servesOnDemand: (id: string) => /^project-[0-9]+$/.test(id) };
    expect(servedModelId(onDemand, "project-42")).toBe("project-42");
    expect(servedModelId(onDemand, "project-42~b1")).toBe("project-42~b1");
    expect(servedModelId(onDemand, "project-x")).toBeNull();
  });

  it("refuses a forbidden database (a host's production) as the authority database", () => {
    const FORBIDDEN = "forbiddenref00000003";
    const forbiddenUrl = `postgresql://postgres:x@db.${FORBIDDEN}.supabase.co:5432/postgres`;
    expect(() =>
      loadConfig({ ...baseEnv, MUTINYBIM_FORBIDDEN_DB_REFS: `other0000000000000004, ${FORBIDDEN}`, MUTINYBIM_DISPOSABLE_PROJECT_REF: FORBIDDEN, MUTINYBIM_DB_URL: forbiddenUrl, MUTINYBIM_SUPABASE_URL: "https://hostref0000000000002.supabase.co" }),
    ).toThrow(/refusing a forbidden database/);
    expect(() => loadConfig({ ...baseEnv, MUTINYBIM_FORBIDDEN_DB_REFS: FORBIDDEN, MUTINYBIM_DB_URL: forbiddenUrl })).toThrow(/refusing a forbidden database/);
    expect(loadConfig({ ...baseEnv, MUTINYBIM_FORBIDDEN_DB_REFS: FORBIDDEN }).dbRef).toBe(REF);

    // A host plug-in lists its production as digests, never the ref itself; a ref whose digest is listed is refused.
    const digests = [createHash("sha256").update(FORBIDDEN).digest("hex")];
    expect(() => loadConfig({ ...baseEnv, MUTINYBIM_DISPOSABLE_PROJECT_REF: FORBIDDEN, MUTINYBIM_DB_URL: forbiddenUrl }, { forbiddenDbRefDigests: digests })).toThrow(/refusing a forbidden database/);
    expect(loadConfig(baseEnv, { forbiddenDbRefDigests: digests }).dbRef).toBe(REF);
    expect(isForbiddenDbRef({ projectRef: FORBIDDEN, dbUrl: baseEnv.MUTINYBIM_DB_URL }, [], digests)).toBe(true);
    expect(isForbiddenDbRef({ dbUrl: forbiddenUrl }, [], digests)).toBe(true);
    expect(isForbiddenDbRef({ dbUrl: `postgresql://postgres.${FORBIDDEN}:x@aws-0-us-east-1.pooler.supabase.com:5432/postgres` }, [], digests)).toBe(true);
    expect(isForbiddenDbRef({ projectRef: REF, dbUrl: baseEnv.MUTINYBIM_DB_URL }, [], digests)).toBe(false);
    expect(isForbiddenDbRef({ projectRef: REF, dbUrl: baseEnv.MUTINYBIM_DB_URL })).toBe(false);
  });

  it("requires renewals to fit twice inside the lease", () => {
    expect(() => loadConfig({ ...baseEnv, BIM_AUTHORITY_LEASE_TTL_MS: "6000", BIM_AUTHORITY_LEASE_RENEW_MS: "3000" })).toThrow(/less than half/);
    const config = loadConfig(baseEnv);
    expect(config.leaseTtlMs).toBe(10_000);
    expect(config.leaseRenewMs).toBe(3_000);
  });

  it("gives every process start its own owner, so a restart is a new ownership term", () => {
    const env = { ...baseEnv, FLY_MACHINE_ID: "874792ea5494d8" };
    const a = loadConfig(env);
    const b = loadConfig(env);
    expect(a.owner).not.toBe(b.owner);
    expect(a.owner.startsWith("874792ea5494d8/")).toBe(true);
  });

  it("preloads only an explicit list of served models", () => {
    expect(() => loadConfig({ ...baseEnv, BIM_AUTHORITY_PRELOAD: "all" })).toThrow(/not served/);
    expect(loadConfig({ ...baseEnv, BIM_AUTHORITY_PRELOAD: "demo-b" }).preload).toEqual(["demo-b"]);
  });
});

describe("owner routing", () => {
  const self = "874792ea5494d8";
  const other = "2879170f141438";
  it("serves locally when the lease is free, expired or ours", () => {
    expect(decideRoute({ selfMachine: self, holder: null, alreadyReplayed: false })).toEqual({ kind: "local" });
    expect(decideRoute({ selfMachine: self, holder: { holderMachine: other, live: false }, alreadyReplayed: false })).toEqual({ kind: "local" });
    expect(decideRoute({ selfMachine: self, holder: { holderMachine: self, live: true }, alreadyReplayed: false })).toEqual({ kind: "local" });
  });
  it("replays to the live owner found in the database", () => {
    expect(decideRoute({ selfMachine: self, holder: { holderMachine: other, live: true }, alreadyReplayed: false })).toEqual({ kind: "replay", machine: other });
  });
  it("asks the client to retry instead of replaying twice", () => {
    expect(decideRoute({ selfMachine: self, holder: { holderMachine: other, live: true }, alreadyReplayed: true })).toEqual({ kind: "retry" });
  });
  it("only well-formed machine ids reach a replay header", () => {
    expect(isFlyMachineId(other)).toBe(true);
    expect(isFlyMachineId("instance=x\r\nset-cookie: a")).toBe(false);
  });
});

describe("lease keeper", () => {
  function keeperWith(renew: () => Promise<boolean>) {
    let t = 0;
    const lost: string[] = [];
    const keeper = new LeaseKeeper("m", { renewLease: renew }, 10_000, 3_000, 0, (reason) => lost.push(reason), () => t);
    return { keeper, lost, advance: (ms: number) => (t += ms) };
  }

  it("keeps the model while renewals succeed", async () => {
    const { keeper, lost, advance } = keeperWith(async () => true);
    for (let i = 0; i < 5; i++) {
      advance(3_000);
      await keeper.tick();
    }
    expect(lost).toEqual([]);
    expect(keeper.fresh()).toBe(true);
    expect(keeper.stats.renewals).toBe(5);
  });

  it("gives the model up the moment a renewal is refused", async () => {
    const { keeper, lost, advance } = keeperWith(async () => false);
    advance(3_000);
    await keeper.tick();
    expect(lost).toEqual(["renewal_refused"]);
    expect(keeper.fresh()).toBe(false);
  });

  it("after a pause longer than the lease, gives up before even asking the database", async () => {
    const renew = jest.fn(async () => true);
    const { keeper, lost, advance } = keeperWith(renew);
    advance(25_000); // the process was stopped for 25 s
    expect(keeper.fresh()).toBe(false);
    await keeper.tick();
    expect(lost).toEqual(["renewal_deadline_passed"]);
    expect(renew).not.toHaveBeenCalled();
  });

  it("retries a failed renewal while there is time, then gives up", async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    const { keeper, lost, advance } = keeperWith(async () => {
      throw new Error("database unreachable");
    });
    advance(3_000);
    await keeper.tick();
    expect(lost).toEqual([]);
    advance(4_500); // 7.5 s since the last good renewal: inside the lease but past the safety margin
    await keeper.tick();
    expect(lost).toEqual(["renewal_deadline_passed"]);
  });

  it("counts a renewed lease from when the renewal was sent, not from when its answer arrived", async () => {
    let answer: (ok: boolean) => void = () => undefined;
    const { keeper, lost, advance } = keeperWith(() => new Promise<boolean>((resolve) => (answer = resolve)));
    advance(3_000);
    const renewal = keeper.tick();
    advance(3_000);
    answer(true);
    await renewal;
    expect([lost, keeper.stats.renewals, keeper.stats.maxRenewGapMs]).toEqual([[], 1, 6_000]);
    advance(3_999); // just under 7 s since it was sent
    expect(keeper.fresh()).toBe(true);
    advance(1);
    expect(keeper.fresh()).toBe(false);
  });

  describe("once started", () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.spyOn(console, "error").mockImplementation(() => undefined);
    });
    afterEach(() => jest.useRealTimers());

    /** The lease was asked for `takenMs` ago. `sent` is when each renewal went out, counted from then. */
    function started(takenMs: number, renew: () => Promise<boolean>, { ttlMs = 10_000, checks = true } = {}) {
      const lost: string[] = [];
      const sent: number[] = [];
      const asked = performance.now() - takenMs;
      const store = { renewLease: () => (sent.push(Math.round(performance.now() - asked)), renew()) };
      const keeper = new LeaseKeeper("m", store, ttlMs, 3_000, asked, (reason) => lost.push(reason), undefined, () => checks);
      const ready = keeper.start();
      return { keeper, lost, sent, ready };
    }
    const unanswered = () => new Promise<boolean>(() => undefined);

    it.each([[0, 10_000, [3_000, 6_000]], [2_500, 8_000, [3_000, 6_000]], [4_000, 10_000, [4_000, 7_000]], [7_500, 10_000, [7_500]]])(
      "a lease that took %i ms to get, of %i ms, is renewed in time and kept", async (takenMs, ttlMs, expected) => {
        const { keeper, lost, sent, ready } = started(takenMs, async () => true, { ttlMs });
        await ready;
        expect(keeper.fresh()).toBe(true);
        await jest.advanceTimersByTimeAsync(7_000 - takenMs > 0 ? 7_000 - takenMs : 0);
        expect([sent, lost, keeper.fresh()]).toEqual([expected, [], true]);
        keeper.stop();
      });

    it("retries after one failed first renewal", async () => {
      const renew = jest.fn(async () => true).mockRejectedValueOnce(new Error("database unreachable"));
      const { keeper, lost, sent } = started(2_500, renew);
      await jest.advanceTimersByTimeAsync(3_500);
      expect([sent, lost, keeper.fresh()]).toEqual([[3_000, 6_000], [], true]);
      keeper.stop();
    });

    it.each([
      ["refused", 4_000, async () => false, "renewal_refused"],
      ["failed past the deadline", 7_500, () => Promise.reject(new Error("database unreachable")), "renewal_deadline_passed"],
    ])("gives up, and stops its timer, when a first renewal already due is %s", async (_name, takenMs, renew, reason) => {
      const { keeper, lost, sent, ready } = started(takenMs, renew);
      await ready;
      expect([lost, keeper.fresh(), jest.getTimerCount()]).toEqual([[reason], false, 0]);
      await jest.advanceTimersByTimeAsync(20_000);
      expect([sent.length, lost.length]).toEqual([1, 1]);
    });

    it("with a drill's checks off, a slow lease is neither renewed nor given up", async () => {
      const { keeper, lost, sent, ready } = started(7_500, async () => true, { checks: false });
      await ready;
      await jest.advanceTimersByTimeAsync(20_000);
      expect([sent, lost, keeper.fresh()]).toEqual([[], [], true]);
      keeper.stop();
    });

    /** Opens one model, its lease asked for `takenMs` ago, then loads it with `load`. */
    function opener(takenMs: number, renew: () => Promise<boolean>, release: () => Promise<boolean>, load: () => Promise<string>) {
      const creating = new Map<string, Promise<string>>();
      const undo = jest.fn();
      const open = () => openOnce(creating, "m", 3_000, async (opening) => {
        opening.store = { releaseLease: release };
        const keeper = new LeaseKeeper("m", { renewLease: renew }, 10_000, 3_000, performance.now() - takenMs, (reason) => opening.lost(new Error(reason)));
        opening.keeper = keeper;
        await keeper.start();
        const model = keeper.holds() ? await load() : "";
        if (!keeper.holds()) throw new Error("given up");
        return model;
      }, undo).catch((err: Error) => err.message);
      return { creating, undo, open };
    }

    it.each([[0, 9_000], [5_000, 3_000]])("a lease that took %i ms, lost while opening, answers everyone at once, and the next open waits for that one to end", async (takenMs, lostAfter) => {
      let finish: (model: string) => void = () => undefined;
      const load = jest.fn(() => new Promise<string>((resolve) => (finish = resolve)));
      const release = jest.fn(unanswered);
      const { creating, undo, open } = opener(takenMs, unanswered, release, load);
      const first = open();
      await jest.advanceTimersByTimeAsync(lostAfter);
      expect([await first, await open()]).toEqual(["renewal_deadline_passed", "renewal_deadline_passed"]);
      expect([load.mock.calls.length, release.mock.calls.length]).toEqual(takenMs === 0 ? [1, 0] : [0, 1]); // still loading, or never began to
      finish("too late");
      await jest.advanceTimersByTimeAsync(3_000); // the release is never answered either
      expect([creating.size, undo.mock.calls.length, jest.getTimerCount()]).toEqual([0, 1, 0]);
      void open();
      expect(creating.size).toBe(1);
    });

    it("a delayed release cannot cancel a retry from the same authority process", async () => {
      // acquire_model_lease keeps the generation for an unexpired lease of the same owner.
      const creating = new Map<string, Promise<string>>();
      let held: string | null = null;
      let release: () => void = () => undefined;
      const attempt = (fail: boolean) => openOnce(creating, "m", 3_000, async (opening) => {
        const owner = `machine/boot/${opening.leaseId}`;
        if (held && held !== owner) throw new Error("still held");
        held = owner;
        if (fail) {
          opening.store = { releaseLease: () => new Promise<boolean>((resolve) => {
            release = () => {
              const mine = held === owner;
              if (mine) held = null;
              resolve(mine);
            };
          }) };
          throw new Error("bad row");
        }
        return owner;
      }, () => undefined);
      const first = expect(attempt(true)).rejects.toThrow("bad row");
      await jest.advanceTimersByTimeAsync(3_000);
      await first;
      expect(creating.size).toBe(0);
      // Fail closed while the old request is outstanding. It may end only the failed open.
      await expect(attempt(false)).rejects.toThrow("still held");
      release();
      const next = await attempt(false);
      expect(held).toBe(next);
      expect(jest.getTimerCount()).toBe(0);
    });

    it("a late renewal answer cannot put a released term back on the old store", async () => {
      const expires = new Date(Date.now() + 10_000);
      let finish: () => void = () => undefined;
      const sql = (async (strings: TemplateStringsArray) => {
        const query = strings.join("?");
        if (query.includes("acquire_model_lease")) return [{ acquired: true, generation: "1", expires_at: expires }];
        if (query.includes("renew_model_lease")) {
          await new Promise<void>((resolve) => { finish = resolve; });
          return [{ expires_at: expires }];
        }
        if (query.includes("release_model_lease")) return [{ released: true }];
        if (query.includes("information_schema.columns")) return [];
        throw new Error("unexpected query");
      }) as unknown as Sql;
      const store = new PostgresCommitStore(sql, { modelId: "m", owner: "machine/boot/a", ownerMachine: null, leaseTtlMs: 10_000 });
      expect(await store.acquireLease()).toBe(1);
      const pending = store.renewLease();
      expect(await store.releaseLease()).toBe(true);
      finish();
      expect(await pending).toBe(false);
      expect(store.leaseTerm()).toBeNull();
      expect(await store.releaseLease()).toBe(false);
    });

    it("an open that fails for another reason releases, then answers, and leaves no timer or renewal behind", async () => {
      const renew = jest.fn(async () => true);
      const release = jest.fn(async () => true);
      const { creating, undo, open } = opener(0, renew, release, () => Promise.reject(new Error("bad row")));
      expect(await open()).toBe("bad row");
      expect([release.mock.calls.length, undo.mock.calls.length, creating.size, jest.getTimerCount()]).toEqual([1, 1, 0, 0]);
      await jest.advanceTimersByTimeAsync(20_000);
      expect(renew).not.toHaveBeenCalled();
    });
  });
});
