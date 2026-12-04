// Generated from the Station 9 tender reads; the generator is not part of this folder. Do not edit by hand.
// Station 9 Stage B (tender 543-2022B + Addenda 1-3) mechanical & trades step (MutinyBIM 17cbbcc):
//   1. Native MutinyBIM thermal, makeup-air (M7.1/M7.2-R1 ERV 85% / Day Room 203), and duct-friction calcs.
//   2. Stage B M-sheet mechanical equipment (Tempeff RGSP 1800/1200 ERVs, FHP WSHPs incl. HP-8A/8B explicit DAY ROOM,
//      gas MUAs + CU-1, B-1 35% glycol, UH-4/5 gas unit heaters, P-1A/1B, EF-1..4, F-1..6 skylight/soffit fans).
//      Values and positions from [internal ref] (14 positions read from MH2.1-R1/MH2.2-R0,
//      12 carried from stage A and 2 typed with no sheet, both ASSUMED).
//   3. Stage B salvaged-wood modeled coverage (DED-1: EW2, EW2A, S2, S3, N/E entry canopies = 147.800 m2 net).
//   4. Read-only audit of Stage B structural wood roof-deck slabs if present.
import { defineScript, building, routes, units } from "@permitzip/bim-script";

const MEP = {"constants":{"OPERATIONAL_SHIFT_OCCUPANTS":12,"LOUNGE_OCC_STAGEA":33,"SCHEDULED_HP8_OA_LS":60,"INDOOR_TEMP_C":21,"OUTDOOR_TEMPS_C":[-35,-33,-25,-15,0],"ERV_EFFS":[0.75,0.85],"LOUNGE_FACTOR_M2":1.85},"thermal":{"wall":[["architecture.brick_red",90],["architecture.batt_insulation",175],["architecture.gypsum_partition",16]],"roof":[["architecture.cedar_siding",65],["architecture.batt_insulation",250],["architecture.standing_seam_metal",1]]},"ductCalcs":{"erv1Trunk16x16":{"cfm":1600,"width_in":16,"height_in":16,"material":"galvanized","altitude_ft":784,"air_temp_f":54},"erv2Trunk16x14":{"cfm":950,"width_in":16,"height_in":14,"material":"galvanized","altitude_ft":784,"air_temp_f":54}},"partTypes":[{"typeId":"s9mep-type-erv","familyName":"Energy recovery ventilator (Tempeff RGSP 1800/1200)","typeName":"Stage B M7.1-R0 balanced reversing-core ERV (85% sensible)","L":1511,"W":851,"H":2099,"typeValues":{"sensible_eff_pct":85,"sheet_source":"M7.1-R0 / M7.3-R0"}},{"typeId":"s9mep-type-wshp","familyName":"Water-to-air heat pump (FHP LV-series)","typeName":"Zone GSHP console (CAN/CSA-C13256-1 COP >= 3.1 H @ 0C EWT)","L":1092,"W":559,"H":457,"typeValues":{"model_name":"FHP LV-series","sheet_source":"M7.1-R0 / MH2.1-R1 / MH2.2-R0","min_heating_cop":3.1}},{"typeId":"s9mep-type-hp13","familyName":"Water-to-air heat pump (FHP EC181)","typeName":"6000 CFM / 35.49 kW_th heating (Apparatus Bays, 42 GPM)","L":1334,"W":813,"H":1778,"typeValues":{"supply_cfm":6000,"heating_kw":35.49,"cooling_kw":38.8,"flow_gpm":42,"sheet_source":"M7.1-R0 HP-13"}},{"typeId":"s9mep-type-mua","familyName":"Makeup air unit (Engineered Air HE70/C/O & FW42/HE20/O)","typeName":"Direct-fired natural gas MUA + DX cooling","L":3277,"W":1321,"H":1016,"typeValues":{"sheet_source":"M7.1-R0 MUA-1/2 (tender OBSERVED; release REPORTED)"}},{"typeId":"s9mep-type-fan","familyName":"Exhaust fan (Greenheck)","typeName":"Stage B M7.2-R1 exhaust fan","L":711,"W":711,"H":610,"typeValues":{"sheet_source":"M7.2-R1 (Add 2)"}},{"typeId":"s9mep-type-uh","familyName":"Unit heater, gas-fired (Reznor UBZ-350)","typeName":"103 kW in / 85 kW out / 5977 CFM (tender OBSERVED; release REPORTED; as-built NOT FOUND)","L":1100,"W":900,"H":900,"typeValues":{"heating_kw":85,"supply_cfm":5977,"sheet_source":"M7.2-R1 UH-4/UH-5"}},{"typeId":"s9mep-type-boiler","familyName":"Hydronic boiler, gas (Triangle Tube SOLO 399)","typeName":"117 kW in / 97 kW out, 35% prop glycol (E6.4 typos ELECTRIC)","L":610,"W":610,"H":1016,"typeValues":{"heating_kw":97,"gpm":29,"sheet_source":"M7.1-R0 B-1"}},{"typeId":"s9mep-type-pump","familyName":"Hydronic pump w/ VFD (P-1A/P-1B)","typeName":"150 GPM @ 80 ft, 7.5 HP 208V/3ph","L":900,"W":400,"H":620,"typeValues":{"gpm":150,"motor_hp":7.5,"sheet_source":"M7.2-R1 P-1A/1B"}},{"typeId":"s9mep-type-wshp-ww","familyName":"Water-to-water heat pump (Bosch FHP WW120-3USC)","typeName":"WSHP-1 (29.8 kW_th @ 3.5 COP, HCC-1 & DHW preheat)","L":950,"W":760,"H":1150,"typeValues":{"heating_kw":29.84,"cop":3.5,"load_gpm":23,"source_gpm":28,"sheet_source":"M7.1-R0 WSHP-1"}},{"typeId":"s9mep-type-cu","familyName":"Split DX Condensing Unit (Engineered Air CU93)","typeName":"CU-1 (10.5 ton / 37 kW cooling, 11 EER, serves MUA-2)","L":2007,"W":1041,"H":1143,"typeValues":{"cooling_kw":37,"eer":11,"sheet_source":"M7.1-R0 CU-1"}}],"drawnTypes":[{"typeId":"s9mep-type-mua2-drawn","base":"s9mep-type-mua","typeName":"MUA-2 3277 x 1321 x 1016 mm (M7.1); supply collar on top at the north end, intake at the south end (M3.1)","connectors":[{"id":"sa_out","label":"Supply","domain":"duct","systemKind":"supply_air","position":[1551,24,1016],"direction":[0,0,1],"shape":"rect","width":650,"height":550,"endType":"mechanical.flanged","flow":{"param":"makeup_air_cfm"}},{"id":"oa_in","label":"Outdoor air","domain":"duct","systemKind":"outside_air","position":[-1638,0,500],"direction":[-1,0,0],"shape":"rect","width":914,"height":457,"endType":"mechanical.flanged","flow":{"param":"makeup_air_cfm"},"flowDirection":"in","intake":"louver"}]},{"typeId":"s9mep-type-mua1-drawn","base":"s9mep-type-mua","typeName":"MUA-1 3277 x 1321 x 1016 mm (base type size); supply collar on its underside over the MH2.2 key note 7 riser, intake at the north end (M1.2)","connectors":[{"id":"sa_out","label":"Supply","domain":"duct","systemKind":"supply_air","position":[1539,267,0],"direction":[0,0,-1],"shape":"rect","width":600,"height":200,"endType":"mechanical.flanged","flow":{"param":"makeup_air_cfm"}},{"id":"oa_in","label":"Outdoor air","domain":"duct","systemKind":"outside_air","position":[1638,0,500],"direction":[1,0,0],"shape":"rect","width":914,"height":457,"endType":"mechanical.flanged","flow":{"param":"makeup_air_cfm"},"flowDirection":"in","intake":"hood"}]}],"airTypes":[{"typeId":"s9mep-type-hp-6b-air","base":"s9mep-type-wshp","typeName":"Zone GSHP console (CAN/CSA-C13256-1 COP >= 3.1 H @ 0C EWT) (HP-6B, drawn outlet)","conn":{"id":"supply","label":"Supply","domain":"duct","systemKind":"supply_air","position":[546,26,228.5],"direction":[1,0,0],"shape":"round","diameter":300,"endType":"mechanical.flanged"},"hconns":[{"id":"hws","label":"Loop supply (GHS)","domain":"pipe","systemKind":"hydronic_supply","position":[-583,-71,234],"direction":[-1,0,0],"shape":"round","diameter":32,"endType":"plumbing.threaded"},{"id":"hwr","label":"Loop return (GHR)","domain":"pipe","systemKind":"hydronic_return","position":[-582,76,234],"direction":[-1,0,0],"shape":"round","diameter":32,"endType":"plumbing.threaded"}]},{"typeId":"s9mep-type-hp-8b-air","base":"s9mep-type-wshp","typeName":"Zone GSHP console (CAN/CSA-C13256-1 COP >= 3.1 H @ 0C EWT) (HP-8B, drawn outlet)","conn":{"id":"supply","label":"Supply","domain":"duct","systemKind":"supply_air","position":[546,25,228.5],"direction":[1,0,0],"shape":"round","diameter":300,"endType":"mechanical.flanged"},"hconns":[{"id":"hws","label":"Loop supply (GHS)","domain":"pipe","systemKind":"hydronic_supply","position":[595,-147,179],"direction":[1,0,0],"shape":"round","diameter":32,"endType":"plumbing.threaded"},{"id":"hwr","label":"Loop return (GHR)","domain":"pipe","systemKind":"hydronic_return","position":[596,110,179],"direction":[1,0,0],"shape":"round","diameter":32,"endType":"plumbing.threaded"}]},{"typeId":"s9mep-type-hp-6a-air","base":"s9mep-type-wshp","typeName":"Zone GSHP console (CAN/CSA-C13256-1 COP >= 3.1 H @ 0C EWT) (HP-6A, drawn outlet)","conn":{"id":"supply","label":"Supply","domain":"duct","systemKind":"supply_air","position":[546,27,228.5],"direction":[1,0,0],"shape":"rect","width":250,"height":250,"endType":"mechanical.flanged"},"hconns":[{"id":"hws","label":"Loop supply (GHS)","domain":"pipe","systemKind":"hydronic_supply","position":[-342,-310,0],"direction":[0,0,-1],"shape":"round","diameter":32,"endType":"plumbing.threaded"},{"id":"hwr","label":"Loop return (GHR)","domain":"pipe","systemKind":"hydronic_return","position":[-564,-310,0],"direction":[0,0,-1],"shape":"round","diameter":32,"endType":"plumbing.threaded"}]},{"typeId":"s9mep-type-hp-7a-air","base":"s9mep-type-wshp","typeName":"Zone GSHP console (CAN/CSA-C13256-1 COP >= 3.1 H @ 0C EWT) (HP-7A, drawn outlet)","conn":{"id":"supply","label":"Supply","domain":"duct","systemKind":"supply_air","position":[546,26,228.5],"direction":[1,0,0],"shape":"rect","width":350,"height":250,"endType":"mechanical.flanged"},"hconns":[{"id":"hws","label":"Loop supply (GHS)","domain":"pipe","systemKind":"hydronic_supply","position":[281,318,0],"direction":[0,0,-1],"shape":"round","diameter":32,"endType":"plumbing.threaded"},{"id":"hwr","label":"Loop return (GHR)","domain":"pipe","systemKind":"hydronic_return","position":[447,318,0],"direction":[0,0,-1],"shape":"round","diameter":32,"endType":"plumbing.threaded"}]},{"typeId":"s9mep-type-hp-7b-air","base":"s9mep-type-wshp","typeName":"Zone GSHP console (CAN/CSA-C13256-1 COP >= 3.1 H @ 0C EWT) (HP-7B, drawn outlet)","conn":{"id":"supply","label":"Supply","domain":"duct","systemKind":"supply_air","position":[546,25,228.5],"direction":[1,0,0],"shape":"round","diameter":300,"endType":"mechanical.flanged"},"hconns":[{"id":"hws","label":"Loop supply (GHS)","domain":"pipe","systemKind":"hydronic_supply","position":[293,319,179],"direction":[0,1,0],"shape":"round","diameter":32,"endType":"plumbing.threaded"},{"id":"hwr","label":"Loop return (GHR)","domain":"pipe","systemKind":"hydronic_return","position":[459,319,179],"direction":[0,1,0],"shape":"round","diameter":32,"endType":"plumbing.threaded"}]},{"typeId":"s9mep-type-hp-8a-air","base":"s9mep-type-wshp","typeName":"Zone GSHP console (CAN/CSA-C13256-1 COP >= 3.1 H @ 0C EWT) (HP-8A, drawn outlet)","conn":{"id":"supply","label":"Supply","domain":"duct","systemKind":"supply_air","position":[546,25,228.5],"direction":[1,0,0],"shape":"round","diameter":300,"endType":"mechanical.flanged"},"hconns":[{"id":"hws","label":"Loop supply (GHS)","domain":"pipe","systemKind":"hydronic_supply","position":[600,84,179],"direction":[1,0,0],"shape":"round","diameter":32,"endType":"plumbing.threaded"},{"id":"hwr","label":"Loop return (GHR)","domain":"pipe","systemKind":"hydronic_return","position":[599,-68,179],"direction":[1,0,0],"shape":"round","diameter":32,"endType":"plumbing.threaded"}]}],"parts":[{"id":"s9mep-part-erv1","typeId":"s9mep-type-erv","level":"MECH","x":40793,"y":2717,"mark":"ERV-1","values":{"outdoor_cfm":1600,"exhaust_cfm":1600,"fan_kw":3.72,"model_name":"Tempeff RGSP 1800","serves":"Main & L2 zones"},"source":"position M3.1-R0 view 1; S103-R1: three-section unit outline pt 740.5-789.1 x 1032.6-1116.1 below the 400 X 400 / 750 X 475 ducts, at the ERV-1 leader end (pt 783.7, 1070.7); S103-R1 draws a box of that size there (third pass, [internal ref]); values M7.1-R0","evidence":"plan position and orientation OBSERVED; level OBSERVED (low-level view); height ASSUMED 0; schedule values OBSERVED on M7.1-R0; building: tender 543-2022B as issued for construction, not as-built","offsetMm":0,"rotationDeg":90},{"id":"s9mep-part-erv2","typeId":"s9mep-type-erv","level":"MECH","x":40788,"y":6255,"mark":"ERV-2","values":{"outdoor_cfm":950,"exhaust_cfm":950,"fan_kw":3.58,"model_name":"Tempeff RGSP 1200 (M7.1 950 vs M7.3 900 CFM)","serves":"Day Room/Kitchen/Fitness"},"source":"position M3.1-R0 view 1; S103-R1: unit outline pt 745.9-783.0 x 835.3-912.7 carrying the 550 X 350 / 450 X 550 / 550 X 350 connections; the ERV-2 leader ends on the wall line just east of it (pt 795.5, 872.3); S103-R1 draws the same three-section box (third pass, [internal ref]); values M7.1-R0","evidence":"plan position OBSERVED (the outline); which outline is ERV-2 INFERRED from the leader, which ends 0.2 m east of it; height ASSUMED 0; schedule values OBSERVED on M7.1-R0; building: tender 543-2022B as issued for construction, not as-built","offsetMm":0,"rotationDeg":90},{"id":"s9mep-part-hp13","typeId":"s9mep-type-hp13","level":"MECH","x":39780,"y":4996,"mark":"HP-13","values":{"serves":"APPARATUS BAYS (6000 CFM, 35.49 kW H)"},"source":"position M3.1-R0 view 1: grey unit outline pt 669.6-745.2 x 922.8-967.8 under the 600 X 700 duct, at the HP-13 tag's leader end (pt 744.9, 940.1) (third pass, [internal ref]); values M7.1-R0","evidence":"plan position OBSERVED; level OBSERVED (low-level view); height ASSUMED 0; schedule values OBSERVED on M7.1-R0; building: tender 543-2022B as issued for construction, not as-built","offsetMm":0,"rotationDeg":0},{"id":"s9mep-part-mua2","typeId":"s9mep-type-mua2-drawn","level":"MECH","x":36680,"y":5640,"mark":"MUA-2","values":{"makeup_air_cfm":4000,"heating_kw":152,"fan_kw":3.73,"fuel_type":"Natural gas (M7.1-R0)","makeup_air_tempering":"tempered","tempering_from_temp":-30,"tempering_to_temp":80,"serves":"APPARATUS BAY"},"source":"position M3.1-R0 view 1; S103-R1 (Addendum 3): M3.1 view 1: MUA-2 unit outline pt 497.8-553.0 x 881.6-994.4 on its grey pad pt 495.4-566.4 x 801.4-1008.8 (mm 36038-37291 x 3876-7537); S103-R1 'HOUSEKEEPING PAD' labelled MUA-2 WT=998 kg, mm 35964-37400 x 3758-7528. Centred on the pad, long side north-south as drawn (third pass, [internal ref]); values M7.1-R0; collars M3.1-R0 vie...","evidence":"plan position and orientation OBSERVED (M3.1 and S103-R1 agree within 0.1 m); on the hose wash mech floor (level OBSERVED: M3.1 low-level view), height above it ASSUMED 0; schedule values OBSERVED on M7.1-R0; building: tender 543-2022B as issued for construction, not as-built","offsetMm":0,"rotationDeg":90},{"id":"s9mep-part-mua1","typeId":"s9mep-type-mua1-drawn","level":"ROOF","x":9907,"y":18918,"mark":"MUA-1","values":{"makeup_air_cfm":1000,"heating_kw":38,"fan_kw":1.12,"fuel_type":"Natural gas + 4 ton DX (M7.1-R0)","makeup_air_tempering":"tempered","tempering_from_temp":-30,"tempering_to_temp":80,"serves":"KITCHEN"},"source":"position M1.2-R0: grey unit body pt 666.2-704.6 x 530.4-628.8, long side north-south, intake end to the north (third pass, [internal ref]); values M7.1-R0; collars MH2.2-R0 key note 7; M1.2-R0: seventh pass, riser register mua1: the 600 X 200 riser box at 736.62-759.06 x 502.14-508.14 pt (MH2.2) lies inside MUA-1's footprint; the supply collar sits on the unit's underside over i...","evidence":"plan position and orientation OBSERVED; height INFERRED: on its 610 mm curb (M1.2-R0 key note 5) on the S104-R1 2-ply 38 x 235 curb frame (top 108 023 in the structure step), underside 108 633 (seventh pass); schedule values OBSERVED on M7.1-R0; building: tender 543-2022B as issued for construction, not as-built","offsetMm":899,"rotationDeg":90},{"id":"s9mep-part-cu1","typeId":"s9mep-type-cu","level":"ROOF","x":33421,"y":10926,"mark":"CU-1","values":{},"source":"position M1.2-R0: grey unit outline pt 1336.6-1366.4 x 777.0-834.6 inside its curb outline, at the CU-1 leader end (pt 1343, 823.2) (third pass, [internal ref]); values type values only","evidence":"plan position and orientation OBSERVED; on the roof, height ASSUMED 0; schedule values OBSERVED on type values only; building: tender 543-2022B as issued for construction, not as-built","offsetMm":0,"rotationDeg":90},{"id":"s9mep-part-ef1","typeId":"s9mep-type-fan","level":"ROOF","x":24494,"y":12416,"mark":"EF-1","values":{"exhaust_cfm":4200,"fan_kw":1.49,"serves":"APPARATUS BAY"},"source":"position M1.2-R0: round fan symbol centre pt 1098.6, 763.6 at the EF-1 leader end (third pass, [internal ref]); values M7.2-R1","evidence":"plan position OBSERVED; on the roof, height ASSUMED 0; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built","offsetMm":0,"rotationDeg":0},{"id":"s9mep-part-ef2","typeId":"s9mep-type-fan","level":"ROOF","x":6772,"y":20443,"mark":"EF-2","values":{"exhaust_cfm":1000,"fan_kw":0.19,"serves":"KITCHEN HOOD"},"source":"position M1.2-R0: round fan symbol centre pt 596.6, 536.2 at the EF-2 leader end (third pass, [internal ref]); values M7.2-R1","evidence":"plan position OBSERVED; on the roof, height ASSUMED 0; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built","offsetMm":0,"rotationDeg":0},{"id":"s9mep-part-ef3","typeId":"s9mep-type-fan","level":"MECH","x":38594,"y":10206,"mark":"EF-3","values":{"exhaust_cfm":1800,"fan_kw":0.75,"serves":"LEVEL 2 MECH ROOM"},"source":"position M3.1-R0 view 2 (high level): grey fan outline pt 1426-1457 x 636-664 on the 450 X 350 duct, tag EF-3 below it; its line-voltage thermostat 'TL EF-3/UH-3' is on the north wall. MH2.2 shows no EF-3 in Hose Wash 220 (third pass, [internal ref]); values M7.2-R1","evidence":"plan position OBSERVED; high-level view, so high in the room, height ASSUMED 2400 mm above the mech floor; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built","offsetMm":2400,"rotationDeg":0},{"id":"s9mep-part-ef4","typeId":"s9mep-type-fan","level":"L1","x":39200,"y":21500,"offsetMm":2800,"mark":"EF-4","values":{"exhaust_cfm":4000,"fan_kw":0.56,"serves":"SCBA ROOM (Add 2 R1)"},"source":"position typed in the stage B builder, no sheet, ASSUMED (none (stage B builder code)); values M7.2-R1 ([internal ref])","evidence":"position ASSUMED; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built"},{"id":"s9mep-part-f1","typeId":"s9mep-type-fan","level":"ROOF","x":13688,"y":18775,"mark":"F-1","values":{"exhaust_cfm":200,"fan_kw":0.05,"serves":"SKYLIGHT (DED-3)"},"source":"position MH2.2-R0 key note 8: plan position kept (read from MH2.2 in stage B). Key note 8: 'PROVIDE FAN, SUSPENDED FROM ROOF STRUCTURE BETWEEN OWSJ'S AT UNDERSIDE OF ROOF DECK, TO VENTILATE SKYLIGHT' (third pass, [internal ref]); values M7.2-R1","evidence":"plan position OBSERVED; hung below the roof deck INFERRED from key note 8 (was on top of the roof); 650 mm below top of steel ASSUMED; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built","offsetMm":-650},{"id":"s9mep-part-f2","typeId":"s9mep-type-fan","level":"ROOF","x":18678,"y":18677,"mark":"F-2","values":{"exhaust_cfm":200,"fan_kw":0.05,"serves":"SKYLIGHT (DED-3)"},"source":"position MH2.2-R0 key note 8: plan position kept. Key note 8: fan suspended from roof structure between OWSJs at the underside of the roof deck (third pass, [internal ref]); values M7.2-R1","evidence":"plan position OBSERVED; hung below the roof deck INFERRED from key note 8; 650 mm below top of steel ASSUMED; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built","offsetMm":-650},{"id":"s9mep-part-f3","typeId":"s9mep-type-fan","level":"ROOF","x":23973,"y":18830,"mark":"F-3","values":{"exhaust_cfm":200,"fan_kw":0.05,"serves":"SKYLIGHT (DED-3)"},"source":"position MH2.2-R0 key note 8: plan position kept. Key note 8: fan suspended from roof structure between OWSJs at the underside of the roof deck (third pass, [internal ref]); values M7.2-R1","evidence":"plan position OBSERVED; hung below the roof deck INFERRED from key note 8; 650 mm below top of steel ASSUMED; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built","offsetMm":-650},{"id":"s9mep-part-f4","typeId":"s9mep-type-fan","level":"ROOF","x":28377,"y":18842,"mark":"F-4","values":{"exhaust_cfm":200,"fan_kw":0.05,"serves":"SKYLIGHT (DED-3)"},"source":"position MH2.2-R0 key note 8: plan position kept. Key note 8: fan suspended from roof structure between OWSJs at the underside of the roof deck (third pass, [internal ref]); values M7.2-R1","evidence":"plan position OBSERVED; hung below the roof deck INFERRED from key note 8; 650 mm below top of steel ASSUMED; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built","offsetMm":-650},{"id":"s9mep-part-f5","typeId":"s9mep-type-fan","level":"ROOF","x":33276,"y":18787,"mark":"F-5","values":{"exhaust_cfm":200,"fan_kw":0.05,"serves":"SKYLIGHT (DED-3)"},"source":"position MH2.2-R0 key note 8: plan position kept. Key note 8: fan suspended from roof structure between OWSJs at the underside of the roof deck (third pass, [internal ref]); values M7.2-R1","evidence":"plan position OBSERVED; hung below the roof deck INFERRED from key note 8; 650 mm below top of steel ASSUMED; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built","offsetMm":-650},{"id":"s9mep-part-f6","typeId":"s9mep-type-fan","level":"ROOF","x":33605,"y":2085,"offsetMm":-650,"mark":"F-6","values":{"exhaust_cfm":150,"fan_kw":0.14,"serves":"APPARATUS SOFFIT"},"source":"position MH2.2-R0 key note 18: inline fan outline centre pt 1450.6, 1047.3 (mm 33501, 2083), plan position kept. Key note 18: 'SUSPEND FAN FROM ROOF STRUCTURE WITHIN CAVITY' (the south soffit overhang cavity) (third pass, [internal ref]); values M7.2-R1","evidence":"plan position OBSERVED; in the soffit cavity hung from the roof structure INFERRED from key note 18 (was 4500 mm above the main floor); 650 mm below top of steel ASSUMED; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built"},{"id":"s9mep-part-hp8a","typeId":"s9mep-type-hp-8a-air","level":"L2","x":10442,"y":27631,"mark":"HP-8A","values":{"supply_cfm":600,"zone_oa_cfm":63,"heating_kw":3.37,"cooling_kw":2.14,"flow_gpm":5,"serves":"DAY ROOM (M7.1-R0 explicit)"},"source":"position MH2.2-R0 drawn outline 761.94, 277.32, 778.44, 309.54 pt (grey unit outline 16.5 x 32.2 pt = 559 x 1091 mm, the M7.1 HP-8A size; 300Ø leaves its south end); supply outlet at the drawn outlet (fifth pass, [internal ref]); values M7.1-R0","evidence":"plan position and turn OBSERVED on the drawn outline; supply outlet OBSERVED; height INFERRED from the duct it feeds (height INFERRED above the 3373 mm ceiling (A202-R0 tag \"3373 AFF / WOOD\", 5464 mm away), one height for the system); schedule values OBSERVED on M7.1-R0; building: tender 543-2022B as issued for construction, not as-built","rotationDeg":270,"offsetMm":3444.5},{"id":"s9mep-part-hp8b","typeId":"s9mep-type-hp-8b-air","level":"L1","x":3684,"y":27762,"mark":"HP-8B","values":{"supply_cfm":600,"zone_oa_cfm":63,"heating_kw":3.37,"cooling_kw":2.14,"flow_gpm":5,"serves":"DAY ROOM (M7.1-R0 explicit)"},"source":"position MH2.1-R1 drawn outline 554.7, 281.82, 586.92, 298.32 pt (grey unit outline 32.2 x 16.5 pt = 1091 x 559 mm north of Vestibule 107, the M7.1 HP-8B size; 300Ø leaves its east end; serves the Day Room (M7.1) through floor grilles above); supply outlet at the drawn outlet (fifth pass, [internal ref]); values M7.1-R0","evidence":"plan position and turn OBSERVED on the drawn outline; supply outlet OBSERVED; height INFERRED from the duct it feeds (height INFERRED above the 3048 mm ceiling (A201-R0 tag \"3048 AFF / ACT\", 626 mm away), one height for the system); schedule values OBSERVED on M7.1-R0; building: tender 543-2022B as issued for construction, not as-built","rotationDeg":0,"offsetMm":3119.5},{"id":"s9mep-part-hp7a","typeId":"s9mep-type-hp-7a-air","level":"L2","x":10088,"y":17471,"mark":"HP-7A","values":{"supply_cfm":800,"zone_oa_cfm":185,"heating_kw":4.34,"cooling_kw":4.98,"flow_gpm":6,"serves":"KITCHEN"},"source":"position MH2.2-R0 drawn outline 751.5, 577.14, 768, 609.36 pt (grey unit outline 16.5 x 32.2 pt = 559 x 1091 mm, the M7.1 HP-7A size; 350 X 250 leaves its south end through DH-5); supply outlet at the drawn outlet (fifth pass, [internal ref]); values M7.1-R0","evidence":"plan position and turn OBSERVED on the drawn outline; supply outlet OBSERVED; height INFERRED from the duct it feeds (height INFERRED from M6.2-R0 section 2 (HP-6A's 250 X 250 at 3 306 mm above the second floor): HP-7A sits in the same Fitness bulkhead between the 610 mm glulams (MH2.2 key note), no section cuts it; one height for the system); schedule values OBSERVED on M7.1-R0; building: tend...","rotationDeg":270,"offsetMm":3077.5},{"id":"s9mep-part-hp7b","typeId":"s9mep-type-hp-7b-air","level":"L2","x":10129,"y":12202,"mark":"HP-7B","values":{"supply_cfm":600,"zone_oa_cfm":140,"heating_kw":3.25,"cooling_kw":3.75,"flow_gpm":5,"serves":"KITCHEN"},"source":"position MH2.2-R0 drawn outline 752.7, 732.6, 769.2, 764.82 pt (grey unit outline 16.5 x 32.2 pt = 559 x 1091 mm, the M7.1 HP-7B size; 300Ø leaves its south end); supply outlet at the drawn outlet (fifth pass, [internal ref]); values M7.1-R0","evidence":"plan position and turn OBSERVED on the drawn outline; supply outlet OBSERVED; height INFERRED from the duct it feeds (height INFERRED above the 2590 mm ceiling (A202-R0 tag \"2590 AFF / ACT\", 3739 mm away), one height for the system); schedule values OBSERVED on M7.1-R0; building: tender 543-2022B as issued for construction, not as-built","rotationDeg":270,"offsetMm":2661.5},{"id":"s9mep-part-hp6a","typeId":"s9mep-type-hp-6a-air","level":"L2","x":10237,"y":3553,"mark":"HP-6A","values":{"supply_cfm":600,"zone_oa_cfm":85,"heating_kw":3.25,"cooling_kw":3.05,"flow_gpm":5,"serves":"FITNESS"},"source":"position MH2.2-R0 drawn outline 755.88, 987.84, 772.38, 1020.06 pt (grey unit outline 16.5 x 32.2 pt = 559 x 1091 mm, the M7.1 HP-6A size; 250 X 250 leaves its north end through DH-3); supply outlet at the drawn outlet (fifth pass, [internal ref]); values M7.1-R0","evidence":"plan position and turn OBSERVED on the drawn outline; supply outlet OBSERVED; height INFERRED from the duct it feeds (height SCALED from M6.2-R0 section 2 (FITNESS ROOM SECTION VIEW, 1:50): the 250 X 250 between 464.94 and 479.34 pt, centre 187.3 pt (3 306 mm) above the 2-Second datum line (659.46 pt; 5-Roof at 443.58 pt checks the scale, 17.65 mm/pt); one height for the system); schedule value...","rotationDeg":90,"offsetMm":3077.5},{"id":"s9mep-part-hp6b","typeId":"s9mep-type-hp-6b-air","level":"L1","x":8202,"y":2269,"mark":"HP-6B","values":{"supply_cfm":800,"zone_oa_cfm":115,"heating_kw":4.34,"cooling_kw":4.07,"flow_gpm":6,"serves":"FITNESS"},"source":"position MH2.1-R1 drawn outline 688.02, 1034.1, 720.24, 1050.54 pt (grey unit outline 32.2 x 16.4 pt = 1091 x 557 mm in Storage 102B, the M7.1 HP-6B size; 300Ø leaves its east end through DH-4; serves Fitness (M7.1) through floor grilles above); supply outlet at the drawn outlet (fifth pass, [internal ref]); values M7.1-R0","evidence":"plan position and turn OBSERVED on the drawn outline; supply outlet OBSERVED; height INFERRED from the duct it feeds (height SCALED from M6.2-R0 section 1 (FITNESS ROOM FLOOR GRILLE SECTION, 1:50): the HP-6B 300Ø, centre 37.9 pt (669 mm) below the 2-Second datum line at 431.88 pt, so 3 293 mm above the main floor; one height for the system); schedule values OBSERVED on M7.1-R0; building: tender...","rotationDeg":0,"offsetMm":3064.5},{"id":"s9mep-part-wshp1","typeId":"s9mep-type-wshp-ww","level":"MECH","x":38595,"y":3233,"mark":"WSHP-1","values":{},"source":"position M3.1-R0 view 1; S103-R1: grey unit outline pt 619.9-660.6 x 1032.6-1057.8 with the GHR/GHS 38 connections, at the WSHP-1 leader end; S103-R1 'WSHP-1 WT=109 kg' box centre (38555, 3097) (third pass, [internal ref]); values type values only","evidence":"plan position OBSERVED (M3.1; S103-R1 within 0.15 m); height ASSUMED 0; schedule values OBSERVED on type values only; building: tender 543-2022B as issued for construction, not as-built","offsetMm":0,"rotationDeg":0},{"id":"s9mep-part-b1","typeId":"s9mep-type-boiler","level":"MECH","x":38148,"y":585,"mark":"B-1","values":{},"source":"position M3.1-R0 view 1: unit outline pt 596.9-632.9 x 1177.7-1212.6 (key note 4) at the B-1 tag's leader end (pt 610.2, 1212.7) (third pass, [internal ref]); values type values only","evidence":"plan position OBSERVED; height ASSUMED 0; schedule values OBSERVED on type values only; building: tender 543-2022B as issued for construction, not as-built","offsetMm":0,"rotationDeg":0},{"id":"s9mep-part-p1a","typeId":"s9mep-type-pump","level":"MECH","x":36670,"y":2213,"mark":"P-1A","values":{},"source":"position M3.1-R0 view 1: pump symbol centre pt 531.2, 1103.0 on the GHS 100 header, at the P-1A leader end. S103-R1 draws the P-1A/P-1B pad circles about 0.45 m further south (logged) (third pass, [internal ref]); values type values only","evidence":"plan position OBSERVED on M3.1; height ASSUMED 0; schedule values OBSERVED on type values only; building: tender 543-2022B as issued for construction, not as-built","offsetMm":0,"rotationDeg":0},{"id":"s9mep-part-p1b","typeId":"s9mep-type-pump","level":"MECH","x":36670,"y":1597,"mark":"P-1B","values":{},"source":"position M3.1-R0 view 1: pump symbol centre pt 531.2, 1137.9 on the GHS 100 header, at the P-1B leader end (third pass, [internal ref]); values type values only","evidence":"plan position OBSERVED on M3.1; height ASSUMED 0; schedule values OBSERVED on type values only; building: tender 543-2022B as issued for construction, not as-built","offsetMm":0,"rotationDeg":0},{"id":"s9mep-part-uh4","typeId":"s9mep-type-uh","level":"L1","x":12328,"y":5483,"offsetMm":4572,"mark":"UH-4","values":{"serves":"Apparatus Bays West (UBZ-350 gas)"},"source":"position READ from MH2.2-R0 (symbol at 825.8, 947 pt); values M7.2-R1 ([internal ref])","evidence":"plan position OBSERVED (two readers), level and height ASSUMED; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built"},{"id":"s9mep-part-uh5","typeId":"s9mep-type-uh","level":"L1","x":34636,"y":5697,"offsetMm":4572,"mark":"UH-5","values":{"serves":"Apparatus Bays East (UBZ-350 gas)"},"source":"position READ from MH2.2-R0 (symbol at 1484.1, 940.7 pt); values M7.2-R1 ([internal ref])","evidence":"plan position OBSERVED (two readers), level and height ASSUMED; schedule values OBSERVED on M7.2-R1; building: tender 543-2022B as issued for construction, not as-built"}],"runs":[{"id":"s9mep-duct-l2oa","level":"Second floor","domain":"duct","size":{"shape":"rect","mm":[400,400]},"heightMm":2800,"points":[[34789,21532],[34789,24165],[20826,24165]],"system":{"id":"s9mep-sys-oa","kind":"outside_air","name":"L2 ERV Supply/OA Trunk (16x16)"},"source":"route MH2.2-R0: west duct of the drawn '400 X 400' pair beside Stair STR2 (outline pt 1484-1493 x 405-473, mm x 34789, y 21532-23850, above the 500 X 300 pair in the bay), its elbow west, and the corridor 400 X 400 at pt y 388.8-402.6 (mm y 24165) west to the riser box at pt x 1076.6 (mm x 20826) (third pass, [internal ref])","evidence":"route and size OBSERVED; height ASSUMED 2800 mm above the second floor; building: tender 543-2022B as issued for construction, not as-built"},{"id":"s9mep-pipe-geo","level":"Hose wash mech floor","domain":"pipe","size":{"shape":"pipe","in":4,"material":"steel"},"heightMm":600,"points":[[36372,2499],[36372,1037],[37178,1037]],"system":{"id":"s9mep-sys-hyd","kind":"hydronic_supply","name":"15-Borehole 35% Glycol Geo Loop Header"},"source":"route M3.1-R0 view 1 (low level): the GHS 100 pump header P-1A and P-1B hang off: vertical line pt x 514.3 from pt y 1086.8 to 1169.6 (mm x 36372, y 2499 to 1037), then east along pt y 1169.6 to pt x 560 (mm x 37178); labels 'GHS: 100' at its leaders. Was an L in the empty north half of 221 (third pass, [internal ref])","evidence":"route and size OBSERVED; height ASSUMED 600 mm above the hose wash mech floor; building: tender 543-2022B as issued for construction, not as-built"}],"woodZones":[{"id":"s9mep-ceil-salvaged-s3","levelName":"Main floor","label":"Apparatus Bay south canopy soffit (S3 WOOD SALVAGED — modeled coverage)","assembly":"S3","buildingTag":"OBSERVED (A202-R0/A001-R1 S3) / REPORTED (tender)","source":"A202-R0 Grid 3-8: 24.587 x 2.540 m (Windsor Park Library 4x4 cedar or Add 3 new cedar)","heightMm":4532,"wasteAssumption":0.1,"outlineMm":[[11277,186],[35864,186],[35864,2726],[11277,2726]]},{"id":"s9mep-ceil-salvaged-s2","levelName":"Second floor","label":"West L2 overhang soffit (S2 Type A+B 11-vertex polygon — modeled coverage)","assembly":"S2","buildingTag":"OBSERVED (A202-R0/6-7 A302-R0) / REPORTED (tender)","source":"A202-R0 A-CLNG-PATT (Type A 3.951 + Type B 28.497 = 32.456 m2 net)","heightMm":3707,"wasteAssumption":0.1,"outlineMm":[[304,186],[1869.805,186],[1869.805,20914],[304,20914]]},{"id":"s9mep-ceil-canopy-north","levelName":"Main floor","label":"North Vestibule 107 entry canopy soffit (WOOD SALVAGED — modeled coverage)","assembly":"Canopy-N107","buildingTag":"OBSERVED (A201-R0) / REPORTED (tender)","source":"A201-R0 North Vestibule 107: 4.070 x 1.120 m net (5.812 m2 outer fascia)","heightMm":3048,"wasteAssumption":0.1,"outlineMm":[[19000,34000],[23070,34000],[23070,35120],[19000,35120]]},{"id":"s9mep-ceil-canopy-east","levelName":"Main floor","label":"East Vestibule 116 entry canopy soffit (WOOD SALVAGED — modeled coverage)","assembly":"Canopy-E116","buildingTag":"OBSERVED (A201-R0) / REPORTED (tender)","source":"A201-R0 East Vestibule 116: 1.623 x 1.121 m net (2.226 m2 outer fascia)","heightMm":3048,"wasteAssumption":0.1,"outlineMm":[[39600,24000],[40721,24000],[40721,25623],[39600,25623]]},{"id":"s9mep-ceil-ew2-returns","levelName":"Second floor","label":"EW2 NW+SW wing wall returns salvaged wood coverage (modeled coverage proxy)","assembly":"EW2","buildingTag":"OBSERVED (9-10/A302-R0) / REPORTED (tender)","source":"9/A302-R0 NW (11.498 m2) + 10/A302-R0 SW (15.600 m2) = 27.098 m2 net (38x100 salvaged wood face)","heightMm":3048,"wasteAssumption":0.1,"outlineMm":[[304,21000],[3804,21000],[3804,28742.286],[304,28742.286]]},{"id":"s9mep-ceil-ew2a-appwall","levelName":"Main floor","label":"EW2A SE apparatus wall salvaged wood coverage (modeled coverage proxy)","assembly":"EW2A","buildingTag":"OBSERVED (11/A302-R0) / REPORTED (tender)","source":"11/A302-R0 SE: 2.561 x 7.582 m (100050->107632 less 50mm closure) = 19.418 m2 net","heightMm":4532,"wasteAssumption":0.1,"outlineMm":[[36000,2726],[38561,2726],[38561,10308.429],[36000,10308.429]]}]};
const STAGE = "B";

const DAY_ROOM_AREA_M2 = 76.74;
const DAY_ROOM_LEN_W_M = 7.804;
const DAY_ROOM_LEN_N_M = 10.475;
const DAY_ROOM_NORTH_GLAZ_M = 4.8;
const OPERATIONAL_SHIFT_OCCUPANTS: number = MEP.constants.OPERATIONAL_SHIFT_OCCUPANTS; // REPORTED: Cibinel dossier (2 shifts of 12)
const LOUNGE_OCC_STAGEA: number = MEP.constants.LOUNGE_OCC_STAGEA; // Stage A Astra NBC lounge count preserved for A-vs-B comparison
const LOUNGE_OCC_STAGEB = 42; // NBC 2010 1.85 m2/person on 76.74 m2
const SCHEDULED_HP8_OA_LS: number = MEP.constants.SCHEDULED_HP8_OA_LS; // M7.1-R0 HP-8A + HP-8B = 2 x 63 CFM = 126 CFM (60 L/s), DAY ROOM
const INDOOR_TEMP_C: number = MEP.constants.INDOOR_TEMP_C;
const OUTDOOR_TEMPS_C: readonly number[] = MEP.constants.OUTDOOR_TEMPS_C;
const ERV_EFFS: readonly [number, number] = MEP.constants.ERV_EFFS as [number, number]; // M7.1-R0 min sensible 85%; 75% for comparison
const MBH_TO_KW = 0.29307107;
const cToF = (c: number) => (c * 9) / 5 + 32;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

function polyAreaM2(pts: readonly { readonly x: number; readonly y: number }[]): number {
  let twice = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    twice += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twice) / 2e6;
}

const numParam = (name: string, label: string, unit: string, defVal: number, min = 0) => ({
  name, label, kind: "number", unit, min, default: defVal,
});
const textParam = (name: string, label: string) => ({ name, label, kind: "text" });
// A part takes only the values its type defines, in lower_snake_case (F-02), so the source is an instance parameter
// spelled station9_source (as the sprinkler step found).
const S9_PARAMS = [textParam("station9_source", "Station 9 source"), textParam("station9_evidence", "Station 9 evidence"), textParam("station9_stage", "Station 9 stage")];
const TY = (typeId: string) => {
  const t = MEP.partTypes.find((x) => x.typeId === typeId);
  if (!t) throw new Error(`no part type ${typeId} in [internal ref]`);
  return { familyName: t.familyName, typeName: t.typeName, L: t.L, W: t.W, H: t.H, typeValues: t.typeValues as Record<string, number | string> };
};

function boxPartDef(opts: {
  familyName: string; typeName: string; L: number; W: number; H: number;
  typeParams: Record<string, unknown>[]; typeValues: Record<string, number | string>;
  instanceParams: Record<string, unknown>[]; connectors: Record<string, unknown>[];
}) {
  return {
    familyName: opts.familyName, typeName: opts.typeName, category: "mechanical_equipment",
    typeParams: opts.typeParams, typeValues: opts.typeValues, instanceParams: [...opts.instanceParams, ...S9_PARAMS], connectors: opts.connectors,
    geometry: [{ kind: "box", center: [0, 0, opts.H / 2], size: [opts.L, opts.W, opts.H] }],
    symbol: [
      { kind: "rect", center: [0, 0], size: [opts.L, opts.W], pen: "medium" },
      { kind: "line", from: [-opts.L / 2, -opts.W / 2], to: [opts.L / 2, opts.W / 2] },
      { kind: "line", from: [-opts.L / 2, opts.W / 2], to: [opts.L / 2, -opts.W / 2] },
    ],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "station9-mep-stageb-v1" },
  };
}

function buildMechPartTypes() {
  return [
    {
      typeId: "s9mep-type-erv",
      definition: boxPartDef({ ...TY("s9mep-type-erv"),
        typeParams: [
          numParam("sensible_eff_pct", "Min sensible effectiveness", "1", 85),
          textParam("sheet_source", "Sheet source"),
        ],
        instanceParams: [
          numParam("outdoor_cfm", "Supply outdoor air", "cfm", 1600),
          numParam("exhaust_cfm", "Exhaust air", "cfm", 1600),
          numParam("fan_kw", "Combined fan motor kW", "kw", 3.72),
          textParam("model_name", "Model"),
          textParam("serves", "Serves"),
        ],
        connectors: [
          { id: "oa_in", label: "Outdoor air", domain: "duct", systemKind: "outside_air", position: [755, 0, 1400], direction: [1, 0, 0], shape: "rect", width: 457, height: 457, endType: "mechanical.flanged", flow: { param: "outdoor_cfm" }, flowDirection: "in", intake: "louver" },
          { id: "sa_out", label: "Supply air", domain: "duct", systemKind: "supply_air", position: [-755, 0, 1400], direction: [-1, 0, 0], shape: "rect", width: 406, height: 406, endType: "mechanical.flanged", flow: { param: "outdoor_cfm" } },
          { id: "ra_in", label: "Return air", domain: "duct", systemKind: "return_air", position: [-755, 0, 700], direction: [-1, 0, 0], shape: "rect", width: 406, height: 406, endType: "mechanical.flanged", flow: { param: "exhaust_cfm" } },
          { id: "ea_out", label: "Exhaust air", domain: "duct", systemKind: "exhaust_air", position: [755, 0, 700], direction: [1, 0, 0], shape: "rect", width: 457, height: 457, endType: "mechanical.flanged", flow: { param: "exhaust_cfm" } },
        ],
      }),
    },
    {
      typeId: "s9mep-type-wshp",
      definition: boxPartDef({ ...TY("s9mep-type-wshp"),
        typeParams: [textParam("model_name", "Model"), textParam("sheet_source", "Sheet source"), numParam("min_heating_cop", "Min heating COP", "1", 3.1)],
        instanceParams: [
          numParam("supply_cfm", "Supply airflow", "cfm", 600),
          numParam("zone_oa_cfm", "Zone min OA", "cfm", 63),
          numParam("heating_kw", "Heating capacity", "kw", 3.37),
          numParam("cooling_kw", "Cooling capacity", "kw", 2.14),
          numParam("flow_gpm", "Fluid flow (35% glycol)", "gpm", 5.0),
          textParam("serves", "Rooms served (printed M7.1-R0)"),
        ],
        connectors: [
          { id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", position: [-546, 0, 228], direction: [-1, 0, 0], shape: "rect", width: 305, height: 305, endType: "mechanical.flanged", flow: { param: "supply_cfm" } },
          { id: "return", label: "Return", domain: "duct", systemKind: "return_air", position: [546, 0, 228], direction: [1, 0, 0], shape: "rect", width: 305, height: 305, endType: "mechanical.flanged", flow: { param: "supply_cfm" } },
          { id: "hws", label: "Loop supply", domain: "pipe", systemKind: "hydronic_supply", position: [0, 279, 200], direction: [0, 1, 0], shape: "round", diameter: 25, endType: "plumbing.threaded" },
          { id: "hwr", label: "Loop return", domain: "pipe", systemKind: "hydronic_return", position: [0, -279, 200], direction: [0, -1, 0], shape: "round", diameter: 25, endType: "plumbing.threaded" },
        ],
      }),
    },
    {
      typeId: "s9mep-type-hp13",
      definition: boxPartDef({ ...TY("s9mep-type-hp13"),
        typeParams: [
          numParam("supply_cfm", "Supply airflow", "cfm", 6000),
          numParam("heating_kw", "Heating capacity", "kw", 35.49),
          numParam("cooling_kw", "Cooling capacity", "kw", 38.80),
          numParam("flow_gpm", "Fluid flow (35% glycol)", "gpm", 42),
          textParam("sheet_source", "Sheet source"),
        ],
        instanceParams: [textParam("serves", "Zone served")],
        connectors: [
          { id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", position: [-667, 0, 889], direction: [-1, 0, 0], shape: "round", diameter: 762, endType: "mechanical.flanged", flow: 6000 },
          { id: "return", label: "Return", domain: "duct", systemKind: "return_air", position: [667, 0, 889], direction: [1, 0, 0], shape: "rect", width: 940, height: 483, endType: "mechanical.flanged", flow: 6000 },
        ],
      }),
    },
    {
      typeId: "s9mep-type-mua",
      definition: boxPartDef({ ...TY("s9mep-type-mua"),
        typeParams: [textParam("sheet_source", "Sheet source")],
        instanceParams: [
          numParam("makeup_air_cfm", "Makeup airflow", "cfm", 4000),
          numParam("heating_kw", "Gas heat output kW", "kw", 152),
          numParam("fan_kw", "Supply fan kW", "kw", 3.73),
          textParam("fuel_type", "Heat fuel"),
          textParam("makeup_air_tempering", "Tempering state"),
          numParam("tempering_from_temp", "Entering air temp F", "degF", -30, -80),
          numParam("tempering_to_temp", "Discharge temp F", "degF", 80, -80),
          textParam("serves", "Zone served"),
        ],
        connectors: [
          { id: "oa_in", label: "Outdoor air", domain: "duct", systemKind: "outside_air", position: [1638, 0, 500], direction: [1, 0, 0], shape: "rect", width: 914, height: 457, endType: "mechanical.flanged", flow: { param: "makeup_air_cfm" }, flowDirection: "in", intake: "hood" },
          { id: "sa_out", label: "Supply", domain: "duct", systemKind: "supply_air", position: [-1638, 0, 500], direction: [-1, 0, 0], shape: "rect", width: 914, height: 457, endType: "mechanical.flanged", flow: { param: "makeup_air_cfm" } },
        ],
      }),
    },
    {
      typeId: "s9mep-type-fan",
      definition: boxPartDef({ ...TY("s9mep-type-fan"),
        typeParams: [textParam("sheet_source", "Sheet source")],
        instanceParams: [numParam("exhaust_cfm", "Exhaust airflow", "cfm", 4200), numParam("fan_kw", "Fan kW", "kw", 1.49), textParam("serves", "Zone served")],
        connectors: [
          { id: "inlet", label: "Inlet", domain: "duct", systemKind: "exhaust_air", position: [0, 0, 0], direction: [0, 0, -1], shape: "rect", width: 457, height: 457, endType: "mechanical.flanged", flow: { param: "exhaust_cfm" } },
        ],
      }),
    },
    {
      typeId: "s9mep-type-uh",
      definition: boxPartDef({ ...TY("s9mep-type-uh"),
        typeParams: [numParam("heating_kw", "Output heating kW", "kw", 85), numParam("supply_cfm", "Airflow", "cfm", 5977), textParam("sheet_source", "Sheet source")],
        instanceParams: [textParam("serves", "Zone served")],
        connectors: [],
      }),
    },
    {
      typeId: "s9mep-type-boiler",
      definition: boxPartDef({ ...TY("s9mep-type-boiler"),
        typeParams: [numParam("heating_kw", "Output heating kW", "kw", 97), numParam("gpm", "Design flow", "gpm", 29), textParam("sheet_source", "Sheet source")],
        instanceParams: [],
        connectors: [
          { id: "hws", label: "HWS", domain: "pipe", systemKind: "hydronic_supply", position: [0, 305, 700], direction: [0, 1, 0], shape: "round", diameter: 50, endType: "plumbing.threaded" },
          { id: "hwr", label: "HWR", domain: "pipe", systemKind: "hydronic_return", position: [0, -305, 700], direction: [0, -1, 0], shape: "round", diameter: 50, endType: "plumbing.threaded" },
        ],
      }),
    },
    {
      typeId: "s9mep-type-pump",
      definition: boxPartDef({ ...TY("s9mep-type-pump"),
        typeParams: [numParam("gpm", "Design flow", "gpm", 150), numParam("motor_hp", "Motor HP", "hp", 7.5), textParam("sheet_source", "Sheet source")],
        instanceParams: [],
        connectors: [
          { id: "inlet", label: "Suction", domain: "pipe", systemKind: "hydronic_return", position: [-450, 0, 250], direction: [-1, 0, 0], shape: "round", diameter: 50, endType: "plumbing.flanged" },
          { id: "outlet", label: "Discharge", domain: "pipe", systemKind: "hydronic_supply", position: [0, 0, 620], direction: [0, 0, 1], shape: "round", diameter: 38, endType: "plumbing.flanged" },
        ],
      }),
    },
    {
      typeId: "s9mep-type-wshp-ww",
      definition: boxPartDef({ ...TY("s9mep-type-wshp-ww"),
        typeParams: [numParam("heating_kw", "Heating capacity", "kw", 29.84), numParam("cop", "Heating COP", "1", 3.5), numParam("load_gpm", "Load flow", "gpm", 23), numParam("source_gpm", "Source flow", "gpm", 28), textParam("sheet_source", "Sheet source")],
        instanceParams: [],
        connectors: [
          { id: "hws", label: "Load HWS", domain: "pipe", systemKind: "hydronic_supply", position: [0, 380, 800], direction: [0, 1, 0], shape: "round", diameter: 50, endType: "plumbing.threaded" },
          { id: "hwr", label: "Load HWR", domain: "pipe", systemKind: "hydronic_return", position: [0, -380, 800], direction: [0, -1, 0], shape: "round", diameter: 50, endType: "plumbing.threaded" },
        ],
      }),
    },
    {
      typeId: "s9mep-type-cu",
      definition: boxPartDef({ ...TY("s9mep-type-cu"),
        typeParams: [numParam("cooling_kw", "Cooling capacity", "kw", 37), numParam("eer", "EER", "1", 11), textParam("sheet_source", "Sheet source")],
        instanceParams: [],
        connectors: [],
      }),
    },
  ];
}

interface WoodCovSpec {
  readonly id: string;
  readonly levelName: "Main floor" | "Second floor";
  readonly label: string;
  readonly assembly: string;
  readonly buildingTag: string;
  readonly source: string;
  readonly heightMm: number;
  readonly wasteAssumption: number;
  readonly outlineMm: readonly (readonly [number, number])[];
}

// Modeled coverage (NOT a purchase quantity) for Bid Deduction 1 (B10.5(a)):
// 147.800 m2 net across EW2, EW2A, S2, S3, and N/E entry canopies (outlines in [internal ref] woodZones).
// Source per 06 20 00: Windsor Park Library (955 Cottonwood Rd); Add 3 allows new cedar if short.
const WOOD_COVERAGE_ZONES = MEP.woodZones as unknown as readonly WoodCovSpec[];

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "slab", "ceiling", "space", "part", "part_type", "mep_system", "run_segment", "run_fitting"], calc: ["mech.pressurization"] },
  parameters: {},
  run(ctx) {
    ctx.label("Neon MEP Stage B: 543-2022B M-sheets, Day Room 203 calcs, DED-1 modeled coverage");

    // ---- 1. Native MutinyBIM thermal & duct calcs
    const layers = (ls: readonly (readonly [string, number])[]) => ls.map(([materialId, mm]) => ({ materialId, thickness: units.mm(mm) }));
    const wallThermal = building.assemblyThermal(layers(MEP.thermal.wall as [string, number][]) as never);
    const roofThermal = building.assemblyThermal(layers(MEP.thermal.roof as [string, number][]) as never);

    const ductCalcs = {
      erv1Trunk16x16: ctx.calc({ calc: "mech.duct_friction", inputs: MEP.ductCalcs.erv1Trunk16x16 } as never),
      erv2Trunk16x14: ctx.calc({ calc: "mech.duct_friction", inputs: MEP.ductCalcs.erv2Trunk16x14 } as never),
    };

    const scenarios = [
      { key: "scheduled_hp8", airflowLs: SCHEDULED_HP8_OA_LS, airflowCfm: 126 },
      { key: "operational_12", airflowLs: round3(OPERATIONAL_SHIFT_OCCUPANTS * 2.5 + DAY_ROOM_AREA_M2 * 0.3), airflowCfm: round3((OPERATIONAL_SHIFT_OCCUPANTS * 2.5 + DAY_ROOM_AREA_M2 * 0.3) * 2.11888) },
      { key: "code_lounge_33", airflowLs: round3(LOUNGE_OCC_STAGEA * 2.5 + DAY_ROOM_AREA_M2 * 0.3), airflowCfm: round3((LOUNGE_OCC_STAGEA * 2.5 + DAY_ROOM_AREA_M2 * 0.3) * 2.11888) },
      { key: "code_lounge_stageb_42", airflowLs: round3(LOUNGE_OCC_STAGEB * 2.5 + DAY_ROOM_AREA_M2 * 0.3), airflowCfm: round3((LOUNGE_OCC_STAGEB * 2.5 + DAY_ROOM_AREA_M2 * 0.3) * 2.11888) },
    ].map((s) => {
      const temps = OUTDOOR_TEMPS_C.map((tOutC) => {
        const mbhOf = (r: unknown) => {
          const res = r as { ok: true; run: { values: { key: string; value: number | string | null }[] } } | { ok: false; reason: string };
          if (!res.ok) throw new Error(`mech.makeup_air_heat refused: ${res.reason}`);
          return Number(res.run.values.find((x) => x.key === "load_mbh")?.value ?? 0);
        };
        const grossMbh = mbhOf(ctx.calc({ calc: "mech.makeup_air_heat", inputs: { cfm: s.airflowCfm, from_f: cToF(tOutC), to_f: cToF(INDOOR_TEMP_C) } } as never));
        const net75Mbh = mbhOf(ctx.calc({ calc: "mech.makeup_air_heat", inputs: { cfm: s.airflowCfm, from_f: cToF(tOutC + ERV_EFFS[0] * (INDOOR_TEMP_C - tOutC)), to_f: cToF(INDOOR_TEMP_C) } } as never));
        const net85Mbh = mbhOf(ctx.calc({ calc: "mech.makeup_air_heat", inputs: { cfm: s.airflowCfm, from_f: cToF(tOutC + ERV_EFFS[1] * (INDOOR_TEMP_C - tOutC)), to_f: cToF(INDOOR_TEMP_C) } } as never));
        return { tOutC, grossKw: round3(grossMbh * MBH_TO_KW), net75Kw: round3(net75Mbh * MBH_TO_KW), net85Kw: round3(net85Mbh * MBH_TO_KW) };
      });
      return { ...s, temps };
    });

    ctx.report("Neon MEP Stage B: Day Room 203 thermal & ERV (MutinyBIM calcs)", {
      dayRoomAreaM2: DAY_ROOM_AREA_M2,
      lenWestM: DAY_ROOM_LEN_W_M,
      lenNorthM: DAY_ROOM_LEN_N_M,
      northGlazWidthM: DAY_ROOM_NORTH_GLAZ_M,
      wallU: wallThermal.uValueWPerM2K,
      roofU: roofThermal.uValueWPerM2K,
      scenarios,
    });

    // ---- 2. Idempotent Stage B M-sheet mechanical equipment
    const levels = ctx.model.ofKind("level") as unknown as { id: string; name: string }[];
    const L1 = levels.find((l) => l.name === "Main floor")?.id;
    const L2 = levels.find((l) => l.name === "Second floor")?.id;
    const L3 = levels.find((l) => l.name.startsWith("Roof"))?.id;
    if (!L1 || !L2) throw new Error("Missing Main floor or Second floor level");

    const mechTypes = buildMechPartTypes();
    // Fifth pass: per-unit copies of a base type, with the supply connector at the unit's drawn outlet.
    const airTypes = (MEP as unknown as { airTypes: { typeId: string; base: string; typeName: string; conn: Record<string, unknown>; hconns?: Record<string, unknown>[] }[] }).airTypes.map((a) => {
      const b = mechTypes.find((t) => t.typeId === a.base)!;
      const old = (b.definition.connectors as Record<string, unknown>[]).find((k) => k.id === "supply");
      // Sixth pass: the loop connectors at the drawn MY legs replace the base type's hws / hwr.
      const keep = (b.definition.connectors as Record<string, unknown>[]).filter((k) => k.id !== "supply" && !(a.hconns && (k.id === "hws" || k.id === "hwr")));
      return { typeId: a.typeId, definition: { ...b.definition, typeName: a.typeName, connectors: [{ ...a.conn, ...(old?.flow ? { flow: old.flow } : {}) }, ...keep, ...(a.hconns ?? [])] } };
    });
    const drawnTypes = (MEP as unknown as { drawnTypes: { typeId: string; base: string; typeName: string; connectors: Record<string, unknown>[] }[] }).drawnTypes.map((d) => {
      const b = mechTypes.find((t) => t.typeId === d.base)!;
      return { typeId: d.typeId, definition: { ...b.definition, typeName: d.typeName, connectors: d.connectors } };
    });
    const allTypes = [...mechTypes, ...airTypes, ...drawnTypes];
    const typesToSave = allTypes.filter((t) => ctx.model.find(t.typeId)?.kind !== "part_type");
    if (typesToSave.length > 0) {
      ctx.edit({ type: "save_part_types", label: "Station 9 Stage B M-sheet equipment", types: typesToSave } as never);
    }

    const roofLevel = L3 ?? L2;
    const roofOff = L3 ? {} : { offsetMm: 3772 };

    // Positions and values from [internal ref]; level "ROOF" is the roof level, or the second floor + 3772 mm.
    const MECH = levels.find((l) => l.name === "Hose wash mech floor")?.id;
    const LV: Record<string, string> = { L1, L2, ROOF: roofLevel, MECH: MECH ?? L2 };
    const parts = MEP.parts.map((p) => ({ ...p, levelId: LV[p.level]!, ...(p.level === "ROOF" ? roofOff : {}) })) as {
      id: string; typeId: string; levelId: string; x: number; y: number; offsetMm?: number; rotationDeg?: number; mark: string; values: Record<string, number | string>; source: string; evidence: string;
    }[];

    let partsPlaced = 0;
    for (const p of parts) {
      if (ctx.model.find(p.id)) continue;
      ctx.edit({
        type: "place_part", partId: p.id, typeId: p.typeId, levelId: p.levelId,
        position: { x: p.x, y: p.y }, ...(p.offsetMm !== undefined ? { offsetMm: p.offsetMm } : {}),
        rotationDeg: p.rotationDeg ?? 0, mark: p.mark, values: { ...p.values, station9_source: p.source, station9_evidence: p.evidence, station9_stage: STAGE },
      } as never);
      partsPlaced += 1;
    }

    // ---- 3. Idempotent M-sheet duct & hydronic trunks (routes in [internal ref]). Run fittings refuse element
    // values (F-02), so the segments and the system carry the source.
    let runsRouted = 0;
    const size = (z: { shape: string; in: number | number[]; mm?: number[]; material?: string }) =>
      z.shape === "round" ? routes.round(units.in(z.in as number)) : z.shape === "rect" ? (z.mm ? routes.rect(units.mm(z.mm[0]!), units.mm(z.mm[1]!)) : routes.rect(units.in((z.in as number[])[0]!), units.in((z.in as number[])[1]!))) : routes.pipe(units.in(z.in as number), z.material as never);
    for (const r of MEP.runs) {
      if (ctx.model.find(`${r.id}-s1`)) continue;
      routes.along(ctx, {
        id: r.id, level: r.level, domain: r.domain as never, size: size(r.size as never), system: r.system as never,
        height: units.mm(r.heightMm), points: r.points.map(([x, y]) => ({ x: units.mm(x), y: units.mm(y) })),
      });
      const segs = ctx.model.ofKind("run_segment").map((e) => (e as unknown as { id: string }).id).filter((id) => id.startsWith(r.id + "-")).sort();
      const values = { "station9.source": r.source, "station9.evidence": r.evidence, "station9.stage": STAGE };
      if (segs.length) ctx.edit({ type: "set_element_values", elementIds: segs, values } as never);
      if (ctx.model.find(r.system.id)) ctx.edit({ type: "set_element_values", elementIds: [r.system.id], values: { ...values, "station9.source": `${r.system.name}: ${r.source}` } } as never);
      runsRouted += 1;
    }

    const pressCalc = ctx.calc({ calc: "mech.pressurization", inputs: { scope: "model" } } as never) as unknown as
      | { ok: true; run: { values: { key: string; value: number | string | null }[] } }
      | { ok: false; reason: string };
    const pv = (k: string) => (pressCalc.ok ? pressCalc.run.values.find((x) => x.key === k)?.value ?? null : null);
    const fSum = (res: unknown) => {
      const r = res as { ok: true; run: { values: { key: string; value: number | string | null }[] } } | { ok: false; reason: string };
      if (!r.ok) return { error: r.reason };
      const g = (k: string) => r.run.values.find((x) => x.key === k)?.value ?? null;
      return { vFpm: g("velocity_fpm"), dp: g("friction_in_wc_per_100ft") };
    };

    ctx.report("Neon MEP Stage B: M-sheet plant, ducts & pressurization", {
      typesSaved: typesToSave.length, partsPlaced, runsRouted, totalParts: parts.length,
      roofPlacedOn: L3 ? "Roof (T/O steel)" : "Second floor +3772mm",
      duct: { erv1: fSum(ductCalcs.erv1Trunk16x16), erv2: fSum(ductCalcs.erv2Trunk16x14) },
      pressurization: pressCalc.ok
        ? { netCfm: pv("building_net_cfm"), exhaustCfm: pv("building_exhaust_cfm"), makeupCfm: pv("building_makeup_cfm"), outdoorCfm: pv("building_outdoor_cfm"), state: pv("building_state") }
        : { error: pressCalc.reason },
    });

    // ---- 4. Idempotent Stage B salvaged-wood modeled coverage (DED-1) & S104 check
    let ceilPlaced = 0;
    const covAudit: { id: string; assembly: string; netM2: number }[] = [];
    for (const z of WOOD_COVERAGE_ZONES) {
      const netM2 = round3(polyAreaM2(z.outlineMm.map(([x, y]) => ({ x, y }))));
      if (!ctx.model.find(z.id)) {
        ceilPlaced += 1;
        building.ceiling(ctx, {
          id: z.id, level: z.levelName,
          outline: z.outlineMm.map(([x, y]) => ({ x: units.mm(x), y: units.mm(y) })),
          height: units.mm(z.heightMm), material: "architecture.wood_oak",
        });
        ctx.edit({
          type: "set_element_values", elementIds: [z.id],
          values: {
            "s9mep.finish_scope": "salvaged_wood_ded1_coverage",
            "s9mep.measurement_type": "modeled_coverage_not_purchase_qty",
            "s9mep.salvage_source": "Windsor Park Library (955 Cottonwood Rd) / Add 3 new cedar fallback",
            "s9mep.finish_label": z.label,
            "s9mep.assembly": z.assembly,
            "s9mep.building_tag": z.buildingTag,
            "s9mep.source": z.source,
            "s9mep.waste_assumption": z.wasteAssumption,
          },
        });
      }
      covAudit.push({ id: z.id, assembly: z.assembly, netM2 });
    }

    const woodSlabs = ctx.model
      .ofKind("slab")
      .filter((s) => s.id.startsWith("s9s-R-wood-") || /wood/i.test(String(s.id)))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((s) => {
        const rec = s as unknown as { id: string; outline: readonly { x: number; y: number }[]; placement?: { holes?: readonly (readonly { x: number; y: number }[])[] } };
        const grossM2 = round3(polyAreaM2(rec.outline));
        const holesM2 = round3((rec.placement?.holes ?? []).reduce((acc, h) => acc + polyAreaM2(h), 0));
        return { id: rec.id, grossM2, holesM2, netM2: round3(grossM2 - holesM2) };
      });

    ctx.report("Neon MEP Stage B: DED-1 wood modeled coverage", { ceilPlaced, totalNetM2: round3(covAudit.reduce((a, b) => a + b.netM2, 0)), zones: covAudit, woodSlabs });
  },
});
