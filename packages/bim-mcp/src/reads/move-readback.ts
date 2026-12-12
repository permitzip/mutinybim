import {
  isPartModel3, paramValue, resolveDim, resolvePartModel, straightSliderAttachmentSchema,
  type ModelState, type PartInstance,
} from "@permitzip/bim-kernel";

/** A query reads the saved placement and a single pose. Only an explicit travel check can certify a path. */
export function moveReadback(elements: ModelState["elements"], part: PartInstance) {
  const type = elements[part.typeId];
  const def = type?.kind === "part_type" ? type.definition : undefined;
  const mechanism = def?.model && isPartModel3(def.model) ? def.model : undefined;
  if (!mechanism && !def?.datumFrames?.length && part.straightSlider === undefined) return undefined;

  const attachment = straightSliderAttachmentSchema.safeParse(part.straightSlider);
  const sample = {
    scope: "sampled", path: "not-proven",
    placement: { xMm: part.position.x, yMm: part.position.y, offsetMm: part.offsetMm, rotationDeg: part.rotationDeg },
    ...(attachment.success ? { slider: attachment.data } : {}),
  };
  if (!def || (part.straightSlider !== undefined && !attachment.success)) return { ...sample, state: "unresolved" };

  // Read from the authored driver, never from the rounded display string in facts.
  const parameters = Object.fromEntries([...def.typeParams, ...def.instanceParams].flatMap(p => {
    if (p.kind !== "length" && p.kind !== "angle") return [];
    const value = paramValue(def, part.values, p.name);
    return typeof value === "number" && Number.isFinite(value)
      ? [[p.name, { value, unit: p.kind === "length" ? "mm" : "deg" }] as const] : [];
  }));
  if (!mechanism) return { ...sample, parameters };

  const pose = resolvePartModel(mechanism, d => resolveDim(def, part.values, d));
  if (pose.issues.length || pose.unloaded?.length || !pose.bodies || !pose.joints) {
    return { ...sample, parameters, state: "unresolved" };
  }
  // Joint values are parent-relative. Body translations are in the part frame, from the drawn pose.
  const joints = pose.joints.map(({ id, kind, parent, child, value }) => ({
    id, kind, parent, child,
    ...(kind === "prismatic" ? { translationMm: value } : kind === "revolute" ? { angleDeg: value } : {}),
  }));
  const bodies = pose.bodies.map(({ id, transform }) => ({ id, translationMm: transform.slice(12, 15) }));
  return { ...sample, parameters, joints, bodies };
}
