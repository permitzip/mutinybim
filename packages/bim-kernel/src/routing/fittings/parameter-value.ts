import type { FittingParamSpec } from "./library";

/** A suggested step must be accepted unchanged when used as a route override. */
export function fittingValueIssue(spec: FittingParamSpec, value: number | string): string | null {
  if (spec.kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) return `${spec.label} has to be a number`;
    if (value < spec.min || value > spec.max) return `${spec.label} has to be between ${spec.min} and ${spec.max}`;
  } else if (typeof value !== "string" || !spec.options.includes(value)) {
    return `${spec.label} is one of ${spec.options.join(", ")}`;
  }
  return null;
}
