// SPDX-License-Identifier: Apache-2.0
import { takeoffScheduleDefinition } from "@permitzip/bim-kernel";
import { EXCLUDE_FOOTING_BODIES } from "./showcase-footing-bodies";
import { EXCLUDE_FOUNDATION_ANCHORS } from "./showcase-foundation-anchors";
import { EXCLUDE_STRUCTURAL_ANNOTATION } from "./showcase-structural-annotation";
import { EXCLUDE_ANCHORAGE } from "./showcase-anchorage";
import { SHOWCASE_STEEL_GROUP } from "./showcase-steel-connectivity";
import { EXCLUDE_SECONDARY_GIRDER } from "./showcase-secondary-girder";
import { EXCLUDE_GENERIC_IMPORT_STUDY } from "./showcase-generic-import-category";

export const WALL_DEVICE_TRIAL_GROUP = "group-g058-trial";
export const EXCLUDE_WALL_DEVICE_TRIAL = { path: "group_id", op: "not_equals", value: WALL_DEVICE_TRIAL_GROUP } as const;

// Exclude isolated framing from both the footing and member schedules, even if a section is assigned later.
export const EXCLUDE_FRAMING_STUDIES = {
  path: "group_id",
  op: "not_in",
  value: [EXCLUDE_STRUCTURAL_ANNOTATION.value, SHOWCASE_STEEL_GROUP, EXCLUDE_SECONDARY_GIRDER.value],
} as const;

/** Keep isolated examples out of campus CAD linework and both quantity schedules. */
const STUDY_GROUP_IDS: readonly string[] = [
  WALL_DEVICE_TRIAL_GROUP,
  EXCLUDE_FOOTING_BODIES.value,
  ...EXCLUDE_FRAMING_STUDIES.value,
  EXCLUDE_FOUNDATION_ANCHORS.value,
  EXCLUDE_ANCHORAGE.value,
  EXCLUDE_GENERIC_IMPORT_STUDY.value,
];

export function isShowcaseStudyGroup(groupId: string | undefined): boolean {
  return groupId !== undefined && STUDY_GROUP_IDS.includes(groupId);
}

export function showcaseTakeoffSchedule(name?: string) {
  const schedule = takeoffScheduleDefinition(name);
  const excludeStudies = { path: "group_id", op: "not_in", value: STUDY_GROUP_IDS } as const;
  return { ...schedule, filters: [...schedule.filters, excludeStudies] };
}
