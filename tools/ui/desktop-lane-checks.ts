// SPDX-License-Identifier: Apache-2.0
//
// Part of permitzip/mutinybim#3513: desktop test lanes that prove their
// detectors work.
//
// A desktop test lane says "this run sent no stray key, moved no pointer,
// stole no focus and wrote no clipboard, and left nothing behind". Each of
// those claims is only as good as the detector behind it. This module holds
// the pure rules a lane applies to what its detectors report, kept apart
// from any detector so they can be tested on plain data:
//
// 1. **Positive control first.** Before any test row, the preflight sends one
//    of each disturbance to a sentinel window the test created. If the
//    sentinel did not record every kind, the lane fails as `detector_broken`
//    and reports nothing else: a detector that cannot see a planted key
//    cannot prove a test sent none.
// 2. **Unknown is a failure.** A row passes only when every disturbance kind
//    was measured and found to be zero. A kind that could not be measured
//    fails the row as `unmeasured`, never as a pass.
// 3. **Teardown inventory.** Processes, temp entries and listening ports are
//    recorded before a run and compared after. Anything new that outlived the
//    run fails. A process is its id plus its start time, so a reused process
//    id is still a new process. If either inventory is incomplete, nothing
//    can be proved absent, and the check fails as `inventory_incomplete`.
//
// Counts use main's three-state `Evidence` from `fail-closed-evidence.ts`.
// Inventories and sentinel records come from outside this process, so they
// are checked once with a schema where they come in. Collecting them (the
// sentinel window, process and port listings) is a later slice.

import { z } from "zod";
import { evidenceSchema, type Evidence } from "./fail-closed-evidence";

// ---------------------------------------------------------------------------
// 1. Disturbances and detector records
// ---------------------------------------------------------------------------

export const DISTURBANCE_KINDS = ["stray_key", "pointer_move", "focus_change", "clipboard_write"] as const;
export type DisturbanceKind = (typeof DISTURBANCE_KINDS)[number];

/** How many of each disturbance a detector saw. A kind left out was not measured. */
export type DisturbanceCounts = Readonly<Partial<Record<DisturbanceKind, Evidence<number>>>>;

const countEvidenceSchema = evidenceSchema(z.number().int().nonnegative());

export const disturbanceCountsSchema: z.ZodType<DisturbanceCounts> = z.looseObject({
  stray_key: countEvidenceSchema.optional(),
  pointer_move: countEvidenceSchema.optional(),
  focus_change: countEvidenceSchema.optional(),
  clipboard_write: countEvidenceSchema.optional(),
});

export const LANE_FAILURE_CODES = [
  "detector_broken",
  "unmeasured",
  "disturbed",
  "inventory_incomplete",
  "leftovers",
  "invalid_record",
] as const;
export type LaneFailureCode = (typeof LANE_FAILURE_CODES)[number];

export type DetectorCheck =
  | { readonly status: "pass" }
  | { readonly status: "fail"; readonly code: "detector_broken"; readonly missed: readonly DisturbanceKind[] };

/**
 * The positive control. The preflight sent one of each kind to the sentinel,
 * so each kind must be known and at least one. Anything else means that
 * detector is blind.
 */
export function checkDetectors(sentinel: DisturbanceCounts): DetectorCheck {
  const missed = DISTURBANCE_KINDS.filter((kind) => {
    const seen = sentinel[kind];
    return seen === undefined || seen.state !== "known" || seen.value < 1;
  });
  return missed.length === 0 ? { status: "pass" } : { status: "fail", code: "detector_broken", missed };
}

// ---------------------------------------------------------------------------
// 2. Test rows
// ---------------------------------------------------------------------------

export interface LaneRowInput {
  readonly name: string;
  /** Disturbances outside the test's own target while the row ran. */
  readonly outside: DisturbanceCounts;
}

export type LaneRowResult =
  | { readonly name: string; readonly status: "pass" }
  | {
      readonly name: string;
      readonly status: "fail";
      readonly code: "unmeasured" | "disturbed";
      readonly kinds: readonly DisturbanceKind[];
    };

/** A row passes only when every kind was measured as zero. Unmeasured fails first. */
export function evaluateLaneRow(row: LaneRowInput): LaneRowResult {
  const unmeasured: DisturbanceKind[] = [];
  const disturbed: DisturbanceKind[] = [];
  for (const kind of DISTURBANCE_KINDS) {
    const seen = row.outside[kind];
    if (seen === undefined || seen.state !== "known") unmeasured.push(kind);
    else if (seen.value > 0) disturbed.push(kind);
  }
  if (unmeasured.length > 0) return { name: row.name, status: "fail", code: "unmeasured", kinds: unmeasured };
  if (disturbed.length > 0) return { name: row.name, status: "fail", code: "disturbed", kinds: disturbed };
  return { name: row.name, status: "pass" };
}

export type LaneResult =
  | { readonly status: "detector_broken"; readonly missed: readonly DisturbanceKind[]; readonly rows: readonly [] }
  | { readonly status: "pass" | "fail"; readonly rows: readonly LaneRowResult[] };

/**
 * A whole lane: the positive control, then every row. A broken detector
 * reports no rows at all, so no result from a blind detector can be read as
 * a pass.
 */
export function evaluateLane(sentinel: DisturbanceCounts, rows: readonly LaneRowInput[]): LaneResult {
  const detectors = checkDetectors(sentinel);
  if (detectors.status === "fail") return { status: "detector_broken", missed: detectors.missed, rows: [] };
  const results = rows.map(evaluateLaneRow);
  return { status: results.every((r) => r.status === "pass") ? "pass" : "fail", rows: results };
}

// ---------------------------------------------------------------------------
// 3. Teardown inventory
// ---------------------------------------------------------------------------

export interface InventoryProcess {
  readonly pid: number;
  /** Start time in milliseconds since the epoch, as the platform reports it. */
  readonly startTimeMs: number;
  /** The executable's file name, for the report. Never used for identity. */
  readonly image: string;
}

export interface InventoryPort {
  readonly protocol: "tcp" | "udp";
  readonly port: number;
}

export interface Inventory {
  /** False when any listing failed or was cut short. */
  readonly complete: boolean;
  readonly processes: readonly InventoryProcess[];
  /** Entry names in the run's temp folder. */
  readonly tempEntries: readonly string[];
  readonly listeningPorts: readonly InventoryPort[];
}

export const inventorySchema: z.ZodType<Inventory> = z.looseObject({
  complete: z.boolean(),
  processes: z.array(
    z.looseObject({
      pid: z.number().int().positive(),
      startTimeMs: z.number().int().nonnegative(),
      image: z.string().max(260),
    }),
  ),
  tempEntries: z.array(z.string().min(1).max(260)),
  listeningPorts: z.array(
    z.looseObject({ protocol: z.enum(["tcp", "udp"]), port: z.number().int().min(1).max(65535) }),
  ),
});

export interface Leftovers {
  readonly processes: readonly InventoryProcess[];
  readonly tempEntries: readonly string[];
  readonly listeningPorts: readonly InventoryPort[];
}

export type TeardownCheck =
  | { readonly status: "pass" }
  | { readonly status: "fail"; readonly code: "inventory_incomplete"; readonly which: readonly ("before" | "after")[] }
  | { readonly status: "fail"; readonly code: "leftovers"; readonly leftovers: Leftovers }
  | { readonly status: "fail"; readonly code: "invalid_record"; readonly message: string };

function processKey(p: InventoryProcess): string {
  return `${p.pid}@${p.startTimeMs}`;
}

function portKey(p: InventoryPort): string {
  return `${p.protocol}:${p.port}`;
}

/**
 * Compares the inventory taken before a run with the one taken after it.
 * Anything in the second that was not in the first outlived the run and
 * fails the lane. Something gone after the run is fine.
 */
export function checkTeardown(beforeInput: unknown, afterInput: unknown): TeardownCheck {
  const before = inventorySchema.safeParse(beforeInput);
  if (!before.success) return { status: "fail", code: "invalid_record", message: "The inventory before the run is not valid." };
  const after = inventorySchema.safeParse(afterInput);
  if (!after.success) return { status: "fail", code: "invalid_record", message: "The inventory after the run is not valid." };

  const which: ("before" | "after")[] = [];
  if (!before.data.complete) which.push("before");
  if (!after.data.complete) which.push("after");
  if (which.length > 0) return { status: "fail", code: "inventory_incomplete", which };

  const oldProcesses = new Set(before.data.processes.map(processKey));
  const oldTemp = new Set(before.data.tempEntries);
  const oldPorts = new Set(before.data.listeningPorts.map(portKey));
  const leftovers: Leftovers = {
    processes: after.data.processes.filter((p) => !oldProcesses.has(processKey(p))),
    tempEntries: after.data.tempEntries.filter((entry) => !oldTemp.has(entry)),
    listeningPorts: after.data.listeningPorts.filter((p) => !oldPorts.has(portKey(p))),
  };
  const count = leftovers.processes.length + leftovers.tempEntries.length + leftovers.listeningPorts.length;
  return count === 0 ? { status: "pass" } : { status: "fail", code: "leftovers", leftovers };
}

/** One line for the lane report, naming each leftover. */
export function formatTeardown(check: TeardownCheck): string {
  switch (check.status) {
    case "pass":
      return "Teardown: nothing outlived the run.";
    case "fail":
      if (check.code === "inventory_incomplete") {
        return `Teardown: unproven, the inventory ${check.which.join(" and ")} the run was incomplete.`;
      }
      if (check.code === "invalid_record") return `Teardown: ${check.message}`;
      return `Teardown: ${[
        ...check.leftovers.processes.map((p) => `process ${p.image} (${p.pid})`),
        ...check.leftovers.tempEntries.map((e) => `temp entry ${e}`),
        ...check.leftovers.listeningPorts.map((p) => `${p.protocol} port ${p.port}`),
      ].join(", ")} outlived the run.`;
  }
}
