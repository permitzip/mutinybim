/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { onTimedWork } from "@permitzip/bim-kernel";
import { AgentSession, agentActor } from "@permitzip/bim-sync";
import { localCaller, localModelAccess, startInMemoryModelServer, starterModel, type LocalModelServer } from "../src/local";

const args = { project_id: "local", model_id: "demo" };

beforeAll(() => installFirstPartyAddOns());

test("script and add-on sessions get fresh models without writing either welcome as text", async () => {
  const server = startInMemoryModelServer();
  const options = { server, person: "sam", runId: "one" };
  const work: string[] = [];
  const stop = onTimedWork(({ what }) => work.push(what));
  try {
    await server.seed(starterModel("demo"));
    const caller = await localCaller(options)({}, "local", true);
    const session = await caller.open("demo", undefined);
    try {
      expect(session.revision()).toBe(0);
      const result = await session.edit(
        { type: "create_level", levelId: "upper", name: "Upper", elevationMm: 4000 },
        { idempotencyKey: "upper-level" },
      );
      expect(result).toMatchObject({ status: "saved", revision: 1 });
    } finally {
      session.close();
    }
    await localModelAccess(options).withModel({}, args, async (fresh) => {
      expect(fresh.revision()).toBe(1);
      expect(fresh.model().elements.upper).toMatchObject({ name: "Upper" });
    });
    expect(work).not.toContain("write a whole model");
    expect(work.filter(what => what === "hand over a whole model")).toHaveLength(2);
  } finally {
    stop();
    await server.close();
  }
});

test("a host that authorizes each hello keeps its wire policy and can refuse the next session", async () => {
  let allowed = true;
  const server = startInMemoryModelServer({
    authorize: async () => allowed
      ? { ok: true, principal: { actorId: "*", canWrite: false, privateNotesHidden: true } }
      : { ok: false, reason: "Access ended" },
  });
  const work: string[] = [];
  const stop = onTimedWork(({ what }) => work.push(what));
  try {
    await server.seed(starterModel("demo"));
    const models = localModelAccess({ server, person: "sam", runId: "two" });
    const read = () => models.withModel({}, args, async session => session.revision());
    await expect(read()).resolves.toBe(0);
    allowed = false;
    await expect(read()).rejects.toThrow("Access ended");
    expect(work).toContain("write a whole model");
    expect(work).not.toContain("hand over a whole model");
  } finally {
    stop();
    await server.close();
  }
});

// The local demo serves Main to a host app asking for an unknown project ID.
// Simulate the same fallback without changing the hello the caller sent.
async function demoFallback(wire: boolean) {
  const inner = startInMemoryModelServer();
  await inner.seed(starterModel("blank-demo"));
  await inner.seed(starterModel("new-copy"));
  const server: LocalModelServer = {
    ...inner,
    models: () => ["blank-demo"],
    socketFactory(url, handlers) {
      const target = new URL(url);
      if (target.searchParams.get("model") === "no-access-test-fiber") target.searchParams.set("model", "blank-demo");
      const { onWelcome: _onWelcome, ...transport } = handlers;
      return inner.socketFactory(target.toString(), wire ? transport : handlers);
    },
  };
  return { server, person: "sam", runId: "identity", partGeometry: jest.fn(async () => undefined) };
}

const wrong = { project_id: "local", model_id: "no-access-test-fiber" };
const denial = { code: "denied", message: "No such model" };

describe.each([false, true])("local MCP model identity (wire %s)", wire => {
  test("rejects a fallback before whole, area, and named-branch reads", async () => {
    const options = await demoFallback(wire);
    try {
      const models = localModelAccess(options);
      const work = jest.fn(async () => "read");
      await expect(models.withModel({}, wrong, work)).rejects.toMatchObject(denial);
      await expect(models.withArea({}, { ...wrong, level: "Level 1" }, work)).rejects.toMatchObject(denial);
      await expect(models.withModel({}, { ...wrong, branch: "Design" }, work)).rejects.toMatchObject(denial);
      expect(options.partGeometry).not.toHaveBeenCalled();
      expect(work).not.toHaveBeenCalled();
    } finally { await options.server.close(); }
  });

  test("rejects a fallback before building an edit or opening an add-on session", async () => {
    const options = await demoFallback(wire);
    try {
      const build = jest.fn(() => ({ ok: false as const, message: "Should not build" }));
      const edit = await localModelAccess(options).edit("identity-test", {}, wrong, {}, build);
      expect(build).not.toHaveBeenCalled();
      expect(edit).toMatchObject({ isError: true });
      expect(JSON.stringify(edit)).toContain("No such model");
      expect(JSON.stringify(edit)).not.toContain("blank-demo");
      const caller = await localCaller(options)({}, "local", true);
      await expect(caller.open(wrong.model_id, undefined).then(session => session.close())).rejects.toMatchObject(denial);
      expect(options.partGeometry).not.toHaveBeenCalled();
      expect((await options.server.head("blank-demo"))?.revision).toBe(0);
    } finally { await options.server.close(); }
  });

  test("an exact new copy is reachable and a host outside MCP can still use a project alias", async () => {
    const options = await demoFallback(wire);
    const { server } = options;
    try {
      const alias = await AgentSession.open({
        url: server.url, token: "local", socketFactory: server.socketFactory,
        actor: agentActor("sam", "host", "Host"), modelId: wrong.model_id,
      });
      try { expect(alias.model().modelId).toBe("blank-demo"); } finally { alias.close(); }
      for (const model_id of ["blank-demo", "new-copy"]) {
        const id = await localModelAccess(options).withModel({}, { ...args, model_id }, async session => session.model().modelId);
        expect(id).toBe(model_id);
      }
    } finally { await server.close(); }
  });
});

test("a second welcome cannot redirect a local tool session", async () => {
  const options = await demoFallback(false);
  const original = options.server;
  let redirect: (() => void) | undefined;
  const server: LocalModelServer = {
    ...original,
    socketFactory(url, handlers) {
      return original.socketFactory(url, {
        ...handlers,
        onWelcome(welcome) {
          redirect = () => handlers.onWelcome?.({ ...welcome, model: { ...welcome.model, modelId: "redirected" } });
          handlers.onWelcome?.(welcome);
        },
      });
    },
  };
  try {
    await localModelAccess({ ...options, server }).withModel({}, { ...args, model_id: "blank-demo" }, async session => {
      session.requireOpen();
      expect(redirect).toBeDefined();
      redirect?.();
      expect(session.model().modelId).toBe("blank-demo");
      expect(() => session.requireOpen()).toThrow(/closed/i);
      await expect(session.edit(
        { type: "create_level", levelId: "upper", name: "Upper", elevationMm: 4000 },
        { idempotencyKey: "no-redirect" },
      )).rejects.toMatchObject({ code: "closed" });
    });
    expect((await server.head("blank-demo"))?.revision).toBe(0);
  } finally { await server.close(); }
});
