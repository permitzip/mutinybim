// SPDX-License-Identifier: Apache-2.0
import { takeoffScheduleDefinition } from "@permitzip/bim-kernel";
import { EXCLUDE_GENERIC_IMPORT_STUDY } from "./showcase-generic-import-category";

/** Keep isolated examples out of both the campus and handoff quantities. */
const EXCLUDE_SHOWCASE_STUDIES = [EXCLUDE_GENERIC_IMPORT_STUDY];

export function showcaseTakeoffSchedule(name?: string) {
  const schedule = takeoffScheduleDefinition(name);
  return { ...schedule, filters: [...schedule.filters, ...EXCLUDE_SHOWCASE_STUDIES] };
}
