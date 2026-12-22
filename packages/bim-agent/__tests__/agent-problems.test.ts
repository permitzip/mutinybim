/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
//
// Problems the LLM cannot fix: a core tool that keeps failing the same way, an AI endpoint that cannot be reached.
// The run stops, lists them (deduplicated, bounded, keys cut out) and ends its summary with one plain line.

import path from "node:path";
import { LlmError } from "@permitzip/bim-ai";
import { startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";
import { agentAiClient, askPerson, problemNote, redactSecrets, runAgent, startLocalAgent, type AgentTools, type LocalAgent } from "../src";
import { ProblemList } from "../src/problems";
import { LEVEL_SCRIPT, RECORDED_ENDPOINT, recordedReplies, resolveSecret, ROUTES, type Turn } from "./recorded";

jest.setTimeout(180_000);

const REPO = path.resolve(__dirname, "../../..");
const MODEL = "agent-test";
// Build a synthetic marker at runtime. Do not store anything resembling a live credential.
const FAKE_KEY = `sk-${"x".repeat(20)}`;

let server: LocalModelServer;
let agent: LocalAgent;

beforeEach(async () => {
  server = startInMemoryModelServer();
  await server.seed(starterModel(MODEL));
  agent = await startLocalAgent({ server, repoRoot: REPO, approval: () => askPerson(async () => "yes"), runId: "run-problems", agentName: "test agent" });
});

afterEach(async () => {
  await agent.close();
  await server.close();
});

/** The real core tools, except `name`, which answers each call with the next of `errors` (null: the real answer). */
function failing(name: string, errors: readonly (string | null)[]): AgentTools {
  const queue = [...errors];
  return {
    ...agent.tools,
    async call(tool, args, meta) {
      if (tool === name && queue.length) {
        const error = queue.shift();
        if (error !== null && error !== undefined) return { body: { message: error }, text: error, isError: true };
      }
      return agent.tools.call(tool, args, meta);
    },
  };
}

async function run(turns: readonly Turn[], tools: AgentTools) {
  const replies = recordedReplies(turns);
  const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, agent.state);
  const result = await runAgent({ task: "Add a level called Level 2 at 3.5 m.", modelId: MODEL, ai, tools, state: agent.state });
  return { result, replies };
}

const check: Turn = { tool: "bim_check_output", args: { script: { source: LEVEL_SCRIPT } } };

describe("problems the agent cannot fix", () => {
  it("stops when a core tool fails the same way three times, and says so with no key in it", async () => {
    const error = `The script runner is not reachable (connection refused; api_key=${FAKE_KEY}).`;
    const turns: Turn[] = [{ text: "I will check a level script." }, check, check, check, check, check, { text: "Done." }];
    const { result, replies } = await run(turns, failing("bim_check_output", [error, error, error, error, error]));

    expect(result).toMatchObject({ status: "stopped", reason: "problem", steps: 4 });
    expect(replies.sent).toHaveLength(4);
    expect(result.toolCalls.map((c) => [c.name, c.ok])).toEqual([["bim_check_output", false], ["bim_check_output", false], ["bim_check_output", false]]);
    expect(result.problems).toEqual([{ kind: "tool", what: expect.stringContaining("bim_check_output failed 3 times in a row with the same error") }]);
    expect(result.message).toMatch(/\n\nThe agent hit a problem: bim_check_output failed 3 times in a row with the same error \(The script runner is not reachable.*\)\.$/);
    expect(JSON.stringify(result.problems) + result.message).not.toContain(FAKE_KEY);
    expect(result.message).toContain("api_key=[redacted]");
  });

  it("calls a failing kit reference a reference problem", async () => {
    const lookup: Turn = { tool: "bim_script_reference", args: { search: "level" } };
    const error = "The kit reference is not built here: no examples index.";
    const { result } = await run([{ text: "Plan." }, lookup, lookup, lookup, { text: "Done." }], failing("bim_script_reference", [error, error, error]));
    expect(result).toMatchObject({ status: "stopped", reason: "problem" });
    expect(result.problems).toEqual([{ kind: "reference", what: expect.stringContaining("no examples index") }]);
  });

  it("keeps going when the errors differ, or a success comes between them: the LLM is fixing its script", async () => {
    const turns: Turn[] = [{ text: "Plan." }, check, check, check, check, check, { text: "Checked it." }];
    const { result } = await run(turns, failing("bim_check_output", ["first", "second", "third", null, "first"]));
    expect(result).toMatchObject({ status: "done", reason: "finished", message: "Checked it.", problems: [] });
  });

  it("tells the person when the AI cannot be reached, with the vendor's words and no key", async () => {
    const replies = recordedReplies([]);
    const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, agent.state);
    jest.spyOn(ai, "complete").mockRejectedValue(new LlmError("network", `connect ECONNREFUSED https://llm.example/v1?key=${FAKE_KEY}`));
    const result = await runAgent({ task: "Add a level.", modelId: MODEL, ai, tools: agent.tools, state: agent.state });
    expect(result).toMatchObject({ status: "failed", reason: "error", steps: 1 });
    expect(result.problems).toEqual([{ kind: "model", what: expect.stringContaining("Could not reach the AI vendor") }]);
    expect(result.message).toMatch(/^The AI call failed\.\n\nThe agent hit a problem: the AI could not answer \(Could not reach the AI vendor/);
    expect(result.message).not.toContain(FAKE_KEY);
  });
});

describe("the problem list", () => {
  it("deduplicates, bounds the list and each entry, and cuts out keys and tokens", () => {
    const list = new ProblemList();
    list.add("tool", "same thing");
    list.add("tool", "same   thing");
    expect(list.items).toHaveLength(1);
    for (let i = 0; i < 10; i++) list.add("model", `problem ${i}`);
    expect(list.items).toHaveLength(5);
    const long = new ProblemList();
    long.add("tool", "x ".repeat(500));
    expect(long.items[0]!.what.length).toBeLessThanOrEqual(240);

    expect(redactSecrets("Authorization: Bearer abcdefgh12345678")).not.toContain("abcdefgh12345678");
    expect(redactSecrets(`token=${"a1".repeat(8)} and ghp_${"Z".repeat(20)}`)).toBe("token=[redacted] and [redacted]");
    expect(redactSecrets("the wall is 3.5 m tall")).toBe("the wall is 3.5 m tall");
    expect(problemNote([])).toBe("");
    expect(problemNote([{ kind: "tool", what: "a." }, { kind: "model", what: "b" }])).toBe("The agent hit a problem: a; b.");
  });
});
