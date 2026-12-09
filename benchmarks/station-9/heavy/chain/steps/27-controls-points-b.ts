// Generated from the Station 9 tender reads; the generator is not part of this folder. Do not edit by hand.
import { defineScript } from "@permitzip/bim-script";

const ROWS = [
  {
    "id": "s9mep-part-b1",
    "tag": "B-1",
    "typeId": "s9mep-type-boiler",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-cu1",
    "tag": "CU-1",
    "typeId": "s9mep-type-cu",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-ef1",
    "tag": "EF-1",
    "typeId": "s9mep-type-fan",
    "field": "station9_evidence",
    "pointCount": 2
  },
  {
    "id": "s9mep-part-ef2",
    "tag": "EF-2",
    "typeId": "s9mep-type-fan",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-ef3",
    "tag": "EF-3",
    "typeId": "s9mep-type-fan",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-ef4",
    "tag": "EF-4",
    "typeId": "s9mep-type-fan",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-erv1",
    "tag": "ERV-1",
    "typeId": "s9mep-type-erv",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-erv2",
    "tag": "ERV-2",
    "typeId": "s9mep-type-erv",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-f1",
    "tag": "F-1",
    "typeId": "s9mep-type-fan",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-f2",
    "tag": "F-2",
    "typeId": "s9mep-type-fan",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-f3",
    "tag": "F-3",
    "typeId": "s9mep-type-fan",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-f4",
    "tag": "F-4",
    "typeId": "s9mep-type-fan",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-f5",
    "tag": "F-5",
    "typeId": "s9mep-type-fan",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-f6",
    "tag": "F-6",
    "typeId": "s9mep-type-fan",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-hp13",
    "tag": "HP-13",
    "typeId": "s9mep-type-hp13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-hp6a",
    "tag": "HP-6A",
    "typeId": "s9mep-type-hp-6a-air",
    "field": "station9_source",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-hp6b",
    "tag": "HP-6B",
    "typeId": "s9mep-type-hp-6b-air",
    "field": "station9_source",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-hp7a",
    "tag": "HP-7A",
    "typeId": "s9mep-type-hp-7a-air",
    "field": "station9_source",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-hp7b",
    "tag": "HP-7B",
    "typeId": "s9mep-type-hp-7b-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-hp8a",
    "tag": "HP-8A",
    "typeId": "s9mep-type-hp-8a-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-hp8b",
    "tag": "HP-8B",
    "typeId": "s9mep-type-hp-8b-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-mua1",
    "tag": "MUA-1",
    "typeId": "s9mep-type-mua1-drawn",
    "field": "station9_evidence",
    "pointCount": 6
  },
  {
    "id": "s9mep-part-mua2",
    "tag": "MUA-2",
    "typeId": "s9mep-type-mua2-drawn",
    "field": "station9_evidence",
    "pointCount": 8
  },
  {
    "id": "s9mep-part-p1a",
    "tag": "P-1A",
    "typeId": "s9mep-type-pump",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-p1b",
    "tag": "P-1B",
    "typeId": "s9mep-type-pump",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-uh4",
    "tag": "UH-4",
    "typeId": "s9mep-type-uh",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-uh5",
    "tag": "UH-5",
    "typeId": "s9mep-type-uh",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mep-part-wshp1",
    "tag": "WSHP-1",
    "typeId": "s9mep-type-wshp-ww",
    "field": "station9_evidence",
    "pointCount": 4
  },
  {
    "id": "s9mx-eq-as-1",
    "tag": "AS-1",
    "typeId": "s9mx-type-as-600x600x900",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-cf-1",
    "tag": "CF-1",
    "typeId": "s9mx-type-cf-600x600x300",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-cf-2",
    "tag": "CF-2",
    "typeId": "s9mx-type-cf-600x600x300",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-cf-3",
    "tag": "CF-3",
    "typeId": "s9mx-type-cf-600x600x300",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-cf-4",
    "tag": "CF-4",
    "typeId": "s9mx-type-cf-600x600x300",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-dh-1",
    "tag": "DH-1",
    "typeId": "s9mx-type-dh-400x203x203",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-dh-10",
    "tag": "DH-10",
    "typeId": "s9mx-type-dh-400x305x305",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-dh-11",
    "tag": "DH-11",
    "typeId": "s9mx-type-dh-400x203x203",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-dh-2",
    "tag": "DH-2",
    "typeId": "s9mx-type-dh-400x254x254",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-dh-3",
    "tag": "DH-3",
    "typeId": "s9mx-type-dh-400x305x305",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-dh-4",
    "tag": "DH-4",
    "typeId": "s9mx-type-dh-400x305x305",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-dh-5",
    "tag": "DH-5",
    "typeId": "s9mx-type-dh-400x356x356",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-dh-6",
    "tag": "DH-6",
    "typeId": "s9mx-type-dh-400x406x406",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-dh-7",
    "tag": "DH-7",
    "typeId": "s9mx-type-dh-400x254x254",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-dh-8",
    "tag": "DH-8",
    "typeId": "s9mx-type-dh-400x254x254",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-dh-9",
    "tag": "DH-9",
    "typeId": "s9mx-type-dh-400x254x254",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-edx-1",
    "tag": "EDX-1",
    "typeId": "s9mx-type-edx-600x600x300",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-et-1",
    "tag": "ET-1",
    "typeId": "s9mx-type-et-412x412x1442",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-et-2",
    "tag": "ET-2",
    "typeId": "s9mx-type-et-305x305x489",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-geo-manifold",
    "tag": "GEO MANIFOLD",
    "typeId": "s9mx-type-gm-1500x300x600",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-gfs-1",
    "tag": "GFS-1",
    "typeId": "s9mx-type-gfs-600x600x900",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-gn-1",
    "tag": "GN-1",
    "typeId": "s9mx-type-gn-102x100x600",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-hcc-1",
    "tag": "HCC-1",
    "typeId": "s9mx-type-hcc-300x864x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-hd-1",
    "tag": "HD-1",
    "typeId": "s9mx-type-hd-1219x915x457",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-hp-1",
    "tag": "HP-1",
    "typeId": "s9mx-type-hp-1-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-hp-10",
    "tag": "HP-10",
    "typeId": "s9mx-type-hp-10-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-hp-11",
    "tag": "HP-11",
    "typeId": "s9mx-type-hp-11-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-hp-12",
    "tag": "HP-12",
    "typeId": "s9mx-type-hp-12-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-hp-2",
    "tag": "HP-2",
    "typeId": "s9mx-type-hp-2-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-hp-3",
    "tag": "HP-3",
    "typeId": "s9mx-type-hp-3-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-hp-4",
    "tag": "HP-4",
    "typeId": "s9mx-type-hp-4-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-hp-5",
    "tag": "HP-5",
    "typeId": "s9mx-type-hp-5-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-hp-9",
    "tag": "HP-9",
    "typeId": "s9mx-type-hp-9-air",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-l-1",
    "tag": "L-1",
    "typeId": "s9mx-type-l-610x150x760",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-l-2",
    "tag": "L-2",
    "typeId": "s9mx-type-l-610x150x760",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-l-3",
    "tag": "L-3",
    "typeId": "s9mx-type-l-610x150x760",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-l-4",
    "tag": "L-4",
    "typeId": "s9mx-type-l-1220x150x610",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-l-5",
    "tag": "L-5",
    "typeId": "s9mx-type-l-1220x150x610",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-l-6",
    "tag": "L-6",
    "typeId": "s9mx-type-l-610x150x3840",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-md-1",
    "tag": "MD-1",
    "typeId": "s9mx-type-md-200x610x762",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-md-2",
    "tag": "MD-2",
    "typeId": "s9mx-type-md-200x508x508",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-md-3",
    "tag": "MD-3",
    "typeId": "s9mx-type-md-200x457x457",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-md-4",
    "tag": "MD-4",
    "typeId": "s9mx-type-md-200x610x762",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-md-5",
    "tag": "MD-5",
    "typeId": "s9mx-type-md-200x457x457",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-md-6",
    "tag": "MD-6",
    "typeId": "s9mx-type-md-200x610x762",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-md-7",
    "tag": "MD-7",
    "typeId": "s9mx-type-md-200x610x610",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-md-8",
    "tag": "MD-8",
    "typeId": "s9mx-type-md-200x406x406",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-md-9",
    "tag": "MD-9",
    "typeId": "s9mx-type-md-200x610x762",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-p-2",
    "tag": "P-2",
    "typeId": "s9mx-type-p-292x242x377",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-pl-1",
    "tag": "PL-1",
    "typeId": "s9mx-type-pl-457x460x460",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-pl-2",
    "tag": "PL-2",
    "typeId": "s9mx-type-pl-457x460x460",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-1",
    "tag": "S-1",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-10",
    "tag": "S-10",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-11",
    "tag": "S-11",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-12",
    "tag": "S-12",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-13",
    "tag": "S-13",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-14",
    "tag": "S-14",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-15",
    "tag": "S-15",
    "typeId": "s9mx-type-s-900x8x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-16",
    "tag": "S-16",
    "typeId": "s9mx-type-s-900x8x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-17",
    "tag": "S-17",
    "typeId": "s9mx-type-s-900x8x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-18",
    "tag": "S-18",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-19",
    "tag": "S-19",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-2",
    "tag": "S-2",
    "typeId": "s9mx-type-s-900x10x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-3",
    "tag": "S-3",
    "typeId": "s9mx-type-s-900x8x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-4",
    "tag": "S-4",
    "typeId": "s9mx-type-s-900x8x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-5",
    "tag": "S-5",
    "typeId": "s9mx-type-s-900x8x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-6",
    "tag": "S-6",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-7",
    "tag": "S-7",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-8",
    "tag": "S-8",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-s-9",
    "tag": "S-9",
    "typeId": "s9mx-type-s-900x6x13",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9mx-eq-vef-1",
    "tag": "VEF-1",
    "typeId": "s9mx-type-vef-900x900x700",
    "field": "station9_evidence",
    "pointCount": 1
  },
  {
    "id": "s9mx-eq-vef-2",
    "tag": "VEF-2",
    "typeId": "s9mx-type-vef-900x900x700",
    "field": "station9_evidence",
    "pointCount": 1
  },
  {
    "id": "s9px-eq-dwh-1",
    "tag": "DWH-1",
    "typeId": "s9px-type-dwh-635x635x1524",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9px-eq-dwh-2",
    "tag": "DWH-2",
    "typeId": "s9px-type-dwh-635x635x1524",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9px-eq-p-3a",
    "tag": "P-3A",
    "typeId": "s9mx-type-p-225x225x275",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9px-eq-p-3b",
    "tag": "P-3B",
    "typeId": "s9mx-type-p-225x225x275",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9px-eq-p-4",
    "tag": "P-4",
    "typeId": "s9mx-type-p-124x129x156",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9px-eq-p-5",
    "tag": "P-5",
    "typeId": "s9mx-type-p-175x125x250",
    "field": "station9_evidence",
    "pointCount": 0
  },
  {
    "id": "s9px-eq-st-1",
    "tag": "ST-1",
    "typeId": "s9px-type-st-610x610x1880",
    "field": "station9_evidence",
    "pointCount": 0
  }
];
const SUFFIX = / \| M5\.3: \d+ pts \(\[internal ref\]\)$/;

type Part = {
  kind: string;
  mark?: string;
  typeId?: string;
  values?: Record<string, unknown>;
};

export default defineScript({
  kind: "layout",
  // The kernel checks planned-space and equipment connection references inside the script slice.
  reads: { levels: true, kinds: ["part", "part_type", "space", "run_segment", "run_fitting", "service_link"] },
  parameters: {},
  run(ctx) {
    ctx.label("Station 9 M5.3 point counts and equipment evidence");
    let updated = 0;
    for (const row of ROWS) {
      const part = ctx.model.find(row.id) as unknown as Part | undefined;
      if (part?.kind !== "part" || part.mark !== row.tag || part.typeId !== row.typeId) {
        throw new Error(`Unexpected equipment identity for ${row.id}`);
      }
      const previous = part.values?.[row.field];
      if (typeof previous !== "string") {
        throw new Error(`Missing evidence text for ${row.id}: ${row.field}`);
      }
      const next = previous.replace(SUFFIX, "") +
        ` | M5.3: ${row.pointCount} pts ([internal ref])`;
      if (next.length > 400) {
        throw new Error(`Equipment evidence exceeds 400 characters for ${row.id}: ${row.field}`);
      }
      if (next === previous) continue;
      ctx.edit({ type: "set_parameters", id: row.id, scope: "instance", values: { [row.field]: next } });
      updated++;
    }
    ctx.report("Station 9 M5.3 point counts", { equipment: ROWS.length, updated });
  },
});
