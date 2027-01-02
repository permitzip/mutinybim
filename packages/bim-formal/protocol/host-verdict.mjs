/** The host verdict lane of protocol/verify.mjs: rules, broken-rule controls and witnesses. */

export const moduleName = "HostVerdict";
export const claimItem = 13;
export const assertionId = "host-verdict-model";
// The code on main that the model transcribes.
export const source = "tools/ui/action-retry-safety.ts";

export const bounds =
  "Three batches of up to two actions, three sends in all, a look and a click on two targets in two modes, " +
  "and every delivery and outcome the driver can report.";

export const assumptions = [
  "The delivery, outcome and verb sets and the verdict order are transcribed from " + source + " on main. " +
    "A Jest test compares them, the retry rule and the loop guard with that code.",
  "Dispositions come from makeDisposition, so a tampered retry value is left out, and so is typing progress: a type action is checked like any other input.",
  "The policy lock is modeled for the mode only. The code applies the same rule to scope and delivery method.",
  "Every result joins the history the guard reads, across batches, as planBatchDispatch does with a dispatch callback. Stop, limits and cleanup of the session are the screen session lane's.",
];

// Each rule is an invariant of the unmodified model.
export const invariants = [
  "TypeOK",
  "BatchEndsAtVerdict",
  "LookBeforeInput",
  "NoUnlookedRepeat",
  "PolicyLockHolds",
  "RepaintIsNotDelivery",
];

// Each mutant removes or weakens one rule. TLC must report that rule's violation.
export const mutants = [
  ["continue-after-stop", "BatchEndsAtVerdict"],
  ["no-look-first", "LookBeforeInput"],
  ["no-duplicate-check", "NoUnlookedRepeat"],
  ["mode-switch", "PolicyLockHolds"],
  ["repaint-confirms", "RepaintIsNotDelivery"],
];

// Negated reachability predicates of the unmodified model: TLC must reach each one.
export const witnesses = [
  "WitnessDoneInput",
  "WitnessInputAfterLook",
  "WitnessGuardRefusal",
  "WitnessSkippedInput",
  "WitnessInputAfterPolicyRefusal",
];
