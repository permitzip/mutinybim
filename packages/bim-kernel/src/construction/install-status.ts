// SPDX-License-Identifier: Apache-2.0
import type { BimElement, InstallStatusRecord, InstallStepRecord } from "../types";
import { isPlannedDate } from "./stage-dates";

/**
 * An element's installed status (#2291): what site recorded about it, kept
 * on the element beside its construction stage. Each step keeps its own day
 * and who recorded it, so recording the inspection never erases the
 * install. It is not a design value: no geometry, quantity or check reads
 * it, and the stage's hand-entered `percentComplete` stays as it was.
 *
 * A second record of a step already held is refused unless the writer says
 * `replace`, so one crew's day never silently overwrites another's. Going
 * back to not started is a correction, so it also needs `replace`.
 */

/** Peers read and store `installStatus` on elements. */
export const INSTALL_STATUS_FEATURE = "construction:install_status";

export const INSTALL_STATUSES = ["not_started", "installed", "inspected"] as const;
export type InstallStatus = (typeof INSTALL_STATUSES)[number];

/** Longest "recorded by" text kept. */
export const INSTALL_BY_MAX_LENGTH = 80;

/** What a status write asks for, as `set_install_status` carries it. */
export interface InstallStatusWrite {
  readonly status: InstallStatus;
  /** The day (YYYY-MM-DD). Required for installed and inspected; not taken for not_started. */
  readonly on?: string;
  readonly by?: string;
  /** Replace a step already recorded with another day or name, or go back to not started. */
  readonly replace?: boolean;
}

/** A stored record read back: the record when it reads, else why it does not. */
export type InstallRecordRead = { readonly record: InstallStatusRecord | null } | { readonly problem: string };

function stepOf(raw: unknown, name: string): InstallStepRecord | string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return `its ${name} step is not a record`;
  const extra = Object.keys(raw).filter((k) => k !== "on" && k !== "by");
  if (extra.length > 0) return `its ${name} step has ${extra.join(", ")}, which this version does not read`;
  const on: unknown = (raw as { on?: unknown }).on;
  const by: unknown = (raw as { by?: unknown }).by;
  if (typeof on !== "string" || !isPlannedDate(on)) return `its ${name} day is not a date`;
  if (by !== undefined && (typeof by !== "string" || by.trim() === "" || by.length > INSTALL_BY_MAX_LENGTH)) return `its ${name} "recorded by" is not a name`;
  return by === undefined ? { on } : { on, by };
}

/** The element's stored installed status. A record this version cannot read is reported, never read as not started. */
export function readInstallRecord(el: BimElement): InstallRecordRead {
  if (!("installStatus" in el) || el.installStatus === undefined) return { record: null };
  const raw: unknown = el.installStatus;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { problem: "its installed status is not a record" };
  const extra = Object.keys(raw).filter((k) => k !== "installed" && k !== "inspected");
  if (extra.length > 0) return { problem: `its installed status has ${extra.join(", ")}, which this version does not read` };
  const installed = stepOf((raw as { installed?: unknown }).installed, "installed");
  const inspected = stepOf((raw as { inspected?: unknown }).inspected, "inspected");
  if (typeof installed === "string") return { problem: installed };
  if (typeof inspected === "string") return { problem: inspected };
  if (inspected && !installed) return { problem: "it is recorded inspected but not installed" };
  if (installed && inspected && inspected.on < installed.on) return { problem: "its inspection is dated before its install" };
  if (!installed && !inspected) return { record: null };
  return { record: { ...(installed ? { installed } : {}), ...(inspected ? { inspected } : {}) } };
}

/** The status a record gives on a day: steps recorded after it don't count yet. Without a day: every step. */
export function installStatusOn(record: InstallStatusRecord | null, on?: string): InstallStatus {
  if (!record) return "not_started";
  if (record.inspected && (on === undefined || record.inspected.on <= on)) return "inspected";
  if (record.installed && (on === undefined || record.installed.on <= on)) return "installed";
  return "not_started";
}

const sameStep = (a: InstallStepRecord, b: InstallStepRecord): boolean => a.on === b.on && (b.by === undefined || a.by === b.by);

/** Plain words for a step already held: "installed on 2026-11-14 by Crew A". */
export function stepWords(name: string, step: InstallStepRecord): string {
  return `${name} on ${step.on}${step.by ? ` by ${step.by}` : ""}`;
}

/**
 * The record after a write, or a refusal in words. `changed` is false when
 * the write repeats what is held (a retried request), so nothing is written.
 */
export function nextInstallRecord(prior: InstallStatusRecord | null, write: InstallStatusWrite): { readonly record: InstallStatusRecord | null; readonly changed: boolean } | { readonly refused: string } {
  const replace = write.replace === true;
  if (write.status === "not_started") {
    if (write.on !== undefined) return { refused: "Not started has no day. Leave on out" };
    if (write.by !== undefined) return { refused: "Not started has no recorder. Leave by out" };
    if (!prior) return { record: null, changed: false };
    if (!replace) {
      const held = [prior.installed ? stepWords("installed", prior.installed) : null, prior.inspected ? stepWords("inspected", prior.inspected) : null].filter(Boolean).join(" and ");
      return { refused: `it is recorded ${held}. Going back to not started erases that: pass replace: true to correct it` };
    }
    return { record: null, changed: true };
  }
  if (write.on === undefined || !isPlannedDate(write.on)) return { refused: `${write.status === "installed" ? "Installed" : "Inspected"} needs the day, written YYYY-MM-DD` };
  const step: InstallStepRecord = write.by === undefined ? { on: write.on } : { on: write.on, by: write.by.trim() };
  if (write.status === "installed") {
    const held = prior?.installed;
    if (held && sameStep(held, step)) return { record: prior, changed: false };
    if (held && !replace) return { refused: `it is already recorded ${stepWords("installed", held)}. Pass replace: true to change that record` };
    if (prior?.inspected && prior.inspected.on < step.on) return { refused: `it was ${stepWords("inspected", prior.inspected)}, before ${step.on}. An install can't follow its inspection` };
    return { record: { ...prior, installed: step }, changed: true };
  }
  const installed = prior?.installed;
  if (!installed) return { refused: "it isn't recorded installed. Record the install first, then the inspection" };
  if (step.on < installed.on) return { refused: `it was ${stepWords("installed", installed)}. The inspection can't be dated before that` };
  const held = prior?.inspected;
  if (held && sameStep(held, step)) return { record: prior, changed: false };
  if (held && !replace) return { refused: `it is already recorded ${stepWords("inspected", held)}. Pass replace: true to change that record` };
  return { record: { installed, inspected: step }, changed: true };
}

/** The same record with only `installStatus` changed (null removes it). */
export function withInstallRecord<T extends BimElement>(el: T, record: InstallStatusRecord | null): T {
  if (record !== null) return { ...el, installStatus: record };
  if (!("installStatus" in el)) return el;
  const next = { ...el } as T & { installStatus?: InstallStatusRecord };
  delete next.installStatus;
  return next;
}
