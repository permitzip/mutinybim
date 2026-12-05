import {
  addCalendarDays,
  computeGanttSchedule,
  constructionStages,
  organizationOf,
  previewStageCascadeShift,
  stageMembersOf,
  type CascadeShiftPreview,
  type ConstructionStageBody,
  type GanttScheduleAnalysis,
  type StageDependency,
  type StageSegment,
} from "@permitzip/bim-kernel";
import type { ScriptContext } from "./context";
import { onWorking } from "./working";

export interface ScheduleStageSummary {
  readonly id: string;
  readonly name: string;
  readonly order: number;
  readonly kind: "task" | "milestone";
  readonly phaseId?: string;
  readonly plannedStart?: string;
  readonly plannedFinish?: string;
  readonly baselineStart?: string;
  readonly baselineFinish?: string;
  readonly percentComplete: number;
  readonly dependencies: readonly StageDependency[];
  readonly segments: readonly StageSegment[];
  readonly elementCount: number;
}

export interface AddScheduleStageSpec {
  readonly id?: string;
  readonly name: string;
  readonly kind?: "task" | "milestone";
  readonly order?: number;
  readonly phaseId?: string;
  readonly plannedStart?: string;
  readonly plannedFinish?: string;
  readonly baselineStart?: string;
  readonly baselineFinish?: string;
  readonly percentComplete?: number;
  readonly dependencies?: readonly StageDependency[];
  readonly segments?: readonly StageSegment[];
  readonly zoneIds?: readonly string[];
  readonly classIds?: readonly string[];
  readonly elementIds?: readonly string[];
}

export interface EditScheduleStagePatch {
  readonly name?: string;
  readonly kind?: "task" | "milestone";
  readonly phaseId?: string | null;
  readonly plannedStart?: string | null;
  readonly plannedFinish?: string | null;
  readonly baselineStart?: string | null;
  readonly baselineFinish?: string | null;
  readonly percentComplete?: number | null;
  readonly dependencies?: readonly StageDependency[] | null;
  readonly segments?: readonly StageSegment[] | null;
  readonly zoneIds?: readonly string[];
  readonly classIds?: readonly string[];
}

export interface AnalyzeGanttOptions {
  readonly dataDate?: string;
}

/**
 * 4D Construction Schedule & Gantt kit: stages, zero-day milestones, FS/SS/FF/SF dependencies with
 * lag/lead, baseline slippage, split work segments, WBS phase rollups, CPM critical path, and
 * cascading date-shift previews. Every edit writes clean kernel `construction_stage` commands.
 */
export const schedule = {
  /** List all construction stages and milestones in sequence order with element counts and CPM metadata. */
  stages(ctx: ScriptContext): readonly ScheduleStageSummary[] {
    return onWorking(ctx, "schedule.stages", (model) => {
      const list = constructionStages(model.elements);
      const members = stageMembersOf(model.elements);
      return list.map((s) => ({
        id: String(s.id),
        name: s.stage.name,
        order: s.stage.order,
        kind: s.stage.kind ?? "task",
        ...(s.stage.phaseId ? { phaseId: s.stage.phaseId } : {}),
        ...(s.stage.plannedStart ? { plannedStart: s.stage.plannedStart } : {}),
        ...(s.stage.plannedFinish ? { plannedFinish: s.stage.plannedFinish } : {}),
        ...(s.stage.baselineStart ? { baselineStart: s.stage.baselineStart } : {}),
        ...(s.stage.baselineFinish ? { baselineFinish: s.stage.baselineFinish } : {}),
        percentComplete: s.stage.percentComplete ?? 0,
        dependencies: s.stage.dependencies ?? [],
        segments: s.stage.segments ?? [],
        elementCount: members.byStage.get(s.id)?.size ?? 0,
      }));
    });
  },

  /** Add a 4D construction stage or zero-duration milestone and optionally assign model elements to it. */
  addStage(ctx: ScriptContext, spec: AddScheduleStageSpec): string {
    const stageId = spec.id ?? ctx.id("stage");
    ctx.edit({
      type: "add_construction_stage",
      stageId,
      name: spec.name,
      ...(spec.kind ? { kind: spec.kind } : {}),
      ...(spec.order !== undefined ? { order: spec.order } : {}),
      ...(spec.phaseId ? { phaseId: spec.phaseId } : {}),
      ...(spec.zoneIds?.length ? { zoneIds: [...spec.zoneIds] } : {}),
      ...(spec.classIds?.length ? { classIds: [...spec.classIds] } : {}),
      ...(spec.plannedStart ? { plannedStart: spec.plannedStart } : {}),
      ...(spec.plannedFinish ? { plannedFinish: spec.plannedFinish } : {}),
      ...(spec.baselineStart ? { baselineStart: spec.baselineStart } : {}),
      ...(spec.baselineFinish ? { baselineFinish: spec.baselineFinish } : {}),
      ...(spec.percentComplete !== undefined ? { percentComplete: spec.percentComplete } : {}),
      ...(spec.dependencies?.length ? { dependencies: [...spec.dependencies] } : {}),
      ...(spec.segments?.length ? { segments: [...spec.segments] } : {}),
    });
    if (spec.elementIds?.length) {
      ctx.edit({ type: "set_construction_stage", elementIds: [...spec.elementIds], stageId });
    }
    return stageId;
  },

  /** Update a construction stage's dates, dependencies, baseline, `% complete`, split segments, or phase link. */
  editStage(ctx: ScriptContext, stageId: string, patch: EditScheduleStagePatch): void {
    ctx.edit({
      type: "edit_construction_stage",
      stageId,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.phaseId !== undefined ? { phaseId: patch.phaseId } : {}),
      ...(patch.zoneIds !== undefined ? { zoneIds: [...patch.zoneIds] } : {}),
      ...(patch.classIds !== undefined ? { classIds: [...patch.classIds] } : {}),
      ...(patch.plannedStart !== undefined ? { plannedStart: patch.plannedStart } : {}),
      ...(patch.plannedFinish !== undefined ? { plannedFinish: patch.plannedFinish } : {}),
      ...(patch.baselineStart !== undefined ? { baselineStart: patch.baselineStart } : {}),
      ...(patch.baselineFinish !== undefined ? { baselineFinish: patch.baselineFinish } : {}),
      ...(patch.percentComplete !== undefined ? { percentComplete: patch.percentComplete } : {}),
      ...(patch.dependencies !== undefined ? { dependencies: patch.dependencies === null ? null : [...patch.dependencies] } : {}),
      ...(patch.segments !== undefined ? { segments: patch.segments === null ? null : [...patch.segments] } : {}),
    });
  },

  /** Reorder all construction stages in the model. */
  reorderStages(ctx: ScriptContext, stageIds: readonly string[]): void {
    ctx.edit({ type: "reorder_construction_stages", stageIds: [...stageIds] });
  },

  /** Assign (or unassign with `null`) 3D model elements to a construction stage. */
  assignElements(ctx: ScriptContext, stageId: string | null, elementIds: readonly string[]): void {
    ctx.edit({ type: "set_construction_stage", stageId, elementIds: [...elementIds] });
  },

  /** Shift a stage by `deltaDays` (and optionally cascade to downstream FS/SS/FF/SF dependents). */
  shiftStage(ctx: ScriptContext, stageId: string, deltaDays: number, options?: { readonly cascade?: boolean }): CascadeShiftPreview {
    const { list, preview } = onWorking(ctx, "schedule.shiftStage", (model) => {
      const stagesList = constructionStages(model.elements);
      return { list: stagesList, preview: previewStageCascadeShift(stagesList, stageId, deltaDays) };
    });
    const targets = options?.cascade ? preview.updates : preview.updates.filter((u) => u.stageId === stageId);
    for (const u of targets) {
      const prior = list.find((s) => String(s.id) === u.stageId);
      const shiftedSegments = prior?.stage.segments?.map((seg) => ({
        start: addCalendarDays(seg.start, u.deltaDays),
        finish: addCalendarDays(seg.finish, u.deltaDays),
        ...(seg.label ? { label: seg.label } : {}),
      }));
      ctx.edit({
        type: "edit_construction_stage",
        stageId: u.stageId,
        plannedStart: u.afterStart,
        plannedFinish: u.afterFinish,
        ...(shiftedSegments ? { segments: shiftedSegments } : {}),
      });
    }
    return preview;
  },

  /** Run the kernel Critical Path Method (CPM), float, baseline variance, WBS phase rollup, and violation analysis. */
  analyzeGantt(ctx: ScriptContext, options: AnalyzeGanttOptions = {}): GanttScheduleAnalysis {
    return onWorking(ctx, "schedule.analyzeGantt", (model) => {
      const list = constructionStages(model.elements);
      const members = stageMembersOf(model.elements);
      const org = organizationOf(model);
      const elementCounts = new Map<string, number>();
      for (const [sid, set] of members.byStage.entries()) {
        elementCounts.set(String(sid), set.size);
      }
      return computeGanttSchedule(list, {
        ...(options.dataDate ? { dataDate: options.dataDate } : {}),
        elementCounts,
        phases: org.phases.map((p) => ({ id: String(p.id), name: p.entry.name })),
      });
    });
  },

  /** Read-only preview of cascading date shifts across downstream dependents without editing the model. */
  previewCascadeShift(ctx: ScriptContext, stageId: string, deltaDays: number): CascadeShiftPreview {
    return onWorking(ctx, "schedule.previewCascadeShift", (model) => previewStageCascadeShift(constructionStages(model.elements), stageId, deltaDays));
  },
} as const;

export type { CascadeShiftPreview, ConstructionStageBody, GanttScheduleAnalysis, StageDependency, StageSegment };
