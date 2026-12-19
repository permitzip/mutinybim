import { readFieldSummary, reviewReading, compareDecay, listeningMap, compareListeningMaps, type ListeningMap, type ListeningStudy, roomResponse, octaveDecay, earlyTrace, exchangeTreatment, reflectionPaths, type ReflectionStudy, acousticPanel, TREATMENT_SCHEDULE, treatmentTakeoff, type AcousticPanelSpec } from "@permitzip/bim-pack-architecture";
import type { ScriptContext } from "./context";
import { onWorking } from "./working";

export type { ListeningMap, ListeningStudy, ReflectionStudy, AcousticPanelSpec, AcousticReport } from "@permitzip/bim-pack-architecture";

export const acoustics = {
  panel(spec: AcousticPanelSpec) {
    return acousticPanel(spec);
  },
  schedule(ctx: ScriptContext, id: string, name = TREATMENT_SCHEDULE.name): string {
    ctx.edit({ type: "create_view", viewId: id, name, viewType: "schedule",
      props: { discipline: "architecture", scheduleV2: { ...TREATMENT_SCHEDULE, name } } });
    return id;
  },
  paths(ctx: ScriptContext, study: ReflectionStudy) {
    return onWorking(ctx, "acoustics.paths", (model) => reflectionPaths(model, study));
  },
  listeningMap(ctx: ScriptContext, study: ListeningStudy) {
    return onWorking(ctx, "acoustics.listeningMap", (model) => listeningMap(model, study));
  },
  compareMaps(a: ListeningMap, b: ListeningMap) {
    return compareListeningMaps(a, b);
  },
  reviewReading(ctx: ScriptContext, study: ReflectionStudy, json: string) {
    const original = readFieldSummary(json);
    return onWorking(ctx, "acoustics.reviewReading", (model) => reviewReading(roomResponse(model, study), original));
  },
  compareDecay(firstJson: string, secondJson: string) {
    return compareDecay(readFieldSummary(firstJson), readFieldSummary(secondJson));
  },
  response(ctx: ScriptContext, study: ReflectionStudy) {
    return onWorking(ctx, "acoustics.response", (model) => roomResponse(model, study));
  },
  decay(csv: string) {
    return octaveDecay(csv);
  },
  trace(samples: readonly number[], rateHz: number, directSample: number) {
    return earlyTrace(samples, rateHz, directSample);
  },
  exchange(ctx: ScriptContext, first: string, second: string): void {
    const edits = onWorking(ctx, "acoustics.exchange", (model) => exchangeTreatment(model, first, second));
    for (const edit of edits) ctx.edit(edit);
  },
  takeoff(ctx: ScriptContext, ids: readonly string[]) {
    return onWorking(ctx, "acoustics.takeoff", (model) => treatmentTakeoff(model.elements, ids));
  },
};

/** Keep the result names in the generated script declarations available to package consumers. */
export type ReflectionResult = ReturnType<typeof acoustics.paths>;
export type ReflectionPointMm = Extract<ReflectionResult, { status: "Geometry only" }>["speakerMm"];
export type RoomResponse = ReturnType<typeof acoustics.response>;
export type ListeningComparison = ReturnType<typeof acoustics.compareMaps>;
export type ReadingReview = ReturnType<typeof acoustics.reviewReading>;
export type DecayDifference = ReturnType<typeof acoustics.compareDecay>;
export type OctaveDecay = ReturnType<typeof acoustics.decay>[number];
export type EarlyTrace = ReturnType<typeof acoustics.trace>;
