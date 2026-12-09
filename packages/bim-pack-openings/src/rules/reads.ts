import type { RuleDef } from "@permitzip/bim-pack/runtime";

type ReadKind = NonNullable<RuleDef["reads"]>[number];

/**
 * The stage plan record's kind, for a rule's `reads`, so a stage change re-runs the rule per edit. Lint's
 * `LintElementKind` type lists element kinds only, but the engine matches `reads` against a changed record's
 * `kind` at run time (bim-lint engine.ts, its `reads` pass); `__tests__/table-stages.test.ts` proves it per edit.
 * The cast covers that upstream type gap and nothing else.
 */
export const STAGE_PLAN_READ: ReadKind = "stage_plan" as string as ReadKind;
