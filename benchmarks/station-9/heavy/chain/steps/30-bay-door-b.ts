// Generated from the Station 9 tender reads; the generator is not part of this folder. Do not edit by hand.
// Station 9 bay doors (s9bd-): D1117-A to E, each one four-fold parametric part (GPT Pro D8-B proxy), kept closed (fold_q 0).
// Each leaf corner is a sketch point fixed by a formula of the fold angle; fold_q drives all four leaves.
// Repeatable: on its own output the step changes nothing.
import { defineScript } from "@permitzip/bim-script";

const TYPE_ID = "s9bd-type-fourfold-proxy";
const DEF = {
 "familyName": "Four-fold bay door, visualization proxy",
 "typeName": "Station 9 type E proxy 4267 x 4267, four leaves (Pro D8-B)",
 "category": "generic",
 "description": "Pro D8-B proxy: four finite leaves, one parameter fold_q (0 closed, 1 stacked). Not the FF300 mechanism: hinge offsets, trolleys, arms, masses and stop are NEEDS (shop drawings).",
 "hosting": "free",
 "typeParams": [
  {
   "name": "opening_width",
   "label": "Jamb-axis spacing W",
   "kind": "length"
  },
  {
   "name": "leaf_height",
   "label": "Leaf height H",
   "kind": "length"
  },
  {
   "name": "leaf_thickness",
   "label": "Leaf thickness t",
   "kind": "length"
  },
  {
   "name": "seal_gap",
   "label": "Centre seal gap g",
   "kind": "length"
  },
  {
   "name": "fold_limit",
   "label": "Fold range at fold_q = 1",
   "kind": "angle",
   "min": 0,
   "max": 90
  },
  {
   "name": "maker_projection",
   "label": "Maker reservation depth into the bay",
   "kind": "length"
  },
  {
   "name": "maker_side",
   "label": "Maker reservation beyond each jamb",
   "kind": "length"
  },
  {
   "name": "maker_back",
   "label": "Maker reservation toward the exterior",
   "kind": "length"
  },
  {
   "name": "leaf_width",
   "label": "Leaf width L = (W - g) / 4",
   "kind": "length",
   "formula": "(opening_width - seal_gap) / 4"
  },
  {
   "name": "full_sweep_depth",
   "label": "Deepest reach into the bay over the whole range",
   "kind": "length",
   "formula": "if(fold_limit >= 90 or tan(fold_limit) >= leaf_width / leaf_thickness, sqrt(leaf_width^2 + leaf_thickness^2), leaf_width * sin(fold_limit) + leaf_thickness * cos(fold_limit))"
  },
  {
   "name": "proxy_basis",
   "label": "Basis of the proxy values",
   "kind": "text"
  }
 ],
 "typeValues": {
  "opening_width": 4267,
  "leaf_height": 4267,
  "leaf_thickness": 57.15,
  "seal_gap": 3.175,
  "fold_limit": 90,
  "maker_projection": 1408.1125,
  "maker_side": 304.8,
  "maker_back": 57.15,
  "proxy_basis": "Pro D8-B [internal ref] sections 3-5; labels in [internal ref] PROXY"
 },
 "instanceParams": [
  {
   "name": "fold_q",
   "label": "Fold fraction q (0 closed, 1 stacked)",
   "kind": "number",
   "min": 0,
   "max": 1,
   "default": 0
  },
  {
   "name": "fold_deg",
   "label": "Jamb leaf angle from closed",
   "kind": "angle",
   "formula": "fold_limit * fold_q"
  },
  {
   "name": "clear_width",
   "label": "Projected clear width (vehicle passage, not airflow)",
   "kind": "length",
   "formula": "max(0, (opening_width - seal_gap) * (1 - cos(fold_deg)) - 2 * leaf_thickness * sin(fold_deg))"
  },
  {
   "name": "pose_depth",
   "label": "Reach into the bay at this q",
   "kind": "length",
   "formula": "leaf_width * sin(fold_deg) + leaf_thickness * cos(fold_deg)"
  },
  {
   "name": "swept_depth",
   "label": "Deepest reach into the bay from closed to this q",
   "kind": "length",
   "formula": "if(fold_deg >= 90 or tan(fold_deg) >= leaf_width / leaf_thickness, sqrt(leaf_width^2 + leaf_thickness^2), leaf_width * sin(fold_deg) + leaf_thickness * cos(fold_deg))"
  },
  {
   "name": "jamb_overhang",
   "label": "Leaf thickness beyond each jamb axis at this q",
   "kind": "length",
   "formula": "leaf_thickness * sin(fold_deg)"
  },
  {
   "name": "projected_area_m2",
   "label": "Projected clear area, m2 (not a flow area)",
   "kind": "number",
   "formula": "leaf_height * max(0, (opening_width - seal_gap) * (1 - cos(fold_deg)) - 2 * leaf_thickness * sin(fold_deg)) / 1000000"
  },
  {
   "name": "station9_source",
   "label": "station9 source",
   "kind": "text"
  },
  {
   "name": "station9_stage",
   "label": "station9 stage",
   "kind": "text"
  },
  {
   "name": "station9_evidence",
   "label": "station9 evidence",
   "kind": "text"
  },
  {
   "name": "station9_label_status",
   "label": "station9 label status",
   "kind": "text"
  },
  {
   "name": "station9_note",
   "label": "station9 note",
   "kind": "text"
  },
  {
   "name": "station9_note_2",
   "label": "station9 note 2",
   "kind": "text"
  }
 ],
 "connectors": [],
 "geometry": [],
 "symbol": [],
 "tagFields": [
  "mark"
 ],
 "source": {
  "kind": "script"
 },
 "model": {
  "schema": 2,
  "id": "s9bd_fourfold_proxy",
  "referencePlanes": [],
  "sketches": [
   {
    "id": "sk_west_jamb",
    "name": "West jamb leaf plan",
    "plane": "base",
    "points": [
     {
      "id": "sk_west_jamb_p1",
      "u": 0,
      "v": 0
     },
     {
      "id": "sk_west_jamb_p2",
      "u": 1065.956,
      "v": 0
     },
     {
      "id": "sk_west_jamb_p3",
      "u": 1065.956,
      "v": 57.15
     },
     {
      "id": "sk_west_jamb_p4",
      "u": 0,
      "v": 57.15
     }
    ],
    "entities": [
     {
      "kind": "line",
      "id": "sk_west_jamb_e1",
      "a": "sk_west_jamb_p1",
      "b": "sk_west_jamb_p2"
     },
     {
      "kind": "line",
      "id": "sk_west_jamb_e2",
      "a": "sk_west_jamb_p2",
      "b": "sk_west_jamb_p3"
     },
     {
      "kind": "line",
      "id": "sk_west_jamb_e3",
      "a": "sk_west_jamb_p3",
      "b": "sk_west_jamb_p4"
     },
     {
      "kind": "line",
      "id": "sk_west_jamb_e4",
      "a": "sk_west_jamb_p4",
      "b": "sk_west_jamb_p1"
     }
    ],
    "constraints": [
     {
      "kind": "fix",
      "point": "sk_west_jamb_p1",
      "u": 0,
      "v": 0
     },
     {
      "kind": "fix",
      "point": "sk_west_jamb_p2",
      "u": {
       "formula": "leaf_width * cos(fold_deg)"
      },
      "v": {
       "formula": "leaf_width * sin(fold_deg)"
      }
     },
     {
      "kind": "fix",
      "point": "sk_west_jamb_p3",
      "u": {
       "formula": "leaf_width * cos(fold_deg) - leaf_thickness * sin(fold_deg)"
      },
      "v": {
       "formula": "leaf_width * sin(fold_deg) + leaf_thickness * cos(fold_deg)"
      }
     },
     {
      "kind": "fix",
      "point": "sk_west_jamb_p4",
      "u": {
       "formula": "-leaf_thickness * sin(fold_deg)"
      },
      "v": {
       "formula": "leaf_thickness * cos(fold_deg)"
      }
     }
    ]
   },
   {
    "id": "sk_west_fold",
    "name": "West fold leaf plan",
    "plane": "base",
    "points": [
     {
      "id": "sk_west_fold_p1",
      "u": 1065.956,
      "v": 0
     },
     {
      "id": "sk_west_fold_p2",
      "u": 2131.913,
      "v": 0
     },
     {
      "id": "sk_west_fold_p3",
      "u": 2131.913,
      "v": 57.15
     },
     {
      "id": "sk_west_fold_p4",
      "u": 1065.956,
      "v": 57.15
     }
    ],
    "entities": [
     {
      "kind": "line",
      "id": "sk_west_fold_e1",
      "a": "sk_west_fold_p1",
      "b": "sk_west_fold_p2"
     },
     {
      "kind": "line",
      "id": "sk_west_fold_e2",
      "a": "sk_west_fold_p2",
      "b": "sk_west_fold_p3"
     },
     {
      "kind": "line",
      "id": "sk_west_fold_e3",
      "a": "sk_west_fold_p3",
      "b": "sk_west_fold_p4"
     },
     {
      "kind": "line",
      "id": "sk_west_fold_e4",
      "a": "sk_west_fold_p4",
      "b": "sk_west_fold_p1"
     }
    ],
    "constraints": [
     {
      "kind": "fix",
      "point": "sk_west_fold_p1",
      "u": {
       "formula": "leaf_width * cos(fold_deg)"
      },
      "v": {
       "formula": "leaf_width * sin(fold_deg)"
      }
     },
     {
      "kind": "fix",
      "point": "sk_west_fold_p2",
      "u": {
       "formula": "2 * leaf_width * cos(fold_deg)"
      },
      "v": 0
     },
     {
      "kind": "fix",
      "point": "sk_west_fold_p3",
      "u": {
       "formula": "2 * leaf_width * cos(fold_deg) + leaf_thickness * sin(fold_deg)"
      },
      "v": {
       "formula": "leaf_thickness * cos(fold_deg)"
      }
     },
     {
      "kind": "fix",
      "point": "sk_west_fold_p4",
      "u": {
       "formula": "leaf_width * cos(fold_deg) + leaf_thickness * sin(fold_deg)"
      },
      "v": {
       "formula": "leaf_width * sin(fold_deg) + leaf_thickness * cos(fold_deg)"
      }
     }
    ]
   },
   {
    "id": "sk_east_jamb",
    "name": "East jamb leaf plan",
    "plane": "base",
    "points": [
     {
      "id": "sk_east_jamb_p1",
      "u": 4267,
      "v": 57.15
     },
     {
      "id": "sk_east_jamb_p2",
      "u": 3201.044,
      "v": 57.15
     },
     {
      "id": "sk_east_jamb_p3",
      "u": 3201.044,
      "v": 0
     },
     {
      "id": "sk_east_jamb_p4",
      "u": 4267,
      "v": 0
     }
    ],
    "entities": [
     {
      "kind": "line",
      "id": "sk_east_jamb_e1",
      "a": "sk_east_jamb_p1",
      "b": "sk_east_jamb_p2"
     },
     {
      "kind": "line",
      "id": "sk_east_jamb_e2",
      "a": "sk_east_jamb_p2",
      "b": "sk_east_jamb_p3"
     },
     {
      "kind": "line",
      "id": "sk_east_jamb_e3",
      "a": "sk_east_jamb_p3",
      "b": "sk_east_jamb_p4"
     },
     {
      "kind": "line",
      "id": "sk_east_jamb_e4",
      "a": "sk_east_jamb_p4",
      "b": "sk_east_jamb_p1"
     }
    ],
    "constraints": [
     {
      "kind": "fix",
      "point": "sk_east_jamb_p1",
      "u": {
       "formula": "opening_width + leaf_thickness * sin(fold_deg)"
      },
      "v": {
       "formula": "leaf_thickness * cos(fold_deg)"
      }
     },
     {
      "kind": "fix",
      "point": "sk_east_jamb_p2",
      "u": {
       "formula": "opening_width - leaf_width * cos(fold_deg) + leaf_thickness * sin(fold_deg)"
      },
      "v": {
       "formula": "leaf_width * sin(fold_deg) + leaf_thickness * cos(fold_deg)"
      }
     },
     {
      "kind": "fix",
      "point": "sk_east_jamb_p3",
      "u": {
       "formula": "opening_width - leaf_width * cos(fold_deg)"
      },
      "v": {
       "formula": "leaf_width * sin(fold_deg)"
      }
     },
     {
      "kind": "fix",
      "point": "sk_east_jamb_p4",
      "u": {
       "formula": "opening_width"
      },
      "v": 0
     }
    ]
   },
   {
    "id": "sk_east_fold",
    "name": "East fold leaf plan",
    "plane": "base",
    "points": [
     {
      "id": "sk_east_fold_p1",
      "u": 3201.044,
      "v": 57.15
     },
     {
      "id": "sk_east_fold_p2",
      "u": 2135.088,
      "v": 57.15
     },
     {
      "id": "sk_east_fold_p3",
      "u": 2135.088,
      "v": 0
     },
     {
      "id": "sk_east_fold_p4",
      "u": 3201.044,
      "v": 0
     }
    ],
    "entities": [
     {
      "kind": "line",
      "id": "sk_east_fold_e1",
      "a": "sk_east_fold_p1",
      "b": "sk_east_fold_p2"
     },
     {
      "kind": "line",
      "id": "sk_east_fold_e2",
      "a": "sk_east_fold_p2",
      "b": "sk_east_fold_p3"
     },
     {
      "kind": "line",
      "id": "sk_east_fold_e3",
      "a": "sk_east_fold_p3",
      "b": "sk_east_fold_p4"
     },
     {
      "kind": "line",
      "id": "sk_east_fold_e4",
      "a": "sk_east_fold_p4",
      "b": "sk_east_fold_p1"
     }
    ],
    "constraints": [
     {
      "kind": "fix",
      "point": "sk_east_fold_p1",
      "u": {
       "formula": "opening_width - leaf_width * cos(fold_deg) - leaf_thickness * sin(fold_deg)"
      },
      "v": {
       "formula": "leaf_width * sin(fold_deg) + leaf_thickness * cos(fold_deg)"
      }
     },
     {
      "kind": "fix",
      "point": "sk_east_fold_p2",
      "u": {
       "formula": "opening_width - 2 * leaf_width * cos(fold_deg) - leaf_thickness * sin(fold_deg)"
      },
      "v": {
       "formula": "leaf_thickness * cos(fold_deg)"
      }
     },
     {
      "kind": "fix",
      "point": "sk_east_fold_p3",
      "u": {
       "formula": "opening_width - 2 * leaf_width * cos(fold_deg)"
      },
      "v": 0
     },
     {
      "kind": "fix",
      "point": "sk_east_fold_p4",
      "u": {
       "formula": "opening_width - leaf_width * cos(fold_deg)"
      },
      "v": {
       "formula": "leaf_width * sin(fold_deg)"
      }
     }
    ]
   }
  ],
  "profiles": [
   {
    "id": "pr_west_jamb",
    "name": "West jamb leaf outline",
    "sketch": "sk_west_jamb",
    "outer": {
     "edges": [
      "sk_west_jamb_e1",
      "sk_west_jamb_e2",
      "sk_west_jamb_e3",
      "sk_west_jamb_e4"
     ]
    }
   },
   {
    "id": "pr_west_fold",
    "name": "West fold leaf outline",
    "sketch": "sk_west_fold",
    "outer": {
     "edges": [
      "sk_west_fold_e1",
      "sk_west_fold_e2",
      "sk_west_fold_e3",
      "sk_west_fold_e4"
     ]
    }
   },
   {
    "id": "pr_east_jamb",
    "name": "East jamb leaf outline",
    "sketch": "sk_east_jamb",
    "outer": {
     "edges": [
      "sk_east_jamb_e1",
      "sk_east_jamb_e2",
      "sk_east_jamb_e3",
      "sk_east_jamb_e4"
     ]
    }
   },
   {
    "id": "pr_east_fold",
    "name": "East fold leaf outline",
    "sketch": "sk_east_fold",
    "outer": {
     "edges": [
      "sk_east_fold_e1",
      "sk_east_fold_e2",
      "sk_east_fold_e3",
      "sk_east_fold_e4"
     ]
    }
   }
  ],
  "features": [
   {
    "kind": "extrude",
    "id": "leaf_west_jamb",
    "name": "West jamb leaf",
    "operation": "join",
    "material": "glazed steel leaf (proxy)",
    "profile": "pr_west_jamb",
    "start": 0,
    "end": {
     "param": "leaf_height"
    }
   },
   {
    "kind": "extrude",
    "id": "leaf_west_fold",
    "name": "West fold leaf",
    "operation": "join",
    "material": "glazed steel leaf (proxy)",
    "profile": "pr_west_fold",
    "start": 0,
    "end": {
     "param": "leaf_height"
    }
   },
   {
    "kind": "extrude",
    "id": "leaf_east_jamb",
    "name": "East jamb leaf",
    "operation": "join",
    "material": "glazed steel leaf (proxy)",
    "profile": "pr_east_jamb",
    "start": 0,
    "end": {
     "param": "leaf_height"
    }
   },
   {
    "kind": "extrude",
    "id": "leaf_east_fold",
    "name": "East fold leaf",
    "operation": "join",
    "material": "glazed steel leaf (proxy)",
    "profile": "pr_east_fold",
    "start": 0,
    "end": {
     "param": "leaf_height"
    }
   }
  ],
  "symbols": [],
  "planDisplay": "model",
  "types": [
   {
    "name": "Station 9 type E nominal 4267 x 4267 (proxy)",
    "values": {
     "opening_width": 4267,
     "leaf_height": 4267,
     "leaf_thickness": 57.15,
     "seal_gap": 3.175
    }
   }
  ]
 },
 "positions": [
  {
   "id": "closed",
   "name": "Closed",
   "role": "closed",
   "envelopes": []
  },
  {
   "id": "stacked",
   "name": "Stacked open",
   "role": "open",
   "envelopes": []
  },
  {
   "id": "sweep",
   "name": "Proxy swept box (computed)",
   "role": "travel",
   "envelopes": [
    {
     "id": "bay",
     "name": "Swept reach into the bay",
     "purpose": "keep_out",
     "face": "left",
     "depth": {
      "formula": "full_sweep_depth - pose_depth"
     },
     "width": {
      "formula": "opening_width + 2 * leaf_thickness"
     }
    },
    {
     "id": "east",
     "name": "Swept east of the leaves",
     "purpose": "keep_out",
     "face": "front",
     "depth": {
      "formula": "leaf_thickness * (1 - sin(fold_deg))"
     }
    },
    {
     "id": "west",
     "name": "Swept west of the leaves",
     "purpose": "keep_out",
     "face": "back",
     "depth": {
      "formula": "leaf_thickness * (1 - sin(fold_deg))"
     }
    }
   ]
  },
  {
   "id": "maker",
   "name": "Maker reservation (ASSUMED, FF300-1)",
   "role": "travel",
   "envelopes": [
    {
     "id": "bay",
     "name": "Maker reservation into the bay",
     "purpose": "keep_out",
     "face": "left",
     "depth": {
      "formula": "maker_projection - pose_depth"
     },
     "width": {
      "formula": "opening_width + 2 * maker_side"
     }
    },
    {
     "id": "south",
     "name": "Maker reservation toward the exterior",
     "purpose": "keep_out",
     "face": "right",
     "depth": {
      "formula": "maker_back"
     },
     "width": {
      "formula": "opening_width + 2 * maker_side"
     }
    },
    {
     "id": "east",
     "name": "Maker reservation east",
     "purpose": "keep_out",
     "face": "front",
     "depth": {
      "formula": "maker_side - leaf_thickness * sin(fold_deg)"
     }
    },
    {
     "id": "west",
     "name": "Maker reservation west",
     "purpose": "keep_out",
     "face": "back",
     "depth": {
      "formula": "maker_side - leaf_thickness * sin(fold_deg)"
     }
    }
   ]
  }
 ]
};
const DOORS: { mark: string; id: string }[] = [{"mark":"D1117-A","id":"s9bd-door-d1117-a"},{"mark":"D1117-B","id":"s9bd-door-d1117-b"},{"mark":"D1117-C","id":"s9bd-door-d1117-c"},{"mark":"D1117-D","id":"s9bd-door-d1117-d"},{"mark":"D1117-E","id":"s9bd-door-d1117-e"}];
const PROVENANCE: Record<string, string> = {
 "station9_source": "GPT Pro D8-B [internal ref] proxy (four leaves, one parameter q); placed at the model opening {MARK} (A101-R0); the tender prints no mechanism",
 "station9_stage": "B",
 "station9_evidence": "MODEL position (opening {MARK} centre and width) | INFERRED jamb registration at the wall line y 3323 (Pro D8-B, Neon MuJoCo) | ASSUMED proxy leaves, not FF300 | ASSUMED (maker's literature) 57.15 mm thickness",
 "station9_label_status": "visualization proxy; FF300 hinge offsets, trolleys, arms, masses and stop are NEEDS (shop drawings)",
 "station9_note": "The model keeps the door closed (fold_q 0). [internal ref] steps fold_q through its range with the engine's clash checks; results are on the opening as station9.bd_* values."
};
const OPENING_VALUES: Record<string, Record<string, string>> = {
 "D1117-A": {
  "station9.bd_part": "RAN: s9bd-door-d1117-a (type s9bd-type-fourfold-proxy) is one MutinyBIM part: 4 leaves, each a sketch whose corners are formulas of one parameter fold_q (0 closed, 1 stacked). The model keeps it closed. GPT Pro D8-B proxy dimensions, all ASSUMED; not the FF300 mechanism, whose hinge offsets, trolleys, arms, masses and stop are NEEDS (shop drawings).",
  "station9.bd_clear_width_mm": "RAN (the part's own formula, checked against its mesh): projected clear width q 0: 0.0; q 0.25: 280.8; q 0.5: 1168.0; q 0.75: 2526.5; q 1: 4149.5 mm. Vehicle passage between the leaves, not a free or flow area. Inputs ASSUMED (Pro D8-B proxy).",
  "station9.bd_reach_mm": "RAN: reach into the bay q 0: 57.2; q 0.25: 460.7; q 0.5: 794.2; q 0.75: 1006.7; q 1: 1066.0 mm. Fully stacked (q 1): two stacks 114.3 mm wide at the jambs. Inputs ASSUMED (Pro D8-B proxy).",
  "station9.bd_swept_envelope": "RAN: swept box over the whole range, door-local x -57.1 to 4324.2, y 0 to 1067.5 (deepest at 86.9 deg), z 0 to 4267 mm; at D1117-A world x 11632.4 to 16013.7, y 3323 to 4390.5. Held in the part as travel position \"sweep\". Inputs ASSUMED.",
  "station9.bd_clash_engine": "RAN (pinned engine 1012e9c, manifold solids, 901 states 0.1 deg apart, clash-hard over 1 mm, all five doors): door operator controllers ctrl-1 25.6-63.2 deg, ctrl-2 25.3-62.7 deg, ctrl-3 26.2-64.2 deg, ctrl-4 26.2-64.3 deg, ctrl-5 clear. The host wall reads as an overlap at every state: the lint tests a wall with no opening cut (engine limit, not a clash).",
  "station9.bd_clash_exact": "RAN (independent exact check, same states, opening cut from the host wall): this door's controller ctrl-1 25.6-63.2 deg, 57.2 mm deep. Nearest other bodies at D1117-A (mm): GDO-1A 100.0, GDO-1B 100.0, s9ac-bollard-bay-in-4w 102.0, s9sl-bollard-in-w 103.0.",
  "station9.bd_vs_pro": "Pro D8-B (computed): 4 overlaps (ctrl-1 to 4), 21 within 150 mm. All 21 rerun here; the engine reports 15 (the 6 bollards are components, which it can't see) and adds 21 that Pro's inputs lacked. Rows: [internal ref].",
  "station9.bd_registration": "INFERRED jamb axes on the wall line y 3323 (Pro D8-B, Neon): controllers 25.3-64.4 deg, inside bollards 102.0-103.0 mm, jamb leaves up to 57.2 mm into the pier (0.1-90 deg). RAN with the axes on the inside face y 3423 instead: controllers 20.2-66.2 deg, bollards 2.0-3.0 mm, jamb leaves flush with the wall's inside face, no overlap. Both kept; the shop drawings decide. Conflict open.",
  "station9.bd_pier": "RAN (independent check, opening cut): with the axes on the wall line at the opening's edges, each jamb leaf's thickness enters the wall pier, up to 57.2 mm into the pier (0.1-90 deg). The proxy has no hinge offset (FF300-1 shows 8 in, maker's literature), and the model opening is the nominal 4267 while A101's fold-stack span is about 4867 (TF-33). Conflict open.",
  "station9.bd_zones": "RAN (engine clearance-intrusion on the part's travel envelopes at D1117-A): swept box: GDO-1-CTRL, wall-95da213a65f966d5-1; maker reservation (ASSUMED, FF300-1): GDO-2 station, s9fp-p-L1-014-s1, wall-551b96b8ff1669e4-1, wall-95da213a65f966d5-1. Walls inside an envelope include the opening-blind host wall prism.",
  "station9.bd_apparatus": "RAN: the apparatus in this bay (s9fn-fleet-fi9-bay1, ASSUMED placement 3 m back) is 2241 mm from the leaves at their nearest over the whole range. The projected clear width passes its ASSUMED 2030 mm body at q 0.6662 (no mirrors or margin; q is not time).",
  "station9.bd_labels": "RAN = computed by [internal ref] on the chain model (fingerprint 98847ba02139a9ca) with MutinyBIM 1012e9c. Proxy dimensions ASSUMED (Pro D8-B); leaf thickness ASSUMED (maker's literature, FF300-1); jamb registration INFERRED from MODEL; nothing here is PRINTED. The tender prints no mechanism.",
  "station9.bd_ref": "[internal ref] (summary and rows); [internal ref] (harness); part definition [internal ref]"
 },
 "D1117-B": {
  "station9.bd_part": "RAN: s9bd-door-d1117-b (type s9bd-type-fourfold-proxy) is one MutinyBIM part: 4 leaves, each a sketch whose corners are formulas of one parameter fold_q (0 closed, 1 stacked). The model keeps it closed. GPT Pro D8-B proxy dimensions, all ASSUMED; not the FF300 mechanism, whose hinge offsets, trolleys, arms, masses and stop are NEEDS (shop drawings).",
  "station9.bd_clear_width_mm": "RAN (the part's own formula, checked against its mesh): projected clear width q 0: 0.0; q 0.25: 280.8; q 0.5: 1168.0; q 0.75: 2526.5; q 1: 4149.5 mm. Vehicle passage between the leaves, not a free or flow area. Inputs ASSUMED (Pro D8-B proxy).",
  "station9.bd_reach_mm": "RAN: reach into the bay q 0: 57.2; q 0.25: 460.7; q 0.5: 794.2; q 0.75: 1006.7; q 1: 1066.0 mm. Fully stacked (q 1): two stacks 114.3 mm wide at the jambs. Inputs ASSUMED (Pro D8-B proxy).",
  "station9.bd_swept_envelope": "RAN: swept box over the whole range, door-local x -57.1 to 4324.2, y 0 to 1067.5 (deepest at 86.9 deg), z 0 to 4267 mm; at D1117-B world x 16503.4 to 20884.7, y 3323 to 4390.5. Held in the part as travel position \"sweep\". Inputs ASSUMED.",
  "station9.bd_clash_engine": "RAN (pinned engine 1012e9c, manifold solids, 901 states 0.1 deg apart, clash-hard over 1 mm, all five doors): door operator controllers ctrl-1 25.6-63.2 deg, ctrl-2 25.3-62.7 deg, ctrl-3 26.2-64.2 deg, ctrl-4 26.2-64.3 deg, ctrl-5 clear. The host wall reads as an overlap at every state: the lint tests a wall with no opening cut (engine limit, not a clash).",
  "station9.bd_clash_exact": "RAN (independent exact check, same states, opening cut from the host wall): this door's controller ctrl-2 25.3-62.7 deg, 57.2 mm deep. Nearest other bodies at D1117-B (mm): GDO-2A 100.0, GDO-2B 100.0, s9ac-bollard-bay-in-5w 102.0, Bollard GDO-2 103.0.",
  "station9.bd_vs_pro": "Pro D8-B (computed): 4 overlaps (ctrl-1 to 4), 21 within 150 mm. All 21 rerun here; the engine reports 15 (the 6 bollards are components, which it can't see) and adds 21 that Pro's inputs lacked. Rows: [internal ref].",
  "station9.bd_registration": "INFERRED jamb axes on the wall line y 3323 (Pro D8-B, Neon): controllers 25.3-64.4 deg, inside bollards 102.0-103.0 mm, jamb leaves up to 57.2 mm into the pier (0.1-90 deg). RAN with the axes on the inside face y 3423 instead: controllers 20.2-66.2 deg, bollards 2.0-3.0 mm, jamb leaves flush with the wall's inside face, no overlap. Both kept; the shop drawings decide. Conflict open.",
  "station9.bd_pier": "RAN (independent check, opening cut): with the axes on the wall line at the opening's edges, each jamb leaf's thickness enters the wall pier, up to 57.2 mm into the pier (0.1-90 deg). The proxy has no hinge offset (FF300-1 shows 8 in, maker's literature), and the model opening is the nominal 4267 while A101's fold-stack span is about 4867 (TF-33). Conflict open.",
  "station9.bd_zones": "RAN (engine clearance-intrusion on the part's travel envelopes at D1117-B): swept box: GDO-2-CTRL, wall-551b96b8ff1669e4-1; maker reservation (ASSUMED, FF300-1): Bollard GDO-2, GDO-2 station, GDO-3 station, wall-1d0732b5e221af5e-1, wall-95da213a65f966d5-1, wall-551b96b8ff1669e4-1. Walls inside an envelope include the opening-blind host wall prism.",
  "station9.bd_apparatus": "RAN: the apparatus in this bay (s9fn-fleet-e9-r9-bay2, ASSUMED placement 3 m back) is 2171 mm from the leaves at their nearest over the whole range. The projected clear width passes its ASSUMED 2550 mm body at q 0.7538 (no mirrors or margin; q is not time).",
  "station9.bd_labels": "RAN = computed by [internal ref] on the chain model (fingerprint 98847ba02139a9ca) with MutinyBIM 1012e9c. Proxy dimensions ASSUMED (Pro D8-B); leaf thickness ASSUMED (maker's literature, FF300-1); jamb registration INFERRED from MODEL; nothing here is PRINTED. The tender prints no mechanism.",
  "station9.bd_ref": "[internal ref] (summary and rows); [internal ref] (harness); part definition [internal ref]"
 },
 "D1117-C": {
  "station9.bd_part": "RAN: s9bd-door-d1117-c (type s9bd-type-fourfold-proxy) is one MutinyBIM part: 4 leaves, each a sketch whose corners are formulas of one parameter fold_q (0 closed, 1 stacked). The model keeps it closed. GPT Pro D8-B proxy dimensions, all ASSUMED; not the FF300 mechanism, whose hinge offsets, trolleys, arms, masses and stop are NEEDS (shop drawings).",
  "station9.bd_clear_width_mm": "RAN (the part's own formula, checked against its mesh): projected clear width q 0: 0.0; q 0.25: 280.8; q 0.5: 1168.0; q 0.75: 2526.5; q 1: 4149.5 mm. Vehicle passage between the leaves, not a free or flow area. Inputs ASSUMED (Pro D8-B proxy).",
  "station9.bd_reach_mm": "RAN: reach into the bay q 0: 57.2; q 0.25: 460.7; q 0.5: 794.2; q 0.75: 1006.7; q 1: 1066.0 mm. Fully stacked (q 1): two stacks 114.3 mm wide at the jambs. Inputs ASSUMED (Pro D8-B proxy).",
  "station9.bd_swept_envelope": "RAN: swept box over the whole range, door-local x -57.1 to 4324.2, y 0 to 1067.5 (deepest at 86.9 deg), z 0 to 4267 mm; at D1117-C world x 21379.4 to 25760.7, y 3323 to 4390.5. Held in the part as travel position \"sweep\". Inputs ASSUMED.",
  "station9.bd_clash_engine": "RAN (pinned engine 1012e9c, manifold solids, 901 states 0.1 deg apart, clash-hard over 1 mm, all five doors): door operator controllers ctrl-1 25.6-63.2 deg, ctrl-2 25.3-62.7 deg, ctrl-3 26.2-64.2 deg, ctrl-4 26.2-64.3 deg, ctrl-5 clear. The host wall reads as an overlap at every state: the lint tests a wall with no opening cut (engine limit, not a clash).",
  "station9.bd_clash_exact": "RAN (independent exact check, same states, opening cut from the host wall): this door's controller ctrl-3 26.1-64.2 deg, 57.2 mm deep. Nearest other bodies at D1117-C (mm): GDO-3A 100.0, GDO-3B 100.0, s9ac-bollard-bay-in-6w 102.0, Bollard GDO-3 103.0.",
  "station9.bd_vs_pro": "Pro D8-B (computed): 4 overlaps (ctrl-1 to 4), 21 within 150 mm. All 21 rerun here; the engine reports 15 (the 6 bollards are components, which it can't see) and adds 21 that Pro's inputs lacked. Rows: [internal ref].",
  "station9.bd_registration": "INFERRED jamb axes on the wall line y 3323 (Pro D8-B, Neon): controllers 25.3-64.4 deg, inside bollards 102.0-103.0 mm, jamb leaves up to 57.2 mm into the pier (0.1-90 deg). RAN with the axes on the inside face y 3423 instead: controllers 20.2-66.2 deg, bollards 2.0-3.0 mm, jamb leaves flush with the wall's inside face, no overlap. Both kept; the shop drawings decide. Conflict open.",
  "station9.bd_pier": "RAN (independent check, opening cut): with the axes on the wall line at the opening's edges, each jamb leaf's thickness enters the wall pier, up to 57.2 mm into the pier (0.1-90 deg). The proxy has no hinge offset (FF300-1 shows 8 in, maker's literature), and the model opening is the nominal 4267 while A101's fold-stack span is about 4867 (TF-33). Conflict open.",
  "station9.bd_zones": "RAN (engine clearance-intrusion on the part's travel envelopes at D1117-C): swept box: GDO-3-CTRL, wall-1d0732b5e221af5e-1; maker reservation (ASSUMED, FF300-1): Bollard GDO-3, GDO-3 station, GDO-4 station, wall-551b96b8ff1669e4-1, wall-cbb2d3247b93d38c-1, wall-1d0732b5e221af5e-1. Walls inside an envelope include the opening-blind host wall prism.",
  "station9.bd_apparatus": "RAN: the apparatus in this bay (s9fn-fleet-e9-r9-bay3, ASSUMED placement 3 m back) is 2171 mm from the leaves at their nearest over the whole range. The projected clear width passes its ASSUMED 2550 mm body at q 0.7538 (no mirrors or margin; q is not time).",
  "station9.bd_labels": "RAN = computed by [internal ref] on the chain model (fingerprint 98847ba02139a9ca) with MutinyBIM 1012e9c. Proxy dimensions ASSUMED (Pro D8-B); leaf thickness ASSUMED (maker's literature, FF300-1); jamb registration INFERRED from MODEL; nothing here is PRINTED. The tender prints no mechanism.",
  "station9.bd_ref": "[internal ref] (summary and rows); [internal ref] (harness); part definition [internal ref]"
 },
 "D1117-D": {
  "station9.bd_part": "RAN: s9bd-door-d1117-d (type s9bd-type-fourfold-proxy) is one MutinyBIM part: 4 leaves, each a sketch whose corners are formulas of one parameter fold_q (0 closed, 1 stacked). The model keeps it closed. GPT Pro D8-B proxy dimensions, all ASSUMED; not the FF300 mechanism, whose hinge offsets, trolleys, arms, masses and stop are NEEDS (shop drawings).",
  "station9.bd_clear_width_mm": "RAN (the part's own formula, checked against its mesh): projected clear width q 0: 0.0; q 0.25: 280.8; q 0.5: 1168.0; q 0.75: 2526.5; q 1: 4149.5 mm. Vehicle passage between the leaves, not a free or flow area. Inputs ASSUMED (Pro D8-B proxy).",
  "station9.bd_reach_mm": "RAN: reach into the bay q 0: 57.2; q 0.25: 460.7; q 0.5: 794.2; q 0.75: 1006.7; q 1: 1066.0 mm. Fully stacked (q 1): two stacks 114.3 mm wide at the jambs. Inputs ASSUMED (Pro D8-B proxy).",
  "station9.bd_swept_envelope": "RAN: swept box over the whole range, door-local x -57.1 to 4324.2, y 0 to 1067.5 (deepest at 86.9 deg), z 0 to 4267 mm; at D1117-D world x 26256.4 to 30637.7, y 3323 to 4390.5. Held in the part as travel position \"sweep\". Inputs ASSUMED.",
  "station9.bd_clash_engine": "RAN (pinned engine 1012e9c, manifold solids, 901 states 0.1 deg apart, clash-hard over 1 mm, all five doors): door operator controllers ctrl-1 25.6-63.2 deg, ctrl-2 25.3-62.7 deg, ctrl-3 26.2-64.2 deg, ctrl-4 26.2-64.3 deg, ctrl-5 clear. The host wall reads as an overlap at every state: the lint tests a wall with no opening cut (engine limit, not a clash).",
  "station9.bd_clash_exact": "RAN (independent exact check, same states, opening cut from the host wall): this door's controller ctrl-4 26.2-64.4 deg, 57.2 mm deep. Nearest other bodies at D1117-D (mm): GDO-4A 100.0, GDO-4B 100.0, s9ac-bollard-bay-in-7w 102.0, Bollard GDO-4 103.0.",
  "station9.bd_vs_pro": "Pro D8-B (computed): 4 overlaps (ctrl-1 to 4), 21 within 150 mm. All 21 rerun here; the engine reports 15 (the 6 bollards are components, which it can't see) and adds 21 that Pro's inputs lacked. Rows: [internal ref].",
  "station9.bd_registration": "INFERRED jamb axes on the wall line y 3323 (Pro D8-B, Neon): controllers 25.3-64.4 deg, inside bollards 102.0-103.0 mm, jamb leaves up to 57.2 mm into the pier (0.1-90 deg). RAN with the axes on the inside face y 3423 instead: controllers 20.2-66.2 deg, bollards 2.0-3.0 mm, jamb leaves flush with the wall's inside face, no overlap. Both kept; the shop drawings decide. Conflict open.",
  "station9.bd_pier": "RAN (independent check, opening cut): with the axes on the wall line at the opening's edges, each jamb leaf's thickness enters the wall pier, up to 57.2 mm into the pier (0.1-90 deg). The proxy has no hinge offset (FF300-1 shows 8 in, maker's literature), and the model opening is the nominal 4267 while A101's fold-stack span is about 4867 (TF-33). Conflict open.",
  "station9.bd_zones": "RAN (engine clearance-intrusion on the part's travel envelopes at D1117-D): swept box: GDO-4-CTRL, wall-cbb2d3247b93d38c-1; maker reservation (ASSUMED, FF300-1): Bollard GDO-4, GDO-4 station, GDO-5 station, wall-1d0732b5e221af5e-1, wall-c606f75f727c55d1-1, wall-cbb2d3247b93d38c-1. Walls inside an envelope include the opening-blind host wall prism.",
  "station9.bd_apparatus": "RAN: the apparatus in this bay (s9fn-fleet-hm9-bay4, ASSUMED placement 3 m back) is 2170 mm from the leaves at their nearest over the whole range. The projected clear width passes its ASSUMED 2550 mm body at q 0.7538 (no mirrors or margin; q is not time).",
  "station9.bd_labels": "RAN = computed by [internal ref] on the chain model (fingerprint 98847ba02139a9ca) with MutinyBIM 1012e9c. Proxy dimensions ASSUMED (Pro D8-B); leaf thickness ASSUMED (maker's literature, FF300-1); jamb registration INFERRED from MODEL; nothing here is PRINTED. The tender prints no mechanism.",
  "station9.bd_ref": "[internal ref] (summary and rows); [internal ref] (harness); part definition [internal ref]"
 },
 "D1117-E": {
  "station9.bd_part": "RAN: s9bd-door-d1117-e (type s9bd-type-fourfold-proxy) is one MutinyBIM part: 4 leaves, each a sketch whose corners are formulas of one parameter fold_q (0 closed, 1 stacked). The model keeps it closed. GPT Pro D8-B proxy dimensions, all ASSUMED; not the FF300 mechanism, whose hinge offsets, trolleys, arms, masses and stop are NEEDS (shop drawings).",
  "station9.bd_clear_width_mm": "RAN (the part's own formula, checked against its mesh): projected clear width q 0: 0.0; q 0.25: 280.8; q 0.5: 1168.0; q 0.75: 2526.5; q 1: 4149.5 mm. Vehicle passage between the leaves, not a free or flow area. Inputs ASSUMED (Pro D8-B proxy).",
  "station9.bd_reach_mm": "RAN: reach into the bay q 0: 57.2; q 0.25: 460.7; q 0.5: 794.2; q 0.75: 1006.7; q 1: 1066.0 mm. Fully stacked (q 1): two stacks 114.3 mm wide at the jambs. Inputs ASSUMED (Pro D8-B proxy).",
  "station9.bd_swept_envelope": "RAN: swept box over the whole range, door-local x -57.1 to 4324.2, y 0 to 1067.5 (deepest at 86.9 deg), z 0 to 4267 mm; at D1117-E world x 31128.4 to 35509.7, y 3323 to 4390.5. Held in the part as travel position \"sweep\". Inputs ASSUMED.",
  "station9.bd_clash_engine": "RAN (pinned engine 1012e9c, manifold solids, 901 states 0.1 deg apart, clash-hard over 1 mm, all five doors): door operator controllers ctrl-1 25.6-63.2 deg, ctrl-2 25.3-62.7 deg, ctrl-3 26.2-64.2 deg, ctrl-4 26.2-64.3 deg, ctrl-5 clear. The host wall reads as an overlap at every state: the lint tests a wall with no opening cut (engine limit, not a clash).",
  "station9.bd_clash_exact": "RAN (independent exact check, same states, opening cut from the host wall): this door's controller ctrl-5 120.1 mm clear. Nearest other bodies at D1117-E (mm): s9fa-ep2-1-r1-pull-35459-4538 73.5, GDO-5A 100.0, GDO-5B 100.0, Bollard GDO-5 103.0.",
  "station9.bd_vs_pro": "Pro D8-B (computed): 4 overlaps (ctrl-1 to 4), 21 within 150 mm. All 21 rerun here; the engine reports 15 (the 6 bollards are components, which it can't see) and adds 21 that Pro's inputs lacked. Rows: [internal ref].",
  "station9.bd_registration": "INFERRED jamb axes on the wall line y 3323 (Pro D8-B, Neon): controllers 25.3-64.4 deg, inside bollards 102.0-103.0 mm, jamb leaves up to 57.2 mm into the pier (0.1-90 deg). RAN with the axes on the inside face y 3423 instead: controllers 20.2-66.2 deg, bollards 2.0-3.0 mm, jamb leaves flush with the wall's inside face, no overlap. Both kept; the shop drawings decide. Conflict open.",
  "station9.bd_pier": "RAN (independent check, opening cut): with the axes on the wall line at the opening's edges, each jamb leaf's thickness enters the wall pier, up to 57.2 mm into the pier (0.1-90 deg). The proxy has no hinge offset (FF300-1 shows 8 in, maker's literature), and the model opening is the nominal 4267 while A101's fold-stack span is about 4867 (TF-33). Conflict open.",
  "station9.bd_zones": "RAN (engine clearance-intrusion on the part's travel envelopes at D1117-E): swept box: GDO-5-CTRL, wall-c606f75f727c55d1-1; maker reservation (ASSUMED, FF300-1): Bollard GDO-5, GDO-5 station, F, GFS-1, wall-cbb2d3247b93d38c-1, wall-c606f75f727c55d1-1. Walls inside an envelope include the opening-blind host wall prism.",
  "station9.bd_apparatus": "RAN: the apparatus in this bay (s9fn-fleet-amb9-bay5, ASSUMED placement 3 m back) is 2190 mm from the leaves at their nearest over the whole range. The projected clear width passes its ASSUMED 2390 mm body at q 0.7275 (no mirrors or margin; q is not time).",
  "station9.bd_labels": "RAN = computed by [internal ref] on the chain model (fingerprint 98847ba02139a9ca) with MutinyBIM 1012e9c. Proxy dimensions ASSUMED (Pro D8-B); leaf thickness ASSUMED (maker's literature, FF300-1); jamb registration INFERRED from MODEL; nothing here is PRINTED. The tender prints no mechanism.",
  "station9.bd_ref": "[internal ref] (summary and rows); [internal ref] (harness); part definition [internal ref]"
 }
};

// Key-order-free comparison: the kernel may store a definition with its keys in schema order.
const canon = (v: unknown): string => Array.isArray(v) ? "[" + v.map(canon).join(",") + "]" : v && typeof v === "object" ? "{" + Object.keys(v as object).sort().map((k) => JSON.stringify(k) + ":" + canon((v as Record<string, unknown>)[k])).join(",") + "}" : JSON.stringify(v);

export default defineScript({
  kind: "layout",
  // "wall" is read only so the opening's host is in the slice: without it, editing the opening is refused as hosted on a wall that "does not exist" (RA-20).
  reads: { levels: true, kinds: ["opening", "part", "wall"], partTypes: ["s9bd-type-*"] },
  parameters: {},
  run(ctx) {
    ctx.label("Station 9 bay doors: D1117-A to E as four-fold parametric parts");
    const main = ctx.model.levels().find((l) => l.name === "Main floor");
    if (!main) throw new Error("Bay door: no Main floor level.");
    const W = DEF.typeValues.opening_width as number;
    const old = ctx.model.find(TYPE_ID) as unknown as { kind?: string; definition?: unknown } | undefined;
    const typeSaved = old?.kind !== "part_type" || canon(old.definition) !== canon(DEF);
    if (typeSaved) ctx.edit({ type: "save_part_types", label: "Station 9 bay doors (four-fold proxy)", types: [{ typeId: TYPE_ID, definition: DEF }] } as never);
    type Opening = { id: string; mark?: string; width?: number; position?: { x: number; y: number }; values?: Record<string, unknown> };
    const openings = ctx.model.ofKind("opening") as unknown as Opening[];
    const placed: string[] = [], kept: string[] = [], valued: string[] = [];
    for (const d of DOORS) {
      const o = openings.filter((x) => x.mark === d.mark && String(x.values?.["station9.source"] ?? "").startsWith("A101-R0 " + d.mark));
      if (o.length !== 1 || !o[0].position) throw new Error("Bay door: expected one opening " + d.mark + " from A101-R0, found " + o.length);
      const op = o[0];
      // The proxy's jamb axes are W apart about the opening centre; the step refuses rather than place a door that doesn't fit.
      if (Math.abs((op.width ?? 0) - W) > 0.5) throw new Error("Bay door: " + d.mark + " is " + op.width + " mm wide in the model; the part type is " + W + " mm (change the type or the opening, not both).");
      if (Math.abs(op.position!.y - 3323) > 0.5) throw new Error("Bay door: " + d.mark + " is not on the south bay wall line y 3323 (found " + op.position!.y + "); the registration assumes it.");
      if (ctx.model.find(d.id)) kept.push(d.id);
      else {
        ctx.edit({ type: "place_part", partId: d.id, typeId: TYPE_ID, levelId: main.id, position: { x: op.position!.x - W / 2, y: op.position!.y }, offsetMm: 0, rotationDeg: 0, mark: d.mark + " leaves (proxy)", values: { fold_q: 0, ...Object.fromEntries(Object.entries(PROVENANCE).map(([k, v]) => [k, v.split("{MARK}").join(d.mark)])) } } as never);
        placed.push(d.id);
      }
      const want = OPENING_VALUES[d.mark] ?? {};
      const diff = Object.fromEntries(Object.entries(want).filter(([k, v]) => (op.values?.[k] ?? null) !== v));
      if (Object.keys(diff).length) { ctx.edit({ type: "set_element_values", elementIds: [op.id], values: diff } as never); valued.push(op.id); }
    }
    ctx.report("Station 9 bay doors (s9bd-)", { typeSaved, placed, kept, openingsValued: valued });
  },
});
