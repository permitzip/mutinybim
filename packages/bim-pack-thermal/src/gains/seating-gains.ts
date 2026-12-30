// SPDX-License-Identifier: Apache-2.0
export interface AllocateSeatingGainsSpec {
  readonly spaceId: string;
  readonly interval: string;
  readonly source: string;
  readonly people: number;
  readonly totalWPerPerson: number;
  readonly sensibleWPerPerson: number;
  readonly lightingW: number;
  readonly areas: readonly { readonly id: string; readonly people: number; readonly lightingW: number }[];
}

export interface AllocateSeatingGainsResult {
  readonly spaceId: string;
  readonly interval: string;
  readonly source: string;
  readonly areas: readonly { readonly id: string; readonly people: number; readonly sensibleW: number; readonly latentW: number; readonly lightingW: number }[];
  readonly remaining: { readonly people: number; readonly sensibleW: number; readonly latentW: number; readonly lightingW: number };
  readonly totalW: number;
}

function validAreaList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.length <= 256;
}

/** People gains use the room's per-person split. Lighting stays separate from the people sensible component. */
export function allocateSeatingGains(spec: AllocateSeatingGainsSpec): AllocateSeatingGainsResult {
  const { spaceId, source, interval, people, totalWPerPerson, sensibleWPerPerson, lightingW, areas } = spec;
  const validId = (id: string) => typeof id === "string" && id.trim().length > 0 && id === id.trim();
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
  const watts = (w: number) => Number.isFinite(w) && w >= 0;
  const totalW = people * totalWPerPerson + lightingW;
  if (![spaceId, source, interval].every(validId) || !count(people)
    || ![totalWPerPerson, sensibleWPerPerson, lightingW, totalW].every(watts) || sensibleWPerPerson > totalWPerPerson
    || !validAreaList(areas)) {
    throw Error("Identify the room, source and interval. Supply whole people, valid watts and 1 to 256 seating areas.");
  }
  const load = (n: number, lights: number) => ({
    people: n, sensibleW: n * sensibleWPerPerson, latentW: n * (totalWPerPerson - sensibleWPerPerson), lightingW: lights,
  });
  const used = new Set<string>();
  let unassigned = people;
  let assignedW = 0;
  const rows: AllocateSeatingGainsResult["areas"][number][] = [];
  for (const row of areas) {
    if (!row || !validId(row.id) || used.has(row.id) || !count(row.people) || !watts(row.lightingW)) {
      throw Error("Give each seating area a unique ID, whole people and nonnegative lighting watts.");
    }
    used.add(row.id);
    unassigned -= row.people;
    assignedW += row.lightingW;
    if (unassigned < 0 || !Number.isFinite(assignedW) || assignedW - lightingW > 1e-12 * lightingW) {
      throw Error("The seating areas exceed the scheduled people or lighting for this room.");
    }
    rows.push({ id: row.id, ...load(row.people, row.lightingW) });
  }
  return { spaceId, source, interval, areas: rows, remaining: load(unassigned, Math.max(0, lightingW - assignedW)), totalW };
}
