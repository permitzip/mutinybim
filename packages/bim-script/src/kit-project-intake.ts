// SPDX-License-Identifier: Apache-2.0
import { disciplineBriefMarkdown, prepareDisciplineBrief, projectIntakeBoard } from "@permitzip/bim-kernel";

export const projectIntake = {
  projectIntakeBoard(input: unknown) {
    return projectIntakeBoard(input);
  },
  portableDisciplineBrief(input: unknown) {
    const brief = prepareDisciplineBrief(input);
    return { brief, markdown: disciplineBriefMarkdown(brief) };
  },
};
