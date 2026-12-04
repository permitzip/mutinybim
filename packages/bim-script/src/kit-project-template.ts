// SPDX-License-Identifier: Apache-2.0
import { exportProjectReference, instantiateProjectTemplate, sealProjectTemplate } from "@permitzip/bim-kernel";

/** Template previews do not write files, assign people, or edit the current model. */
export const projectTemplates = {
  sealProjectTemplate(input: unknown) {
    return sealProjectTemplate(input);
  },
  previewProjectTemplate(template: unknown, projectId: string, enableOptional: readonly string[] = []) {
    return instantiateProjectTemplate({ template, projectId, enableOptional });
  },
  extractProjectTemplate(workspace: unknown) {
    return exportProjectReference(workspace);
  },
};
