# Review evidence

Copy the relevant rows into the PR. Record the time and zone, commit, base,
local changes, served build, fixture, approval mode and synthetic actor,
model, branch, revision and element IDs. Give the expected value before
reporting what happened.

| Claim | Expected | Observed | Status | Artifact or reason | Next check |
| --- | --- | --- | --- | --- | --- |
| Invariant, regression and control | | | | | |
| Runtime, tool count, bytes and latency | | | | | |
| Search phrases, ranks and misses | | | | | |
| Live script, check and preview | | | | | |
| Approval, apply and independent read | | | | | |
| Allowed, limited, unrelated and revoked access | | | | | |
| Editor clicks, reload, viewport and errors | | | | | |
| Showcase, schedule, sheet and exported PDF | | | | | |

Use **verified**, **failed**, **blocked** or **not applicable** with a reason.
Split mixed results. Distinguish current evidence from earlier commits,
another reviewer's checks and regression tests. A passing test for picking
does not establish that you clicked the current build.

Link the sanitized script, MCP requests and results, test run, inspected
screenshots and relevant PDF pages directly where safe. Caption each image
with the action, viewport, revision and visible result. Remove credentials,
session URLs, private paths and project data. If evidence cannot be shared,
give the limitation and a public fixture reproduction instead.

Finish with separate PR and whole-feature verdicts, open gaps, persistence
scope, cleanup result and one copyable local review command.
