// SPDX-License-Identifier: Apache-2.0
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import type { RuleDef } from "@permitzip/bim-lint";
import { BUILDING_CODE_CHECKS, type CodeCheckItem, type CodeParams, type CodeStatus, type Once } from "./building-code";
import { lintScene, modelScene } from "./building-code-geometry";

/**
 * The building-code checks as lint rules: a fail is a finding at the check's
 * severity, an unverified item (the model lacks what the check needs) is an
 * `info` finding, and a pass says nothing. `checks.buildingCode` returns the
 * passes too, with their evidence.
 */
export const BUILDING_CODE_RULES: readonly RuleDef[] = BUILDING_CODE_CHECKS.map((check): RuleDef => ({
  id: check.id,
  title: check.title,
  version: 1,
  pack: "architecture",
  severity: check.severity,
  scope: "element",
  kinds: check.kinds as RuleDef["kinds"],
  // A level that moves changes every rise, drop and clear height.
  reads: ["level"],
  params: check.params,
  limits: `Parameters default to ${check.section}; a project sets its own with checks.configureRules.`,
  run(ctx, el) {
    const scene = ctx.once("architecture.code.scene", () => lintScene(ctx.model, ctx.obstaclesNear));
    for (const item of check.evaluate(scene, el, ctx.params, ctx.once)) {
      if (item.status === "pass") continue;
      ctx.emit({
        rule: check.id,
        severity: item.status === "fail" ? check.severity : "info",
        elementIds: item.elementIds,
        subject: item.status === "fail" ? item.subject : `${item.subject} unverified`,
        message: item.message,
        at: item.at,
        fix: { tool: "bim_run_script", hint: item.status === "fail" ? `Change the model to meet ${item.section}, or record a variance with checks.configureRules.` : "Model what the check needs (guard, wall, railing or floor), then check again." },
      });
    }
  },
}));

export interface BuildingCodeReviewOptions {
  /** The parameters in force for a rule id (declared defaults with stored settings over them). */
  readonly params: (ruleId: string) => CodeParams;
  /** Only these rules. Absent: every building-code rule. */
  readonly rules?: readonly string[];
  /** Only these stairs and slabs. Absent: every one. */
  readonly ids?: readonly string[];
}

/** Every item, passes included, for each stair and slab the checks read. One scan of the model, shared by every check. */
export function reviewBuildingCode(model: ModelState, options: BuildingCodeReviewOptions): readonly CodeCheckItem[] {
  const scene = modelScene(model);
  const memo = new Map<string, unknown>();
  const once: Once = <T>(key: string, compute: () => T): T => {
    if (memo.has(key)) return memo.get(key) as T;
    const value = compute();
    memo.set(key, value);
    return value;
  };
  const only = options.rules ? new Set(options.rules) : null;
  const ids = options.ids ? new Set(options.ids) : null;
  const subjects = Object.values(model.elements)
    .filter((el): el is BimElement => !!el && (!ids || ids.has(el.id)))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: CodeCheckItem[] = [];
  const seen = new Set<string>();
  for (const check of BUILDING_CODE_CHECKS) {
    if (only && !only.has(check.id)) continue;
    const params = options.params(check.id);
    for (const el of subjects) {
      if (!check.kinds.includes(String(el.kind))) continue;
      for (const item of check.evaluate(scene, el, params, once)) {
        const key = `${item.rule}|${item.subject}|${[...item.elementIds].sort().join(",")}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
      }
    }
  }
  return out;
}

export type { CodeCheckItem, CodeStatus };
