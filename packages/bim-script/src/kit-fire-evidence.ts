// SPDX-License-Identifier: Apache-2.0
import {
  assemblyFireEvidenceReport, assemblyFireInputProblem, ASSEMBLY_FIRE_MAX_ROWS,
  type AssemblyFireEvidenceInput, type AssemblyFireEvidenceReport,
} from "@permitzip/bim-pack-architecture";
import { ScriptRunError, type ScriptContext } from "./context";
import { savedHandoff, type HandoffSnapshot } from "./handoff-evidence";

export type { AssemblyFireEvidenceInput, AssemblyFireEvidenceReport } from "@permitzip/bim-pack-architecture";

export interface AssemblyFireEvidenceSpec {
  /** The saved model and revision you reviewed. A different revision is refused. */
  readonly expected?: HandoffSnapshot;
  /** One to 30 assemblies. */
  readonly rows: readonly AssemblyFireEvidenceInput[];
}

/**
 * Fire evidence for a handoff: per assembly, the modeled members and any rating written on them, the stated
 * requirement and its source pin, the declared assembly performance and the evidence pins. Read-only. A row with
 * anything missing stays "unverified"; none is ever marked as passing.
 */
export function assemblyFireEvidence(ctx: ScriptContext, spec: AssemblyFireEvidenceSpec): AssemblyFireEvidenceReport {
  if (!spec.rows.length || spec.rows.length > ASSEMBLY_FIRE_MAX_ROWS) {
    throw new ScriptRunError(`Give one to ${ASSEMBLY_FIRE_MAX_ROWS} assemblies for a fire evidence review.`);
  }
  const ids = new Set<string>();
  for (const row of spec.rows) {
    const problem = assemblyFireInputProblem(row);
    if (problem) throw new ScriptRunError(problem);
    if (ids.has(row.id)) throw new ScriptRunError(`Assembly "${row.id}" is listed twice.`);
    ids.add(row.id);
  }
  return savedHandoff(ctx, "checks.assemblyFireEvidence", spec.expected, (model) => assemblyFireEvidenceReport(model, spec.rows));
}
