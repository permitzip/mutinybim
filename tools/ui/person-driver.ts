// SPDX-License-Identifier: Apache-2.0
//
// First slice of permitzip/mutinybim#3530: a person drives the screen loop
// through the same actions, policy and trace as an agent, read-only.
//
// Screen tasks need a known-good solve, policy rules need trying by hand, and
// when an agent fails we want to know whether a person could do the same step
// through the same surface. This module is that surface for a person:
//
// - The person sees what an agent would see: the view's one-use token, the
//   screenshot's sha384 digest (and the file, when the session keeps
//   screenshots) and the numbered controls of the accessibility tree.
// - They pick an action from the policy's own list (`ScreenActionKind`). Every
//   pick goes through `evaluateScreenPolicy` before anything happens, with the
//   page host read where page script cannot fake it. The person gets no extra
//   rights: the session manifest must be `read-only`, so look, read and wait
//   are the only actions that can pass, and click, type, key and scroll come
//   back refused with the policy's own reason, as they would for an agent.
// - Every step, allowed or refused, goes into the normal trace
//   (`trace-store.ts`). The session takes only a writer opened with
//   `actor: "person"`, whose header and lines all carry the marker, and the
//   writer drops an `actor` field from any other caller, so person steps and
//   agent steps never share a file and an agent cannot pass as a person.
// - Nothing typed by the person and no page text reaches the trace: a word
//   that is not an action is written as `unrecognised`, control names are shown
//   in the terminal only, and the tree is summarised as counts, never stored.
// - The prompt reads and writes only the streams it is given and opens no
//   listener. Page text is shown with terminal control characters removed.
//
// It names no DevTools method and drives nothing itself: the caller supplies a
// `PersonScreen` (a live one would wrap `cdp-browser-driver.ts`). Click and
// type for a person, and the live wiring, come in later slices.

import path from "node:path";
import { createInterface } from "node:readline";
import { type Readable, type Writable } from "node:stream";
import {
  ACTIONABLE_AX_ROLES,
  parseAccessibilityTree,
  type AxTreeSnapshot,
} from "@permitzip/bim-editor/editor/accessibility/ax-tree-checker";
import { type Evidence } from "./fail-closed-evidence";
import {
  INPUT_ACTIONS,
  READ_ONLY_ALLOWED_ACTIONS,
  evaluateScreenPolicy,
  policyManifestSchema,
  type PolicyManifest,
  type ScreenAction,
  type ScreenActionKind,
  type TargetFacts,
} from "./policy-replay";
import {
  TRACE_BLOBS_DIRNAME,
  TRACE_SCREENSHOTS_DIRNAME,
  type TraceStoreWriter,
} from "./trace-store";

// ---------------------------------------------------------------------------
// 1. What the person driver needs from a screen, and what it shows
// ---------------------------------------------------------------------------

/** One look from the screen: the same three things an agent's look returns. */
export interface PersonLook {
  /** The driver's one-use view token for this look. */
  readonly viewToken: string;
  /** PNG bytes. Digested always; written to disk only when the trace keeps screenshots. */
  readonly screenshot: Uint8Array;
  /** A CDP `Accessibility.getFullAXTree` snapshot. Checked here, because it comes from outside. */
  readonly tree: unknown;
}

export interface PersonScreen {
  /** The page's `host:port`, read where page script cannot fake it. Anything but `known` is refused by the policy. */
  pageHost(): Promise<Evidence<string>>;
  look(): Promise<PersonLook>;
}

/** One control the person can name by number. The name is page text: it is shown, never traced. */
export interface NumberedControl {
  readonly n: number;
  readonly role: string;
  /** `null` when the control has no accessible name. */
  readonly name: string | null;
}

export interface PersonView {
  readonly step: number;
  readonly viewToken: string;
  readonly screenshotDigest: string;
  /** Where the screenshot was kept, or `null` when the trace keeps digests only. */
  readonly screenshotFile: string | null;
  readonly treeNodes: number;
  readonly controls: readonly NumberedControl[];
  /** Why the list may be missing controls, when it may be. */
  readonly controlsCut: string | null;
}

export interface PersonAllowed {
  readonly ok: true;
  readonly step: number;
  readonly action: "look" | "read" | "wait";
  /** The view the step showed: the new look, or the last one for read. `null` for wait before any look. */
  readonly view: PersonView | null;
}

/** A refusal in the policy decision's own shape. */
export interface PersonRefused {
  readonly ok: false;
  readonly step: number;
  readonly action: ScreenActionKind | "unrecognised";
  readonly reason: string;
  readonly ruleId: string;
}

export type PersonStep = PersonAllowed | PersonRefused;

export type PersonDriverErrorCode = "bad_manifest" | "not_read_only" | "trace_not_person";

export class PersonDriverError extends Error {
  constructor(readonly code: PersonDriverErrorCode, message: string) {
    super(message);
    this.name = "PersonDriverError";
  }
}

export const MAX_LISTED_CONTROLS = 200;
const MAX_NAME_CHARS = 80;

/** Every action an agent can name, in the policy's order. The person picks from the same list. */
export const PERSON_ACTION_LIST: readonly ScreenActionKind[] = [...READ_ONLY_ALLOWED_ACTIONS, ...INPUT_ACTIONS];

const isActionKind = (word: string): word is ScreenActionKind =>
  READ_ONLY_ALLOWED_ACTIONS.has(word as ScreenActionKind) || INPUT_ACTIONS.has(word as ScreenActionKind);

// ---------------------------------------------------------------------------
// 2. Pure helpers: terminal-safe text and numbered controls
// ---------------------------------------------------------------------------

/** Page text is shown in a terminal: control characters (escape sequences among them) are dropped first. */
export function terminalSafe(text: string, max = MAX_NAME_CHARS): string {
  const flat = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/**
 * The actionable controls of a look, numbered from 1 in tree order, using the same role list as the editor's
 * agent-readiness checker. Ignored nodes are skipped. A truncated tree says so: its list may be missing controls.
 */
export function numberedControls(tree: AxTreeSnapshot): { readonly controls: NumberedControl[]; readonly cut: string | null } {
  const controls: NumberedControl[] = [];
  let more = false;
  for (const node of tree.nodes) {
    if (node.ignored === true) continue;
    const role = node.role?.value;
    if (typeof role !== "string" || !ACTIONABLE_AX_ROLES.has(role.toLowerCase())) continue;
    if (controls.length >= MAX_LISTED_CONTROLS) {
      more = true;
      break;
    }
    const name = node.name?.value;
    const shown = typeof name === "string" ? terminalSafe(name) : "";
    controls.push({ n: controls.length + 1, role: role.toLowerCase(), name: shown === "" ? null : shown });
  }
  const cut = more
    ? `only the first ${MAX_LISTED_CONTROLS} controls are listed`
    : tree.truncated === true
      ? "the accessibility tree was cut short; more controls may exist"
      : null;
  return { controls, cut };
}

// ---------------------------------------------------------------------------
// 3. The session: one policy check per pick, one trace line per step
// ---------------------------------------------------------------------------

export class PersonSession {
  private readonly manifest: PolicyManifest;
  private steps = 0;
  private lastActivityMs: number | undefined;
  private view: PersonView | null = null;
  private stopped = false;

  constructor(
    manifest: unknown,
    private readonly trace: TraceStoreWriter,
    private readonly screen: PersonScreen,
    private readonly now: () => number = Date.now,
  ) {
    const parsed = policyManifestSchema.safeParse(manifest);
    if (!parsed.success) {
      throw new PersonDriverError("bad_manifest", "the session manifest is not a valid screen policy manifest");
    }
    if (parsed.data.mode !== "read-only") {
      throw new PersonDriverError("not_read_only", `the person driver runs only in read-only mode, not "${parsed.data.mode}"`);
    }
    // A person's steps go only into a person's trace, so the two kinds are never mixed in one file.
    if (trace.actor !== "person") {
      throw new PersonDriverError("trace_not_person", 'the person driver writes only to a trace opened with actor "person"');
    }
    this.manifest = parsed.data;
  }

  /** The last view the person saw, if any. */
  get current(): PersonView | null {
    return this.view;
  }

  /** True once the trace has stopped recording; every later step is refused. */
  get traceStopped(): boolean {
    return this.stopped;
  }

  /**
   * One step, chosen by the person: the word they typed. The policy decides, exactly as it would for an agent.
   * This slice names no control, so look, read and wait claim nothing about one, and an input action has no
   * evidence about its target and is refused before the mode is even considered.
   */
  async step(word: string): Promise<PersonStep> {
    const step = this.steps + 1;
    this.steps = step;
    const kind = isActionKind(word) ? word : null;
    if (this.stopped) return this.refusedUntraced(step, kind, "trace_stopped", "trace.stopped");

    const host = await this.screen.pageHost();
    // Read the clock after the host check, so a session that expires or goes idle while it runs is refused.
    const nowMs = this.now();
    const input = kind !== null && INPUT_ACTIONS.has(kind);
    const facts: TargetFacts = {
      approvalMarker: input ? "unknown" : "known_outside",
      protectedField: input ? "unknown" : "known_safe",
      host: host.state === "known" ? host.value : undefined,
      surface: "browser",
    };
    // A word that is not an action still goes to the policy, whose own `unknown_action` rule refuses it.
    const action = { kind: word, surface: "browser", stepCount: step, actionCount: 0, lastActivityMs: this.lastActivityMs } as unknown as ScreenAction;
    const decision = evaluateScreenPolicy(this.manifest, action, facts, nowMs);
    if (decision.outcome !== "allow") return this.refused(step, kind, decision.reason, decision.ruleId);
    this.lastActivityMs = nowMs;

    if (kind === "look") return this.look(step);
    if (kind === "read") {
      const view = this.view;
      if (!view) return this.refused(step, "read", "evidence_unknown", "person.look_first");
      return this.allowed(step, "read", view, { viewId: view.viewToken, extra: { controls: view.controls.length, controlsComplete: view.controlsCut === null } });
    }
    return this.allowed(step, "wait", this.view, {});
  }

  private async look(step: number): Promise<PersonStep> {
    let look: PersonLook;
    try {
      look = await this.screen.look();
    } catch {
      return this.refused(step, "look", "evidence_unknown", "person.look_failed");
    }
    const parsedTree = parseAccessibilityTree(look.tree);
    if (!parsedTree.ok || !(look.screenshot instanceof Uint8Array) || typeof look.viewToken !== "string" || look.viewToken === "") {
      return this.refused(step, "look", "evidence_unknown", "person.look_invalid");
    }
    const { controls, cut } = numberedControls(parsedTree.tree);
    const outcome = this.trace.recordStep({
      step,
      action: "look",
      viewId: look.viewToken,
      result: "allowed",
      afterScreenshot: look.screenshot,
      extra: { ruleId: "policy.allow", treeNodes: parsedTree.tree.nodes.length, controls: controls.length, controlsComplete: cut === null },
    });
    const line = outcome.line;
    if (!outcome.recorded || !line || !("afterScreenshotDigest" in line) || typeof line.afterScreenshotDigest !== "string") {
      this.stopped = this.stopped || outcome.stopped;
      return { ok: false, step, action: "look", reason: outcome.stopped ? "trace_stopped" : "evidence_unknown", ruleId: "trace.record" };
    }
    const digest = line.afterScreenshotDigest;
    const view: PersonView = {
      step,
      viewToken: look.viewToken,
      screenshotDigest: digest,
      screenshotFile: this.trace.screenshotsOptIn
        ? path.join(this.trace.traceDir, TRACE_BLOBS_DIRNAME, TRACE_SCREENSHOTS_DIRNAME, `${digest.slice("sha384:".length)}.png`)
        : null,
      treeNodes: parsedTree.tree.nodes.length,
      controls,
      controlsCut: cut,
    };
    this.view = view;
    return { ok: true, step, action: "look", view };
  }

  private allowed(
    step: number,
    action: "read" | "wait",
    view: PersonView | null,
    fields: { readonly viewId?: string; readonly extra?: Readonly<Record<string, unknown>> },
  ): PersonStep {
    const outcome = this.trace.recordStep({ step, action, result: "allowed", ...fields, extra: { ruleId: "policy.allow", ...fields.extra } });
    if (!outcome.recorded) {
      this.stopped = this.stopped || outcome.stopped;
      return { ok: false, step, action, reason: outcome.stopped ? "trace_stopped" : "evidence_unknown", ruleId: "trace.record" };
    }
    return { ok: true, step, action, view };
  }

  private refused(step: number, kind: ScreenActionKind | null, reason: string, ruleId: string): PersonRefused {
    // Only a name on the list is written; anything else the person typed stays out of the trace.
    const action = kind ?? "unrecognised";
    const outcome = this.trace.recordStep({ step, action, result: "refused", refusalCode: reason, extra: { ruleId } });
    if (outcome.stopped) this.stopped = true;
    return { ok: false, step, action, reason, ruleId };
  }

  private refusedUntraced(step: number, kind: ScreenActionKind | null, reason: string, ruleId: string): PersonRefused {
    return { ok: false, step, action: kind ?? "unrecognised", reason, ruleId };
  }
}

// ---------------------------------------------------------------------------
// 4. The terminal prompt
// ---------------------------------------------------------------------------

export type PersonCommand =
  | { readonly kind: "action"; readonly action: string; readonly extra: boolean }
  | { readonly kind: "help" }
  | { readonly kind: "quit" }
  | { readonly kind: "empty" };

/**
 * One line from the person. The first word is the action, passed to the policy exactly as typed, so the person
 * hears the same refusal an agent would. Actions take no arguments in this slice.
 */
export function parsePersonLine(line: string): PersonCommand {
  const words = line.trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (first === undefined) return { kind: "empty" };
  if (first === "help" || first === "?") return { kind: "help" };
  if (first === "quit" || first === "exit") return { kind: "quit" };
  return { kind: "action", action: first, extra: words.length > 1 };
}

export function personHelpText(): string {
  const rows = PERSON_ACTION_LIST.map(
    (name) => `  ${name.padEnd(7)}${READ_ONLY_ALLOWED_ACTIONS.has(name) ? "allowed" : "refused in read-only mode"}`,
  );
  return [
    "Pick an action from the same list an agent gets. The policy checks every one.",
    ...rows,
    "  look takes a screenshot and numbers the view's controls; read lists the controls of the last look.",
    "  help shows this; quit ends the session.",
  ].join("\n");
}

export function personStepText(step: PersonStep): string {
  if (!step.ok) return `refused: ${step.reason} (${step.ruleId})`;
  const view = step.view;
  if (step.action === "wait") return "waited";
  if (!view) return `${step.action}: nothing seen yet`;
  if (step.action === "look") {
    return [
      `look: ${view.viewToken}`,
      `  screenshot ${view.screenshotDigest.slice(0, 23)}…, ${view.screenshotFile ? `kept at ${view.screenshotFile}` : "not kept (digest only)"}`,
      `  ${view.controls.length} control(s) in ${view.treeNodes} node(s); type "read" to list them${view.controlsCut ? ` (${view.controlsCut})` : ""}`,
    ].join("\n");
  }
  const rows = view.controls.map((control) => `  ${String(control.n).padStart(3)} ${control.role.padEnd(12)} ${control.name ?? "(no name)"}`);
  return [`controls in ${view.viewToken}:`, ...(rows.length > 0 ? rows : ["  none"]), ...(view.controlsCut ? [`  ${view.controlsCut}`] : [])].join("\n");
}

export type PersonPromptEnding = "quit" | "ended" | "trace_stopped";

/**
 * The terminal prompt. Reads one action per line until quit, the end of input, an abort or a stopped trace.
 * It reads only the streams it is given and opens no listener.
 */
export async function runPersonPrompt(
  session: PersonSession,
  io: { readonly input: Readable; readonly output: Writable; readonly signal?: AbortSignal },
): Promise<PersonPromptEnding> {
  const write = (text: string) => io.output.write(`${text}\n`);
  const lines = createInterface({ input: io.input, terminal: false, ...(io.signal ? { signal: io.signal } : {}) });
  write(personHelpText());
  io.output.write("person> ");
  try {
    for await (const line of lines) {
      // Lines typed ahead stay buffered after an abort; none of them may run.
      if (io.signal?.aborted) break;
      const command = parsePersonLine(line);
      if (command.kind === "quit") return "quit";
      if (command.kind === "help") write(personHelpText());
      if (command.kind === "action") {
        if (command.extra) write("note: actions take no arguments in read-only mode; the rest of the line is ignored");
        write(personStepText(await session.step(command.action)));
        if (session.traceStopped) {
          write("the trace stopped recording, so the session ends");
          return "trace_stopped";
        }
      }
      io.output.write("person> ");
    }
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError")) throw error;
  } finally {
    lines.close();
  }
  return "ended";
}
