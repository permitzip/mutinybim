/** A bounded local reader for ONE declared synthetic column. Not a generic
 * inventory attestation: missing, malformed or additional bodies fail closed. */
import { readIfcSource } from "@permitzip/bim-ifc";
import type { LinkedModelIndex } from "@permitzip/bim-lint";
import { sha256HexOf } from "@permitzip/bim-kernel";

export const LINK_ID = "structure-link";
export const POST_ID = "0000000000000000000004";
export const placement = { dx:1700, dy:2300, dz:300, rotationDeg:90 };

export function readPost(text:string, generation:number, transform=placement) {
  if (!Number.isSafeInteger(generation) || generation < 1) throw Error("Missing replacement generation");
  const digest = sha256HexOf(text);
  const version = digest + ":" + generation;
  const index: LinkedModelIndex = { linkId:LINK_ID, modelId:version, label:"Structure",
    discipline:"structure", elements:[], storeys:[] };
  const incomplete = (reason:string) => ({index, digest, generation, complete:false, reason});
  if (!text.trim()) return incomplete("unloaded");
  try {
    const file = readIfcSource(text, {sourceId:version, label:index.label, disciplines:["structure"],
      placement:transform, collectObjectEvidence:true});
    const p = file.products[0];
    if (file.unreadable.length || file.duplicateSourceIds?.length || file.products.length!==1 ||
      !p || p.entity!=="IfcColumn" || p.sourceId!==POST_ID || p.geometry.unread ||
      p.geometry.extrusions.length!==1 || !p.geometry.extrusions[0]?.rectangle ||
      !p.geometry.bounds) return incomplete("missing or unreadable post");
    const {min, max} = p.geometry.bounds;
    const box = [min.x,min.y,min.z,max.x,max.y,max.z] as const;
    if (!box.every(Number.isFinite) || min.x>=max.x || min.y>=max.y || min.z>=max.z) return incomplete("invalid bound");
    const loaded: LinkedModelIndex = {...index, elements:[{
      globalId:p.sourceId, name:p.name ?? "Post", ifcClass:p.entity, kind:"column", storey:null, box,
    }]};
    return {index:loaded, digest, generation, complete:true, reason:null};
  } catch {
    return incomplete("invalid IFC");
  }
}
