# Separating stair upper arrival evidence from lower support

`checkStairArrival` (and its script wrapper `checks.stairArrival` / lint rule `architecture.stair_arrival`) checks **only** whether a stair's upper exit meets its bound upper arrival slab (`architecture.arrival_slab`) in plan and elevation. It does **not** prove that the stair's foot or stringers have structural support below.

## Synthetic worked receipts

Fixture: an 18-riser straight stair (`17 × 280 mm = 4760 mm` run, `1000 mm` wide) running from `L1` (`0 mm`) to `L2` (`3000 mm`), bound to upper arrival slab `slab` on `L2` (`top = 3000 mm`, flush opening edge at `x = 4760 mm`), with a separate lower support datum `L0` and slab `lower-support-slab`.

| Scenario | Upper arrival (`checkStairArrival`, `tol = 0 mm`) | `architecture.stair_arrival` findings | Lower support evidence |
| --- | --- | --- | --- |
| **1. Baseline** (`L0 = -400 mm`, `lower-support-slab` under foot) | `status: "valid"`, `slabId: "slab"`, `point: (4760, 0)`, `arrivalMm: 3000`, `slabTopMm: 3000`, `uncoveredWidthMm: 0` | `0` | Present on `L0` (separate check) |
| **2. Lower datum varied** (`L0` dropped to `-900 mm`, `lower-support-slab` shifted away) | Unchanged (`status: "valid"`, identical fields) | `0` | Changed independently of upper arrival |
| **3. Lower support deleted** (`lower-support-slab` and `L0` deleted) | Unchanged (`status: "valid"`, identical fields) | `0` | **Missing** — upper arrival `valid` does **not** certify lower support |
| **4. Contrast — base level `L1` absent** | `status: "unknown"` (`Cannot resolve the stair levels, run, width or tolerance.`) | `1` (`subject: "unknown"`) | Stair height datum itself missing |
| **5. Contrast — bound upper `slab` deleted** | `status: "missing"` (`The named arrival slab is missing.`) | `1` (`subject: "missing"`) | Upper arrival target missing |

## What this means when reviewing a model

- A `valid` result from `checks.stairArrival(ctx, stairId)` proves **upper exit contact** against the named upper slab within the configured tolerance.
- Missing lower support (no lower slab, footing, or bearing datum under the stair foot) will **not** fail `architecture.stair_arrival` — verify lower bearing/support separately rather than treating a passing upper-arrival check as proof of structural support.
- See the [`stair-arrival`](../reference/examples.md#stair-arrival) example for inspecting and repairing an upper arrival gap in a script.
