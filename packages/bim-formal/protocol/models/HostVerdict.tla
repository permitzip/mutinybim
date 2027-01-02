----------------------------- MODULE HostVerdict ------------------------------
\* The host verdict and loop guard that the computer-use code on main applies
\* between a look and the next input: verdictFor, evaluateNextStep and
\* planBatchDispatch in tools/ui/action-retry-safety.ts. The agent plans a
\* short batch. Each action is checked before it is sent, and the batch ends
\* at the first verdict that is not "done".
\* The sets and the verdict order are transcribed from that file.
\* tools/ui/__tests__/host-verdict-model.test.ts fails when the two drift.
EXTENDS Integers, Sequences

CONSTANT Mutant

\* Small bounds on purpose: TLC explores every reachable state.
MaxBatches == 3
MaxBatchSize == 2
MaxSends == 3

\* ACTION_DELIVERIES, ACTION_OUTCOMES and the verbs, as on main.
Deliveries == {"not_delivered", "uncertain", "delivered_unverified", "delivered_verified", "unknown"}
Outcomes == {"confirmed", "unverifiable", "timeout", "lost_reply", "zero_chars_typed",
             "partial_typing", "stale_target", "policy_refused", "driver_refused",
             "unsupported", "failed_after_send"}
InputVerbs == {"click", "type", "key", "scroll"}
ReadVerbs == {"look", "read", "wait"}

\* deriveRetrySafety: only an input that was never delivered is safe to retry.
SafeDeliveries == {"not_delivered"}
UnsafeDeliveries == {"delivered_verified"}
Retry(d) == IF d \in SafeDeliveries THEN "safe"
            ELSE IF d \in UnsafeDeliveries THEN "unsafe"
            ELSE "look_first"

\* verdictFor, checked in this order. Typing progress and a tampered
\* disposition are left out; see the protocol README.
PolicyOutcomes == {"policy_refused"}
LookAgainOutcomes == {"zero_chars_typed", "partial_typing", "stale_target", "timeout",
                      "lost_reply", "unverifiable", "failed_after_send"}
UnconfirmedDeliveries == {"uncertain", "delivered_unverified", "unknown"}
RefusedOutcomes == {"driver_refused", "unsupported"}
Verdict(o, d) ==
  IF o \in PolicyOutcomes THEN "stop"
  ELSE IF o \in LookAgainOutcomes \/ d \in UnconfirmedDeliveries THEN "look_again"
  ELSE IF o \in RefusedOutcomes THEN "stop"
  ELSE IF d = "delivered_verified" THEN "done"
  ELSE "look_again"

\* The verdict the host acts on. Only the mutant counts a repaint as delivery.
Judge(o, d) ==
  IF Mutant = "repaint-confirms" /\ o = "unverifiable" THEN "done" ELSE Verdict(o, d)

\* One read verb and one input verb: the guard treats every input verb alike.
\* Two click targets show a repeat; two modes show the policy lock.
Act(v, t, m) == [verb |-> v, target |-> t, mode |-> m]
Acts == {Act("look", "screen", "m1"), Act("click", "a", "m1"),
         Act("click", "b", "m1"), Act("click", "a", "m2")}
Batches == {<<a>> : a \in Acts} \cup {<<a, b>> : a \in Acts, b \in Acts}
BatchIds == 1..MaxBatches

VARIABLES
  phase,     \* "idle" between batches, "running" while a batch is being sent
  batchNo,   \* batches planned so far; also the id of the current batch
  queue,     \* the planned actions of the current batch not yet checked
  log,       \* the history the guard reads: every action sent, with its verdict
  refusals,  \* ghost: batches the loop guard ended before sending an action
  skipped    \* ghost: planned actions never sent because their batch ended
vars == <<phase, batchNo, queue, log, refusals, skipped>>

Init ==
  /\ phase = "idle" /\ batchNo = 0 /\ queue = <<>>
  /\ log = <<>> /\ refusals = 0 /\ skipped = 0

Max(S) == CHOOSE x \in S : \A y \in S : x >= y
IsInput(a) == a.verb \in InputVerbs
\* isFreshConfirmedLook: a look whose verdict is "done".
ConfirmedLook(e) == e.verb = "look" /\ e.verdict = "done"
\* A step that needs a fresh look before more input.
Unsettled(e) ==
  e.verdict = "look_again" \/ (e.retry # "safe" /\ ~(e.verified /\ e.verdict = "done"))
LastLook ==
  LET seen == {i \in DOMAIN log : ConfirmedLook(log[i])}
  IN IF seen = {} THEN 0 ELSE Max(seen)
SinceLook == (LastLook + 1)..Len(log)

\* evaluateNextStep: the policy lock, then look first, then no unlooked repeat.
Locked(a) == \E i \in DOMAIN log : log[i].refused /\ log[i].mode # a.mode
LookFirst == \E i \in SinceLook : Unsettled(log[i])
Repeat(a) == \E i \in SinceLook : log[i].verb = a.verb /\ log[i].target = a.target
Allowed(a) ==
  /\ ~Locked(a) \/ Mutant = "mode-switch"
  /\ IsInput(a) => (~LookFirst \/ Mutant = "no-look-first")
  /\ IsInput(a) => (~Repeat(a) \/ Mutant = "no-duplicate-check")

\* The agent plans a new batch after the last one ended.
Plan(q) ==
  /\ phase' = "running" /\ batchNo' = batchNo + 1 /\ queue' = q
  /\ UNCHANGED <<log, refusals, skipped>>

\* planBatchDispatch checks the next action first and ends the batch on a refusal.
Refuse ==
  /\ phase = "running" /\ queue # <<>>
  /\ ~Allowed(Head(queue))
  /\ phase' = "idle" /\ queue' = <<>>
  /\ refusals' = refusals + 1 /\ skipped' = skipped + Len(queue)
  /\ UNCHANGED <<batchNo, log>>

\* The action is sent and the driver reports a delivery and an outcome. The
\* batch ends at the first look_again or stop, and the rest is never sent.
Dispatch(o, d) ==
  /\ LET a == Head(queue)
         v == Judge(o, d)
         ends == v = "look_again" \/ (v = "stop" /\ Mutant # "continue-after-stop")
         rest == IF ends THEN <<>> ELSE Tail(queue)
     IN /\ log' = Append(log, [batch |-> batchNo, verb |-> a.verb, target |-> a.target,
                               mode |-> a.mode, verdict |-> v, retry |-> Retry(d),
                               verified |-> (d = "delivered_verified"),
                               confirmed |-> (o = "confirmed"),
                               refused |-> (o \in PolicyOutcomes)])
        /\ queue' = rest
        /\ phase' = IF rest = <<>> THEN "idle" ELSE "running"
        /\ skipped' = IF ends THEN skipped + Len(queue) - 1 ELSE skipped
  /\ UNCHANGED <<batchNo, refusals>>

\* Check each guard once before enumerating its enabled transitions. In particular,
\* eligibility depends on the planned action, never the driver's future reply.
Next ==
  \/ /\ phase = "idle" /\ batchNo < MaxBatches
     /\ \E q \in Batches : Plan(q)
  \/ Refuse
  \/ /\ phase = "running" /\ queue # <<>> /\ Len(log) < MaxSends
     /\ Allowed(Head(queue))
     /\ \E o \in Outcomes, d \in Deliveries : Dispatch(o, d)

Spec == Init /\ [][Next]_vars

Entry ==
  [batch: BatchIds, verb: InputVerbs \cup ReadVerbs, target: {"screen", "a", "b"},
   mode: {"m1", "m2"}, verdict: {"done", "look_again", "stop"},
   retry: {"safe", "look_first", "unsafe"}, verified: BOOLEAN, confirmed: BOOLEAN,
   refused: BOOLEAN]
TypeOK ==
  /\ phase \in {"idle", "running"}
  /\ batchNo \in 0..MaxBatches
  /\ Len(queue) <= MaxBatchSize /\ \A i \in DOMAIN queue : queue[i] \in Acts
  /\ Len(log) <= MaxSends /\ \A i \in DOMAIN log : log[i] \in Entry
  /\ refusals \in 0..MaxBatches
  /\ skipped \in 0..(MaxBatches * MaxBatchSize)

\* 1. A batch ends at its first verdict that is not "done": nothing of it is sent after.
BatchEndsAtVerdict == \A i, j \in DOMAIN log :
  i < j /\ log[i].batch = log[j].batch => log[i].verdict = "done"
\* 2. Look before more input: after a step that needs a look, input waits for a confirmed look.
LookBeforeInput == \A i, j \in DOMAIN log :
  i < j /\ Unsettled(log[i]) /\ log[j].verb \in InputVerbs =>
    \E k \in (i + 1)..(j - 1) : ConfirmedLook(log[k])
\* 3. No unlooked repeat: the same input on the same target waits for a confirmed look.
NoUnlookedRepeat == \A i, j \in DOMAIN log :
  i < j /\ log[j].verb \in InputVerbs /\ log[i].verb = log[j].verb /\ log[i].target = log[j].target =>
    \E k \in (i + 1)..(j - 1) : ConfirmedLook(log[k])
\* 4. A policy refusal locks the mode: nothing after it is sent in another mode.
PolicyLockHolds == \A i, j \in DOMAIN log :
  i < j /\ log[i].refused => log[j].mode = log[i].mode
\* 5. A repaint is not delivery: "done" needs a confirmed outcome and a verified delivery.
RepaintIsNotDelivery == \A i \in DOMAIN log :
  log[i].verdict = "done" => log[i].confirmed /\ log[i].verified

\* Negated coverage predicates. Running TLC with one as the only invariant
\* finds a shortest legal schedule that reaches the state it describes.
WitnessDoneInput == ~\E i \in DOMAIN log : log[i].verb \in InputVerbs /\ log[i].verdict = "done"
WitnessInputAfterLook == ~\E i, j, k \in DOMAIN log :
  i < k /\ k < j /\ Unsettled(log[i]) /\ ConfirmedLook(log[k]) /\ log[j].verb \in InputVerbs
WitnessGuardRefusal == ~(refusals > 0)
WitnessSkippedInput == ~(skipped > 0)
\* On main the guard lets input follow a policy refusal in the same mode.
WitnessInputAfterPolicyRefusal == ~\E i, j \in DOMAIN log :
  i < j /\ log[i].refused /\ log[j].verb \in InputVerbs
=============================================================================
