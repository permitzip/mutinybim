---
name: feature-qc
description: Verify MutinyBIM features and fixes before review. Exercise scripts through real local MCP, check access, click the editor and inspect Showcase screenshots and exported sheets.
license: Apache-2.0
metadata:
  version: "1.1.0"
  author: permitzip
  hermes:
    tags: ["qc", "verification", "mcp", "showcase", "screenshots", "ui", "end-to-end"]
    related_skills: ["kernel-lens"]
---

# Feature QC

Use [Kernel Lens](../kernel-lens/SKILL.md) to identify the rule and callers.
Follow the [MutinyBIM runbook](references/mutiny-bim.md) for commands and
visual checks. Run this workflow before opening a feature PR or handing
off for review.

## Define the check

Record the branch, base, exact commit, local diff, served build and fixture.
Choose a workflow with independent expected values, a refusal and synthetic
IDs you can follow across the script, editor and export. Use a disposable
local model on free loopback ports. Leave hosted models, credentials, shared
dependencies and other sessions untouched. Follow the repository's checks
for types, lint, docs, tests, boundaries and performance at existing thresholds.

## Prove the script path

1. Start the **real local development MCP server** connected to that model.
   Use a separate MCP client through the product transport. Initialize and
   enumerate every `tools/list` page. Record names, serialized size and latency.
   Fail the default budget above **10 advertised tools** including pack controls.
2. Search `bim_script_reference` with **8–12 natural queries** before using
   exact API names. Record the first relevant rank and misses. Open the
   signature and example. Verify that advertised operations have working
   handlers. Recheck earlier search cases.
3. Check and run a script exercising the change **through MCP**. Inspect
   protocol errors, tool errors and application results even on HTTP 200.
   Match IDs, values, operation counts and units. Measure calls, bytes and
   time. Reads and previews must leave persisted state unchanged.
4. For writes, inspect the exact preview and follow the required approval
   path. Apply only authorized changes. Reconnect with a fresh client and
   read independently. Check stale decisions, retries and revocation where
   relevant. A demo run cannot establish a human approval claim.
5. Direct imports, mocks, a standalone script runner and a test-only server
   cannot satisfy this gate. An unrelated example proves connectivity only.
   Missing discovery fails exposure. A missing prerequisite blocks the check.
   Leave the affected claim open.

## Check access and visible results

- On an authorized local fixture with real authentication, compare a permitted
  actor with limited, unrelated and revoked actors. Change firm or project,
  retry on a reused session and reconnect. Check reads, lists, search, counts,
  previews, files, exports and writes for leaks or side effects. Verify the
  intended denial and an allowed control. A broken endpoint proves nothing
  about permissions. Record blocked checks on a single-user fixture.
- In a real browser at **1440 × 900**, click the changed workflow, inspect
  visible changes and reload. Match the model, branch, revision and element
  IDs with the script. Check affected views, schedules and Showcase sheets.
  Capture and reopen before, after, reload and denial screenshots as applicable.
  Export and open actual PDFs. A tool inspector alone cannot prove the UI.

## Hand off the evidence

Use the [evidence template](references/evidence.md). Separate PR readiness
from whole-feature readiness. Link the actual artifacts and label earlier
runs by commit. Inspect and sanitize before sharing. Stop only processes
you launched, verify their ports closed and record what persisted.
