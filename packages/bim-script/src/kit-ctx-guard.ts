import { ScriptRunError } from "./context";
import { KIT_ENTRIES } from "./reference";
import { mayBeScriptContext } from "./working";

/**
 * The kit's namespace names, as a script imports them from `@permitzip/bim-script`.
 * Kept separate from `KIT_NAMESPACES` so the sealed script child can guard each
 * namespace lazily on first access without eagerly initializing every trade module.
 */
export const KIT_NAMESPACE_NAMES: ReadonlySet<string> = new Set([
  "units",
  "routes",
  "parts",
  "acoustics",
  "anchorage",
  "barriers",
  "building",
  "equipment",
  "documents",
  "charts",
  "markups",
  "drafting",
  "checks",
  "cost",
  "schedule",
  "electrical",
  "fireAlarm",
  "plumbing",
  "mechanical",
  "automation",
  "controls",
  "sequence",
  "thermal",
  "civil",
  "rendering",
  "sightlines",
  "effects",
  "ifc",
  "branches",
  "pullRequests",
  "use",
]);

/** One namespace function that takes the script context first, with its parameter names as the reference declares them. */
export interface CtxFirstKitCall {
  readonly namespace: string;
  readonly member: string;
  /** Parameter names in order, `ctx` first (`["ctx", "spec"]`). */
  readonly params: readonly string[];
}

/** The parameter names of a reference signature (`setSiteContext(ctx: ScriptContext, spec: SiteContextSpec): X` → ctx, spec). */
export function signatureParams(signature: string): readonly string[] {
  let i = signature.indexOf("(");
  if (i < 0) return [];
  const params: string[] = [];
  let depth = 0;
  let current = "";
  for (i += 1; i < signature.length; i++) {
    const c = signature.charAt(i);
    if (depth === 0 && (c === "," || c === ")")) {
      const name = /^\s*(?:\.\.\.)?([A-Za-z_$][\w$]*)/.exec(current)?.[1];
      if (name) params.push(name);
      current = "";
      if (c === ")") break;
      continue;
    }
    if (c === "(" || c === "[" || c === "{" || c === "<") depth++;
    else if (c === ")" || c === "]" || c === "}" || (c === ">" && signature[i - 1] !== "=")) depth--;
    current += c;
  }
  return params;
}

const CTX_FIRST_RE = /^\s*[A-Za-z_$][\w$]*\s*(?:<[^(]*>)?\s*\(\s*ctx\s*:\s*ScriptContext\b/;
let ctxFirstCalls: ReadonlyMap<string, CtxFirstKitCall> | null = null;
let ctxFirstCallsByNamespace: ReadonlyMap<string, readonly CtxFirstKitCall[]> | null = null;

/** Every namespace function whose reference signature takes `ctx: ScriptContext` first, by `namespace.member`. */
export function ctxFirstKitCalls(): ReadonlyMap<string, CtxFirstKitCall> {
  if (ctxFirstCalls) return ctxFirstCalls;
  const out = new Map<string, CtxFirstKitCall>();
  for (const entry of KIT_ENTRIES) {
    const [, namespace, member] = /^([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)$/.exec(entry.name) ?? [];
    if (!namespace || !member || !KIT_NAMESPACE_NAMES.has(namespace) || out.has(entry.name) || !CTX_FIRST_RE.test(entry.signature)) continue;
    out.set(entry.name, { namespace, member, params: signatureParams(entry.signature) });
  }
  ctxFirstCalls = out;
  return out;
}

function ctxFirstCallsFor(namespace: string): readonly CtxFirstKitCall[] {
  if (!ctxFirstCallsByNamespace) {
    const grouped = new Map<string, CtxFirstKitCall[]>();
    for (const call of ctxFirstKitCalls().values()) {
      const list = grouped.get(call.namespace);
      if (list) list.push(call);
      else grouped.set(call.namespace, [call]);
    }
    ctxFirstCallsByNamespace = grouped;
  }
  return ctxFirstCallsByNamespace.get(namespace) ?? [];
}

/** `rendering.setSiteContext(ctx, spec)`: the call as the namespace form writes it. */
export function ctxFirstCallWords(call: CtxFirstKitCall): string {
  return `${call.namespace}.${call.member}(${call.params.join(", ")})`;
}

/** What the call got instead of ctx, in a few words. */
function describeArg(value: unknown, argCount: number): string {
  if (argCount === 0) return "nothing";
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (Array.isArray(value)) return `a list of ${value.length}`;
  if (typeof value === "string") return `the text ${JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value)}`;
  if (typeof value === "number" || typeof value === "boolean") return `${typeof value} ${String(value)}`;
  if (typeof value === "function") return "a function";
  if (typeof value === "object") {
    const keys = Object.keys(value as object);
    return keys.length > 0 ? `an object { ${keys.slice(0, 4).join(", ")}${keys.length > 4 ? ", …" : ""} }` : "an object";
  }
  return typeof value;
}

/** The run's words for a namespace call whose first argument isn't the script context. */
export function missingCtxMessage(call: CtxFirstKitCall, got: unknown, argCount: number): string {
  const written = ctxFirstCallWords(call);
  return `${written}: the first argument must be the script context (ctx) your script's run was given, and this call got ${describeArg(got, argCount)}. Pass ctx first: ${written}.`;
}

const GUARDED = new WeakSet<object>();

/**
 * Wraps every ctx-first function on one kit namespace in place, once, so a call
 * without the script context stops with words that say so (`missingCtxMessage`).
 */
export function guardKitNamespace(namespace: string, target: unknown): void {
  if ((typeof target !== "object" && typeof target !== "function") || target === null) return;
  const ns = target as Record<string, unknown>;
  for (const call of ctxFirstCallsFor(namespace)) {
    const descriptor = Object.getOwnPropertyDescriptor(ns, call.member);
    const fn: unknown = descriptor?.value;
    if (typeof fn !== "function" || GUARDED.has(fn) || !descriptor?.writable) continue;
    const original = fn as (...args: unknown[]) => unknown;
    const guarded = function (this: unknown, ...args: unknown[]): unknown {
      if (!mayBeScriptContext(args[0])) throw new ScriptRunError(missingCtxMessage(call, args[0], args.length));
      return original.apply(this, args);
    };
    Object.defineProperty(guarded, "name", { value: original.name });
    Object.defineProperty(guarded, "length", { value: original.length });
    GUARDED.add(guarded);
    ns[call.member] = guarded;
  }
}
