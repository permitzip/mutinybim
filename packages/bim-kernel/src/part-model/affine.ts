import type { Dim } from "../part-dim";
import { parseFormula, type FormulaNode } from "./formula";

/**
 * How a dimension reads one parameter (a sweep's driver): `"fixed"` when it
 * doesn't read it at all, `"line"` when it is a straight line in it
 * (`a + b * driver`, built with +, -, and * or / by something that doesn't
 * read the driver), null for anything else (floor, round, min, a sine, a
 * square root, a product of two things that read it) or a formula that
 * doesn't parse.
 *
 * Whether something reads the driver is decided by what it names, followed
 * through parameter formulas, never by slopes cancelling: `(1 + q) - q`
 * reads q, and `floor` of it isn't a constant in floating point. This is an
 * allowlist: a straight line stays between its two values over a step, and
 * nothing else is taken to (`parts.ts`, `sweepTravel`).
 *
 * A line counts only when it reads the driver once, counting a parameter
 * whose formula reads it once for each use. Then each step from the driver
 * to the value is one rounded operation with one moving input, so the value
 * can't turn back in floating point. `(1 + q) - q - 1` is a line in real
 * arithmetic, but its two reads cancel to rounding noise, and a large
 * multiplier turns that noise into a turn: such a value is `"reread"`, and
 * its author writes `(a + b) * q` for `a * q + b * q`.
 */
export type Affine = "fixed" | "line" | "reread" | null;

export function dimAffine(d: Dim, driver: string, formulaOf: (name: string) => string | undefined): Affine {
  if (typeof d === "number") return "fixed";
  const r = "param" in d ? nameAffine(d.param, driver, formulaOf, []) : formulaAffine(d.formula, driver, formulaOf, []);
  return r.a === "line" && r.reads > 1 ? "reread" : r.a;
}

/** A shape, and how many times the driver is read in it. */
interface Read {
  readonly a: "fixed" | "line" | null;
  readonly reads: number;
}
const NOT: Read = { a: null, reads: 0 };

function nameAffine(name: string, driver: string, formulaOf: (name: string) => string | undefined, seen: readonly string[]): Read {
  if (name === driver) return { a: "line", reads: 1 };
  const f = formulaOf(name);
  if (f === undefined) return { a: "fixed", reads: 0 };
  // A formula that depends on itself is refused when the type is checked.
  if (seen.includes(name)) return NOT;
  return formulaAffine(f, driver, formulaOf, [...seen, name]);
}

function formulaAffine(src: string, driver: string, formulaOf: (name: string) => string | undefined, seen: readonly string[]): Read {
  let node: FormulaNode;
  try {
    node = parseFormula(src);
  } catch {
    return NOT;
  }
  const of = (n: FormulaNode): Read => {
    switch (n.kind) {
      case "num":
        return { a: "fixed", reads: 0 };
      case "name":
        return nameAffine(n.name, driver, formulaOf, seen);
      case "unary": {
        const a = of(n.arg);
        return n.op === "-" || a.a === "fixed" ? a : NOT;
      }
      case "binary": {
        const l = of(n.left);
        const r = of(n.right);
        if (l.a === null || r.a === null) return NOT;
        const reads = l.reads + r.reads;
        if (n.op === "+" || n.op === "-") return { a: l.a === "line" || r.a === "line" ? "line" : "fixed", reads };
        if (n.op === "*") return l.a === "fixed" ? { a: r.a, reads } : r.a === "fixed" ? { a: l.a, reads } : NOT;
        if (n.op === "/") return r.a === "fixed" ? { a: l.a, reads } : NOT;
        return l.a === "fixed" && r.a === "fixed" ? { a: "fixed", reads } : NOT;
      }
      case "call":
        return n.args.every((a) => of(a).a === "fixed") ? { a: "fixed", reads: 0 } : NOT;
    }
  };
  return of(node);
}
