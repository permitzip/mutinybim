import { defineExtensionPoint } from "../packs/contract";
import { activePackSet } from "../packs/scope";
import { activeServiceRegistry, serviceById } from "../services/registry";
import type { BimElement } from "../types";

/**
 * Default repeating inline code printed inside single-line runs for a service
 * (e.g. `"CW"`, `"SAN"`, `"G"`). Add-ons contribute rows to
 * `SERVICE_LINE_CODE_POINT` without changing a frozen `ServiceRow`'s meaning.
 */
export interface ServiceLineCodeDef {
  /** Unique contribution id (e.g. `"pack.service_id"`). */
  readonly id: string;
  /** Service id this inline code applies to. */
  readonly serviceId: string;
  /** Short repeating inline code printed along single-line runs. */
  readonly lineCode: string;
}

export const SERVICE_LINE_CODE_POINT = defineExtensionPoint<ServiceLineCodeDef>({
  id: "kernel.service_line_code",
  version: 1,
  label: "Service inline codes",
  idOf: (r) => r.id,
});

/**
 * The inline schematic code a system prints inside single-line runs (e.g. "CW",
 * "SAN", "G"): its own override if set ("" explicitly suppresses it), else its
 * service row's default `lineCode`, else undefined.
 */
export function systemLineCode(elements: Readonly<Record<string, BimElement>>, systemId: string): string | undefined {
  const s = elements[systemId];
  if (s?.kind !== "mep_system") return undefined;
  const own = s.graphics?.lineCode;
  if (own !== undefined) return own.length > 0 ? own : undefined;
  for (const row of activePackSet().items(SERVICE_LINE_CODE_POINT)) {
    if (row.serviceId === s.systemKind && row.lineCode.length > 0) return row.lineCode;
  }
  const fallback = serviceById(s.systemKind, activeServiceRegistry())?.lineCode;
  return fallback && fallback.length > 0 ? fallback : undefined;
}
