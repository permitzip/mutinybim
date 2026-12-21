// SPDX-License-Identifier: Apache-2.0
import type { Beam } from "@permitzip/bim-kernel";

/** Preserve the original inventory and identify the extra steel by model ID,
 * so a missing campus beam cannot be masked by an extra demonstration beam. */
export function expectedShowcaseSteelCount(level: readonly Beam[]): number {
  const secondaryBay = level.filter((b) => b.groupId === "group-s605-secondary-girder");
  expect(secondaryBay.map((b) => b.id).sort()).toEqual(["s605-beam-b1", "s605-beam-b2", "s605-beam-g1"]);
  const annotationBay = level.filter((b) => b.groupId === "group-s509-annotation");
  expect(annotationBay.map((b) => b.id).sort()).toEqual(["s509-g1", "s509-g2", "s509-g3", "s509-g4"]);
  const studyBeams = [...secondaryBay, ...annotationBay];
  for (const beam of studyBeams) expect(beam.classId).toBe("struct.beam_steel");
  expect(level.length - studyBeams.length).toBe(84);
  return 74 + studyBeams.length;
}
