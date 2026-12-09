import type { Mat4Tuple } from "@permitzip/bim-geometry";
import { isPartModel3, resolveDim, resolvePartModel, type ParamValue, type PartModel3, type PartTypeDefinition, type ResolvedPartModel, type Sketch } from "../src";

export function resolved(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>> = {}, units?: "imperial" | "metric"): ResolvedPartModel {
  if (!def.model) throw new Error("model");
  return resolvePartModel(def.model, (d) => resolveDim(def, values, d), units ? { units } : {});
}

export function messages(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>> = {}, units?: "imperial" | "metric"): string {
  return resolved(def, values, units)
    .issues.map((i) => i.message)
    .join("\n");
}

export function placeOf(r: ResolvedPartModel, body: string): Mat4Tuple {
  const b = r.bodies?.find((x) => x.id === body);
  if (!b) throw new Error(`no body ${body}`);
  return b.transform;
}

export function model3(def: PartTypeDefinition): PartModel3 {
  if (!def.model || !isPartModel3(def.model)) throw new Error("schema 3");
  return def.model;
}

/** A rectangle held by two opposite corners, drawn where it is fixed. */
export function rect(id: string, plane: string, x0: number, y0: number, x1: number, y1: number): Sketch {
  return {
    id,
    name: id,
    plane,
    points: [
      { id: `${id}_a`, u: x0, v: y0 },
      { id: `${id}_b`, u: x1, v: y0 },
      { id: `${id}_c`, u: x1, v: y1 },
      { id: `${id}_d`, u: x0, v: y1 },
    ],
    entities: [{ kind: "rectangle", id: `${id}_rect`, corners: [`${id}_a`, `${id}_b`, `${id}_c`, `${id}_d`] }],
    constraints: [
      { kind: "fix", point: `${id}_a`, u: x0, v: y0 },
      { kind: "fix", point: `${id}_c`, u: x1, v: y1 },
    ],
  };
}
