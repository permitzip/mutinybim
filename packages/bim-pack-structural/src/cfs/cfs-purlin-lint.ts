// SPDX-License-Identifier: Apache-2.0
import { surfaceFaceKinds, surfaceFaceRow, unitSystemOf, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { activePackSet, HOST_VOID_POINT, type RuleContext, type RuleDef } from "@permitzip/bim-pack/runtime";
import { cfsPurlinsOf } from "./cfs-purlin-from-model";
import { isCfsPurlins } from "./cfs-purlin-settings";

export const CFS_PURLIN_INPUTS_RULE_ID = "struct.cfs_purlin_inputs";
export const CFS_PURLIN_REVIEW_RULE_ID = "struct.cfs_purlin_review";

const FT = 304.8;
const run = (severity: "error" | "warning", rule: string) => (ctx: RuleContext, el: BimElement): void => {
  if (!isCfsPurlins(el)) return;
  const read = cfsPurlinsOf(ctx.model.elements, el, unitSystemOf(ctx.model));
  if (!read) return;
  const host = read.hostId ? ctx.model.elements[read.hostId] : undefined;
  const at = el.kind === "component" && el.placement?.kind === "point" ? el.placement : null;
  for (const f of read.findings) {
    if (f.severity !== severity) continue;
    ctx.emit({
      rule, severity, subject: `${f.code}:${f.subject ?? f.message}`, message: f.message.slice(0, 160), elementIds: [el.id, ...(host ? [host.id] : [])],
      at: { level: at?.levelId ?? "", x_ft: (at?.position.x ?? 0) / FT, y_ft: (at?.position.y ?? 0) / FT, z_ft: 0 },
      fix: { tool: "bim_run_script", hint: "Read it with structural.steelPurlinsOf, then change it with structural.steelPurlins" },
    });
  }
};
const dependencyIds = (model: ModelState, el: BimElement): readonly string[] => cfsPurlinsOf(model.elements, el)?.dependsOn ?? [];

export const cfsPurlinRules = (pack: string): readonly RuleDef[] => [
  {
    id: CFS_PURLIN_INPUTS_RULE_ID, version: 1, pack, severity: "error",
    title: "Steel purlins or girts that can't be framed, or are over their strength: a roof that isn't rectangular planes, a support they don't sit on, an opening across a line, or a failed check",
    scope: "element", kinds: ["component"], dependencyIds,
    limits: "Only the Z-sections, supports, laps, loads and evidence an engineer states. Strength covers the purlins and girts to AISI S100-16, not the frames under them, the panel or the roof's anchorage.",
    run: run("error", CFS_PURLIN_INPUTS_RULE_ID),
  },
  {
    id: CFS_PURLIN_REVIEW_RULE_ID, version: 1, pack, severity: "warning",
    title: "Steel purlins or girts to review: a check with no evidence behind it, an unsupported lap, a missing load case, or sizes accepted for other loads or geometry",
    scope: "element", kinds: ["component"], dependencyIds,
    get reads() {
      const set = activePackSet();
      return set.memo("struct.cfsPurlinReview.reads", () => {
        const roofs = surfaceFaceKinds(set).filter((kind) => surfaceFaceRow(kind, set)?.role === "roof");
        const cuts = set.items(HOST_VOID_POINT).filter((x) => [...roofs, "wall"].some((kind) => x.hostKinds.includes(kind))).map((x) => x.kind);
        return ["level", "organization", "wall", "beam", "column", "opening", "element_type", ...roofs, ...cuts] as NonNullable<RuleDef["reads"]>;
      });
    },
    limits: "Each open item stays open until its evidence is stated. Nothing here approves a design.",
    run: run("warning", CFS_PURLIN_REVIEW_RULE_ID),
  },
];
