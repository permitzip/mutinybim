// SPDX-License-Identifier: Apache-2.0
import { takeoffScheduleDefinition } from "@permitzip/bim-kernel";
import { EXCLUDE_SECONDARY_GIRDER } from "./showcase-secondary-girder";

/** Keep isolated examples out of both the campus and handoff quantities. */
const EXCLUDE_SHOWCASE_STUDIES = [EXCLUDE_SECONDARY_GIRDER];

export function showcaseTakeoffSchedule(name?: string) {
  const schedule = takeoffScheduleDefinition(name);
  return { ...schedule, filters: [...schedule.filters, ...EXCLUDE_SHOWCASE_STUDIES] };
}
