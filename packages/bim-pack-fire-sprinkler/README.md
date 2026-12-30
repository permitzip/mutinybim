# `@permitzip/bim-pack-fire-sprinkler`

Standalone, opt-in MutinyBIM add-on for fire sprinkler layout and NFPA 13 coordination, built strictly through `@permitzip/bim-pack/runtime` with zero kernel edits.

## What it provides

1. **Sprinkler heads (`fire_sprinkler.head`)**: typed part types, 3D geometry, 2D plan symbols, and parameters for orientation (`pendent`, `upright`, `sidewall`, `concealed`), K-factor (`K-5.6`, `K-8.0`, `K-11.2`, `K-14.0`, ESFR), temperature rating and class (`155 °F` ordinary, `200 °F` intermediate, `286 °F` high, `360 °F` extra high), response type (`standard`, `quick`, `esfr`), coverage type (`standard`, `extended`), and listed spacing/area limits.
2. **Branch lines and mains on the shared pipe network**: adds `fire_sprinkler.preaction` (`FPP`) and `fire_sprinkler.deluge` (`FPX`) alongside the first-party `fire_protection_wet` (`FP`) and `fire_protection_dry` (`FPD`) services, plus pipe role metadata (`branch_line`, `cross_main`, `feed_main`, `riser`, `armover`), Hazen-Williams C-factor, connectivity tracing, and pipe-schedule screening over the kernel's shared `run_segment` / `run_fitting` / `mep_system` graph.
3. **Occupancy hazard classifications per space**: parameters and derived schedule fields on `arch.room` and `gen.space` for NFPA 13 hazard classes (`light`, `ordinary_1`, `ordinary_2`, `extra_1`, `extra_2`, `unprotected_exempt`), ceiling construction (`unobstructed`, `obstructed`), design density, remote area, and maximum spacing/coverage limits.
4. **Spacing and coverage coordination rules (`LINT_RULE_POINT`)**:
   - `fire_sprinkler.max_head_spacing` — NFPA 13 Table 10.2.4.2.1(a)/(b)/(c) & §10.2.4.2
   - `fire_sprinkler.min_head_spacing` — NFPA 13 §10.2.6.3 (6 ft / 1.8 m minimum to prevent cold soldering)
   - `fire_sprinkler.wall_distance` — NFPA 13 §10.2.5.2.1 (max S/2 from wall) & §10.2.5.3.1 (min 4 in. / 102 mm from wall)
   - `fire_sprinkler.max_coverage_area` — NFPA 13 Table 10.2.4.2.1(a)/(b)/(c) (max protection area per sprinkler)
   - `fire_sprinkler.unprotected_space` — NFPA 13 §9.1.1 (classified space with zero sprinklers)
   - `fire_sprinkler.missing_hazard_class` — NFPA 13 §4.3.1 (sprinklered or required space missing hazard classification)
   - `fire_sprinkler.unrated_head` — NFPA 13 §7.2.2, §7.2.5 & §8.2.2 (unrated sprinkler head or non-dry pendent on dry system)
   - `fire_sprinkler.pipe_network_sizing` — NFPA 13 §16.3.9.2 (min 1 in. branch line), Table 23.7.2.2.1 / Table 23.7.3.2.1 (pipe-schedule head count screening), and unconnected head inlets

## Opt in

```bash
MUTINYBIM_OPT_IN_ADDONS=@permitzip/bim-pack-fire-sprinkler npm run mcp
```

Or seed the MutinyBIM Showcase with sheet `FP-620` via `fire_sprinkler.showcase_commands`:

```ts
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { addOnPack } from "@permitzip/bim-pack-fire-sprinkler";

const model = createShowcaseDemoModel("fire-sprinkler-showcase", { optIn: [addOnPack] });
```

## Script reads

| Read | Input | Output |
| --- | --- | --- |
| `fire_sprinkler.hazard_summary` | `{ levelId? }` | Per-room/space hazard classifications, NFPA 13 limits, head counts, and design demand screening |
| `fire_sprinkler.head_schedule` | `{ levelId?, systemId? }` | Sprinkler head schedule with K-factor, temperature, response, minimum discharge, room, and connected pipe |
| `fire_sprinkler.network_summary` | `{ systemId? }` | Connected fire sprinkler systems, mains, branch lines, downstream head counts, and unconnected heads |
| `fire_sprinkler.coverage_report` | `{ levelId? }` | Per-room spacing, wall-distance, area-per-head, and coverage diagnostics citing NFPA 13 sections |
| `fire_sprinkler.showcase_commands` | `{ levelId, idPrefix?, origin? }` | `{ commands }` — builds synthetic sheet `FP-620` with classified rooms, connected mains/branch lines, and rated heads |

> Screening check only. Built-in NFPA 13 (2022) standard-spray defaults and pipe-schedule tables do not replace project hydraulic calculations, obstruction rules, or manufacturer listing sheets. Compare all selections against the governing edition of NFPA 13 and the manufacturer's listing data.
