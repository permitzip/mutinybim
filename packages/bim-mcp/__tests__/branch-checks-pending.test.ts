/**
 * @jest-environment node
 *
 * The automated checks of a branch that brings a whole building take minutes,
 * longer than an MCP client waits for a tool call. A run that waits for them
 * answers "pending", the checks go on, and the same call reads the one run.
 */
import type { ToolResult } from "../src";
import { createApplyLedger, duringBranchChecks, pinRunFreshness } from "../src/scripts/apply-ledger";

const ANSWER_MS = 50;
const text = (value: unknown): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const body = async (answer: Promise<ToolResult>) => JSON.parse(((await answer).content[0] as { text: string }).text) as Record<string, unknown>;

/** A run that plans a proposal of the branch at `head()`, with checks that end when told to. */
function proposal(head: () => number) {
  const ledger = createApplyLedger({ tool: "bim_run_script", answerMs: ANSWER_MS });
  const checks: ((result: ToolResult) => void)[] = [];
  const work = jest.fn(async () => {
    const planned = head();
    const result = await duringBranchChecks(() => new Promise<ToolResult>((done) => checks.push(done)));
    pinRunFreshness(async (reader) => reader === "reader" && head() === planned);
    return result;
  });
  const send = () => body(ledger.answer({ key: "propose", callerId: "owner", modelId: "demo", extra: "reader", work, stillAllowed: async () => true }));
  return { checks, work, send, settle: () => new Promise((next) => setTimeout(next, 5)) };
}

describe("a run that waits for a branch's checks", () => {
  it("answers pending in its own words, and the same call reads the one run, once", async () => {
    const { checks, work, send, settle } = proposal(() => 7);
    const pending = await send();
    expect(pending).toMatchObject({ status: "pending", waiting_for: "branch_checks", run_id: expect.stringMatching(/^run_/), model_id: "demo" });
    expect(pending.message).toContain("automated checks of the branch are still running");
    expect(pending.next).toContain("exactly the same arguments");
    expect(pending.next).not.toMatch(/render|print/);
    expect(pending).not.toHaveProperty("apply_with");
    const joined = send();
    checks[0]!(text({ status: "previewed", proposal: { branch_head: 7 } }));
    expect(await joined).toMatchObject({ status: "previewed", run_id: pending.run_id });
    await settle();
    expect(work).toHaveBeenCalledTimes(1);
    void send();
    await settle();
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("reads an ending back only while the branch is where it was planned", async () => {
    let head = 7;
    const { checks, work, send, settle } = proposal(() => head);
    expect(await send()).toMatchObject({ status: "pending" });
    checks[0]!(text({ status: "previewed", proposal: { branch_head: 7 } }));
    await settle();
    head = 8;
    expect(await send()).toMatchObject({ status: "pending" });
    expect(work).toHaveBeenCalledTimes(2);
    checks[1]!(text({ status: "previewed", proposal: { branch_head: 8 } }));
    await settle();
    expect(await send()).toMatchObject({ status: "previewed", proposal: { branch_head: 8 } });
    expect(work).toHaveBeenCalledTimes(2);
  });
});
