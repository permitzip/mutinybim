// Generated from the Station 9 tender reads; the generator is not part of this folder. Do not edit by hand.
// Station 9 origin apply: elements left at the model origin move to their sheet positions where a read found them;
// every one records what the read found. Repeatable: on its own output the step changes nothing.
import { defineScript } from "@permitzip/bim-script";

const MARK = "origin read 1 Dec: ";
const ROWS: { id: string; move: { x: number; y: number } | null; values: Record<string, string>; short: string }[] = [
 {
  "id": "s9e-lv-drop-d203-nw-1",
  "move": {
   "x": 908,
   "y": 26874
  },
  "values": {
   "station9.origin_read_status": "OBSERVED (symbol) / INFERRED (at its host outlet)",
   "station9.origin_read_sheet": "EP2.2-R0 detail 1 (whole second floor, 1:100; 9 + 6 grid bubbles, residual under 1 mm)",
   "station9.origin_read_evidence": "Data symbol on EP2.2: 2D triangle at the symbol point; one symbol serves both jacks of the pair (2D = two data), so -1 and -2 share this point. Drop is the cable on the jack hosted by existing element s9e-day203-north-data, whose model position is (908,26874) (already placed; offset from symbol -116,-3 mm). Symbol point read by eye from a 200 dpi render, about +/-100 mm (ran, measured). Recommende",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9e-lv-drop-d203-nw-2",
  "move": {
   "x": 908,
   "y": 26874
  },
  "values": {
   "station9.origin_read_status": "OBSERVED (symbol) / INFERRED (at its host outlet)",
   "station9.origin_read_sheet": "EP2.2-R0 detail 1 (whole second floor, 1:100; 9 + 6 grid bubbles, residual under 1 mm)",
   "station9.origin_read_evidence": "Data symbol on EP2.2: 2D triangle at the symbol point; one symbol serves both jacks of the pair (2D = two data), so -1 and -2 share this point. Drop is the cable on the jack hosted by existing element s9e-day203-north-data, whose model position is (908,26874) (already placed; offset from symbol -116,-3 mm). Symbol point read by eye from a 200 dpi render, about +/-100 mm (ran, measured). Recommende",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9e-lv-drop-d203-sw-1",
  "move": {
   "x": 908,
   "y": 22391
  },
  "values": {
   "station9.origin_read_status": "OBSERVED (symbol) / INFERRED (at its host outlet)",
   "station9.origin_read_sheet": "EP2.2-R0 detail 1 (whole second floor, 1:100; 9 + 6 grid bubbles, residual under 1 mm)",
   "station9.origin_read_evidence": "Data symbol on EP2.2: 2D triangle at the symbol point; one symbol serves both jacks of the pair (2D = two data), so -1 and -2 share this point. Drop is the cable on the jack hosted by existing element s9e-day203-south-data, whose model position is (908,22391) (already placed; offset from symbol -116,-53 mm). Symbol point read by eye from a 200 dpi render, about +/-100 mm (ran, measured). Recommend",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9e-lv-drop-d203-sw-2",
  "move": {
   "x": 908,
   "y": 22391
  },
  "values": {
   "station9.origin_read_status": "OBSERVED (symbol) / INFERRED (at its host outlet)",
   "station9.origin_read_sheet": "EP2.2-R0 detail 1 (whole second floor, 1:100; 9 + 6 grid bubbles, residual under 1 mm)",
   "station9.origin_read_evidence": "Data symbol on EP2.2: 2D triangle at the symbol point; one symbol serves both jacks of the pair (2D = two data), so -1 and -2 share this point. Drop is the cable on the jack hosted by existing element s9e-day203-south-data, whose model position is (908,22391) (already placed; offset from symbol -116,-53 mm). Symbol point read by eye from a 200 dpi render, about +/-100 mm (ran, measured). Recommend",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9e-lv-drop-d203-tv-1",
  "move": {
   "x": 6730,
   "y": 21190
  },
  "values": {
   "station9.origin_read_status": "OBSERVED (symbol) / INFERRED (at its host outlet)",
   "station9.origin_read_sheet": "EP2.2-R0 detail 1 (whole second floor, 1:100; 9 + 6 grid bubbles, residual under 1 mm)",
   "station9.origin_read_evidence": "Data symbol on EP2.2: 2D triangle at the symbol point; one symbol serves both jacks of the pair (2D = two data), so -1 and -2 share this point. Drop is the cable on the jack hosted by existing element s9e-day203-tv-av, whose model position is (6730,21189.5) (already placed; offset from symbol 612,-71.5 mm). Symbol point read by eye from a 200 dpi render, about +/-100 mm (ran, measured). Recommende",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9e-lv-drop-d203-tv-2",
  "move": {
   "x": 6730,
   "y": 21190
  },
  "values": {
   "station9.origin_read_status": "OBSERVED (symbol) / INFERRED (at its host outlet)",
   "station9.origin_read_sheet": "EP2.2-R0 detail 1 (whole second floor, 1:100; 9 + 6 grid bubbles, residual under 1 mm)",
   "station9.origin_read_evidence": "Data symbol on EP2.2: 2D triangle at the symbol point; one symbol serves both jacks of the pair (2D = two data), so -1 and -2 share this point. Drop is the cable on the jack hosted by existing element s9e-day203-tv-av, whose model position is (6730,21189.5) (already placed; offset from symbol 612,-71.5 mm). Symbol point read by eye from a 200 dpi render, about +/-100 mm (ran, measured). Recommende",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9e-lv-drop-d203-wap-1",
  "move": {
   "x": 5085,
   "y": 24290
  },
  "values": {
   "station9.origin_read_status": "OBSERVED (symbol) / INFERRED (at its host outlet)",
   "station9.origin_read_sheet": "EP2.2-R0 detail 1 (whole second floor, 1:100; 9 + 6 grid bubbles, residual under 1 mm)",
   "station9.origin_read_evidence": "Data symbol on EP2.2: 1D triangle (ceiling wireless, key note 10) at the symbol point; one symbol serves both jacks of the pair (2D = two data), so -1 and -2 share this point. Drop is the cable on the jack hosted by existing element s9e-day203-ceiling-wireless, whose model position is (5085,24290) (already placed; offset from symbol -80,-21 mm). Symbol point read by eye from a 200 dpi render, abou",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9e-lv-drop-k202-fb1-1",
  "move": {
   "x": 6825,
   "y": 15600
  },
  "values": {
   "station9.origin_read_status": "OBSERVED (symbol) / INFERRED (at its host outlet)",
   "station9.origin_read_sheet": "EP2.2-R0 detail 1 (whole second floor, 1:100; 9 + 6 grid bubbles, residual under 1 mm)",
   "station9.origin_read_evidence": "Data symbol on EP2.2: 2D triangle at the symbol point; one symbol serves both jacks of the pair (2D = two data), so -1 and -2 share this point. Drop is the cable on the jack hosted by existing element s9e-private-fb1, whose model position is (6825,15600) (already placed; offset from symbol -94,-172 mm). Symbol point read by eye from a 200 dpi render, about +/-100 mm (ran, measured). Recommended pl",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9e-lv-drop-k202-fb1-2",
  "move": {
   "x": 6825,
   "y": 15600
  },
  "values": {
   "station9.origin_read_status": "OBSERVED (symbol) / INFERRED (at its host outlet)",
   "station9.origin_read_sheet": "EP2.2-R0 detail 1 (whole second floor, 1:100; 9 + 6 grid bubbles, residual under 1 mm)",
   "station9.origin_read_evidence": "Data symbol on EP2.2: 2D triangle at the symbol point; one symbol serves both jacks of the pair (2D = two data), so -1 and -2 share this point. Drop is the cable on the jack hosted by existing element s9e-private-fb1, whose model position is (6825,15600) (already placed; offset from symbol -94,-172 mm). Symbol point read by eye from a 200 dpi render, about +/-100 mm (ran, measured). Recommended pl",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9e-lv-drop-k202-tv-1",
  "move": {
   "x": 8380,
   "y": 13366
  },
  "values": {
   "station9.origin_read_status": "OBSERVED (symbol) / INFERRED (at its host outlet)",
   "station9.origin_read_sheet": "EP2.2-R0 detail 1 (whole second floor, 1:100; 9 + 6 grid bubbles, residual under 1 mm)",
   "station9.origin_read_evidence": "Data symbol on EP2.2: 2D triangle at the symbol point; one symbol serves both jacks of the pair (2D = two data), so -1 and -2 share this point. Drop is the cable on the jack hosted by existing element s9e-kitchen202-tv-av, whose model position is (8380,13366.5) (already placed; offset from symbol 366,-205.5 mm). Symbol point read by eye from a 200 dpi render, about +/-100 mm (ran, measured). Recom",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9e-lv-drop-k202-tv-2",
  "move": {
   "x": 8380,
   "y": 13366
  },
  "values": {
   "station9.origin_read_status": "OBSERVED (symbol) / INFERRED (at its host outlet)",
   "station9.origin_read_sheet": "EP2.2-R0 detail 1 (whole second floor, 1:100; 9 + 6 grid bubbles, residual under 1 mm)",
   "station9.origin_read_evidence": "Data symbol on EP2.2: 2D triangle at the symbol point; one symbol serves both jacks of the pair (2D = two data), so -1 and -2 share this point. Drop is the cable on the jack hosted by existing element s9e-kitchen202-tv-av, whose model position is (8380,13366.5) (already placed; offset from symbol 366,-205.5 mm). Symbol point read by eye from a 200 dpi render, about +/-100 mm (ran, measured). Recom",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9-comms-rack-it105",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "E5.3-R0 (schematic riser), E0.1, EP2.x, A101/A102",
   "station9.origin_read_evidence": "E5.3-R0 is a schematic riser (item 1 drawn inside a rack elevation with no room tag; E0.1 note R says risers are schematic and locations are coordinated with the plans). No plan symbol, enlarged IT 105 plan, or rack elevation exists on E5.3, EP2.1-R1, EP2.2, E0.1, A101, A201 or A9xx. EP2.1 IT 105 shows only Pnl UPS-A, UPS, HP-3 and outlets. Room association to IT 105 (the only IT room, A101 room 1",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, E5.3-R0 ([internal ref])"
 },
 {
  "id": "s9-comms-cat6-patch-panel-it105-minimum",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "E5.3-R0 (schematic riser), E0.1, EP2.x, A101/A102",
   "station9.origin_read_evidence": "E5.3-R0 is a schematic riser (item 3 drawn inside a rack elevation with no room tag; E0.1 note R says risers are schematic and locations are coordinated with the plans). No plan symbol, enlarged IT 105 plan, or rack elevation exists on E5.3, EP2.1-R1, EP2.2, E0.1, A101, A201 or A9xx. EP2.1 IT 105 shows only Pnl UPS-A, UPS, HP-3 and outlets. Room association to IT 105 (the only IT room, A101 room 1",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, E5.3-R0 ([internal ref])"
 },
 {
  "id": "s9-comms-analogue-patch-panel-it105",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "E5.3-R0 (schematic riser), E0.1, EP2.x, A101/A102",
   "station9.origin_read_evidence": "E5.3-R0 is a schematic riser (item 12 drawn inside a rack elevation with no room tag; E0.1 note R says risers are schematic and locations are coordinated with the plans). No plan symbol, enlarged IT 105 plan, or rack elevation exists on E5.3, EP2.1-R1, EP2.2, E0.1, A101, A201 or A9xx. EP2.1 IT 105 shows only Pnl UPS-A, UPS, HP-3 and outlets. Room association to IT 105 (the only IT room, A101 room ",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, E5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-eq-md-8",
  "move": {
   "x": 41233,
   "y": 11345
  },
  "values": {
   "station9.origin_read_status": "OBSERVED",
   "station9.origin_read_sheet": "MH2.1-R1",
   "station9.origin_read_evidence": "damper symbol on MH2.1-R1: MD-8 tag box (1704,1790) leader runs to the dashed damper box at the louvre (ran: rendered and read at 200-400 dpi). Position is the symbol centre, +/-1.5 pt (about 50 mm) read by eye. Damper box sits on the 150 dia / 400x350 duct end at the east wall louvre L-5.",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "Height not printed; offset unchanged"
  },
  "short": "OBSERVED, MH2.1-R1 ([internal ref])"
 },
 {
  "id": "s9mx-eq-md-9",
  "move": {
   "x": 41342,
   "y": 5831
  },
  "values": {
   "station9.origin_read_status": "OBSERVED",
   "station9.origin_read_sheet": "MH2.1-R1",
   "station9.origin_read_evidence": "damper symbol on MH2.1-R1: MD-9 tag box (1700,1628) leader runs to the thin-bar damper at the louvre (ran: rendered and read at 200-400 dpi). Position is the symbol centre, +/-1.5 pt (about 50 mm) read by eye. Damper sits at the east wall louvre L-4.",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "Height not printed; offset unchanged"
  },
  "short": "OBSERVED, MH2.1-R1 ([internal ref])"
 },
 {
  "id": "s9mx-eq-l-5",
  "move": {
   "x": 41555,
   "y": 11070
  },
  "values": {
   "station9.origin_read_status": "OBSERVED",
   "station9.origin_read_sheet": "MH2.1-R1",
   "station9.origin_read_evidence": "louver symbol on MH2.1-R1: bubble L/5 at (1772,1805), leader to the grey louvre bar on the east wall (ran: rendered and read at 200-400 dpi). Position is the symbol centre, +/-1.5 pt (about 50 mm) read by eye.",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "Height not printed; offset unchanged"
  },
  "short": "OBSERVED, MH2.1-R1 ([internal ref])"
 },
 {
  "id": "s9mx-eq-l-4",
  "move": {
   "x": 41592,
   "y": 5831
  },
  "values": {
   "station9.origin_read_status": "OBSERVED",
   "station9.origin_read_sheet": "MH2.1-R1",
   "station9.origin_read_evidence": "louver symbol on MH2.1-R1: bubble L/4 at (1772,1687), leader to the grey louvre bar on the east wall (ran: rendered and read at 200-400 dpi). Position is the symbol centre, +/-1.5 pt (about 50 mm) read by eye.",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "Height not printed; offset unchanged"
  },
  "short": "OBSERVED, MH2.1-R1 ([internal ref])"
 },
 {
  "id": "s9mx-eq-dh-6",
  "move": {
   "x": 40749,
   "y": 8284
  },
  "values": {
   "station9.origin_read_status": "OBSERVED",
   "station9.origin_read_sheet": "MH2.1-R1",
   "station9.origin_read_evidence": "duct heater symbol on MH2.1-R1: bubble DH/6 at (1772,1753), leader to the grey box with the triangle in the 400x400 duct (ran: rendered and read at 200-400 dpi). Position is the symbol centre, +/-1.5 pt (about 50 mm) read by eye.",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "Height not printed; offset unchanged. M7.1 says DH-6 serves ERV-2 (model ERV-2 on the MECH level at 40 788, 6 255); level kept as modelled"
  },
  "short": "OBSERVED, MH2.1-R1 ([internal ref])"
 },
 {
  "id": "s9mx-eq-vef-1",
  "move": {
   "x": 18837,
   "y": 15196
  },
  "values": {
   "station9.origin_read_status": "OBSERVED",
   "station9.origin_read_sheet": "EP2.2-R0",
   "station9.origin_read_evidence": "Fan symbol with tag VEF-1 and key note 4 'DEDICATED VEHICLE EXHAUST FAN. CONFIRM LOCATION WITH OWNER PRIOR TO ROUGH-IN' on EP2.2-R0 (ran: rendered 300 dpi). Symbol centre taken from the tag offset, +/-1 pt (35 mm). Inside bay 117 outline (x 11183..35865, y 3323..21013).",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "EP2.2-R0 key note 4: confirm location with owner prior to rough-in; MH2.2 key note 15 and A202 key note 21: fans, ductwork, drops and controls by the City (NIC, approximate location). A202 draws five dashed capture rails, one per bay line (x about 12 067, 17 080, 21 956, 26 835, 31 710; y about 4 433 to 17 768); no drops or nozzles are drawn. Height: hung at roof structure, not printed"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9mx-eq-vef-2",
  "move": {
   "x": 28620,
   "y": 15196
  },
  "values": {
   "station9.origin_read_status": "OBSERVED",
   "station9.origin_read_sheet": "EP2.2-R0",
   "station9.origin_read_evidence": "Fan symbol with tag VEF-2 and key note 4 'DEDICATED VEHICLE EXHAUST FAN. CONFIRM LOCATION WITH OWNER PRIOR TO ROUGH-IN' on EP2.2-R0 (ran: rendered 300 dpi). Symbol centre taken from the tag offset, +/-1 pt (35 mm). Inside bay 117 outline (x 11183..35865, y 3323..21013).",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "EP2.2-R0 key note 4: confirm location with owner prior to rough-in; MH2.2 key note 15 and A202 key note 21: fans, ductwork, drops and controls by the City (NIC, approximate location). A202 draws five dashed capture rails, one per bay line (x about 12 067, 17 080, 21 956, 26 835, 31 710; y about 4 433 to 17 768); no drops or nozzles are drawn. Height: hung at roof structure, not printed"
  },
  "short": "OBSERVED, EP2.2-R0 ([internal ref])"
 },
 {
  "id": "s9mx-eq-geo-manifold",
  "move": null,
  "values": {
   "station9.origin_read_status": "OBSERVED (position) / level conflict",
   "station9.origin_read_sheet": "MY2.1-R0 key note 2",
   "station9.origin_read_evidence": "Key note 2 (not 1) on MY2.1-R0: 'GEOTHERMAL GROUND HEAT EXCHANGER LOOP MANIFOLD LOW ON WALL IN MECH ROOM'. The flag 2 leader ends on a pair of east-west headers with loop stubs along the north wall of SPRINKLER ROOM 126, grid 8-9 at F; headers span pt x 1564..1621, about model x 38 300..40 280 (ran: rendered 220 dpi). Point is the header-pair centre; inside room 126 outline (x 37391..41235, y 2588",
   "station9.origin_read_ref": "[internal ref]",
   "station9.conflict_level": "MY2.1-R0 key note 2 draws the manifold low on the north wall of Sprinkler Room 126 on the main floor at about (39 275, 28 356); the model holds it on the MECH level (the earlier lane's note 1 hint, room 221). Not moved: a level change is not made by this step"
  },
  "short": "OBSERVED, MY2.1-R0 ([internal ref])"
 },
 {
  "id": "s9fa-duct-smoke-mua",
  "move": null,
  "values": {
   "station9.origin_read_status": "INFERRED (rule, no point)",
   "station9.origin_read_sheet": "E6.3-R0 note 2; E5.2-R0",
   "station9.origin_read_evidence": "E6.3 note 2: 'PROVIDE A DUCT MOUNTED SMOKE DETECTOR WITHIN THE MAIN SUPPLY AIR DUCT OF MUA UNITS' (ran: read and rendered). E5.2 lists one zone, 'MAKEUP AIR UNIT DUCT DETECTOR'. No plan (EP2.x, MH2.x, M1.2, M3.1) draws a detector symbol, tag or flag. The rule fixes the duct (main supply of each MUA) but not the station along it, so no point is given.",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "E6.3 note 2 asks for a duct smoke detector in the main supply duct of the MUA units (plural: MUA-1 on the roof, MUA-2 in 221); the model has one. No station along a duct is printed"
  },
  "short": "INFERRED, E6.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-controller-1",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "M5.3 is a schematic network diagram; it names only a room or zone (MECH ROOM 221). M5.3 note 1: 'NETWORK DIAGRAM IS SCHEMATIC ... ACTUAL NETWORK ARCHITECTURE AND THE NUMBER OF FIELD CONTROLLERS MAY VARY AS SHOWN.' No plan places it (ran: word search across every M, E and MH/MY/MP/MF sheet).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-controller-2",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "M5.3 is a schematic network diagram; it names only a room or zone (MECH ROOM 221). M5.3 note 1: 'NETWORK DIAGRAM IS SCHEMATIC ... ACTUAL NETWORK ARCHITECTURE AND THE NUMBER OF FIELD CONTROLLERS MAY VARY AS SHOWN.' No plan places it (ran: word search across every M, E and MH/MY/MP/MF sheet).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-supervisory-controller",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "M5.3 is a schematic network diagram; it names only a room or zone (MECH ROOM 221). M5.3 note 1: 'NETWORK DIAGRAM IS SCHEMATIC ... ACTUAL NETWORK ARCHITECTURE AND THE NUMBER OF FIELD CONTROLLERS MAY VARY AS SHOWN.' No plan places it (ran: word search across every M, E and MH/MY/MP/MF sheet).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-controller-3",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "M5.3 is a schematic network diagram; it names only a room or zone (MAIN FLOOR NORTH). M5.3 note 1: 'NETWORK DIAGRAM IS SCHEMATIC ... ACTUAL NETWORK ARCHITECTURE AND THE NUMBER OF FIELD CONTROLLERS MAY VARY AS SHOWN.' No plan places it (ran: word search across every M, E and MH/MY/MP/MF sheet).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-controller-4",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "M5.3 is a schematic network diagram; it names only a room or zone (APPARATUS BAYS). M5.3 note 1: 'NETWORK DIAGRAM IS SCHEMATIC ... ACTUAL NETWORK ARCHITECTURE AND THE NUMBER OF FIELD CONTROLLERS MAY VARY AS SHOWN.' No plan places it (ran: word search across every M, E and MH/MY/MP/MF sheet).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-controller-5",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "M5.3 is a schematic network diagram; it names only a room or zone (MAIN FLOOR EAST). M5.3 note 1: 'NETWORK DIAGRAM IS SCHEMATIC ... ACTUAL NETWORK ARCHITECTURE AND THE NUMBER OF FIELD CONTROLLERS MAY VARY AS SHOWN.' No plan places it (ran: word search across every M, E and MH/MY/MP/MF sheet).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-controller-6",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "M5.3 is a schematic network diagram; it names only a room or zone (SECOND FLOOR WEST). M5.3 note 1: 'NETWORK DIAGRAM IS SCHEMATIC ... ACTUAL NETWORK ARCHITECTURE AND THE NUMBER OF FIELD CONTROLLERS MAY VARY AS SHOWN.' No plan places it (ran: word search across every M, E and MH/MY/MP/MF sheet).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-controller-7",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "M5.3 is a schematic network diagram; it names only a room or zone (SECOND FLOOR NORTH). M5.3 note 1: 'NETWORK DIAGRAM IS SCHEMATIC ... ACTUAL NETWORK ARCHITECTURE AND THE NUMBER OF FIELD CONTROLLERS MAY VARY AS SHOWN.' No plan places it (ran: word search across every M, E and MH/MY/MP/MF sheet).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-network-lan-switch",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "M5.3 is a schematic network diagram; it names only a room or zone ((beside the patch panel; M5.3 labels it only NETWORK LAN SWITCH)). M5.3 note 1: 'NETWORK DIAGRAM IS SCHEMATIC ... ACTUAL NETWORK ARCHITECTURE AND THE NUMBER OF FIELD CONTROLLERS MAY VARY AS SHOWN.' No plan places it (ran: word search across every M, E and MH/MY/MP/MF sheet).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-patch-panel",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "M5.3 is a schematic network diagram; it names only a room or zone (IT ROOM (105)). M5.3 note 1: 'NETWORK DIAGRAM IS SCHEMATIC ... ACTUAL NETWORK ARCHITECTURE AND THE NUMBER OF FIELD CONTROLLERS MAY VARY AS SHOWN.' No plan places it (ran: word search across every M, E and MH/MY/MP/MF sheet).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-m53-p035",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "'BI - Gas Detector Alarm Status' is a control point on the M5.3 schematic, not a device with a plan symbol. Its host is the gas detection panel (place not given) or the City-designed vehicle exhaust fan controls (MH2.2 key note 15; see VEF-1/2 reads).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9mx-ctl-m53-p043",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "M5.3-R0 (schematic network diagram) and every M/E plan",
   "station9.origin_read_evidence": "'BI - Fan Status (vehicle exhaust fan system)' is a control point on the M5.3 schematic, not a device with a plan symbol. Its host is the gas detection panel (place not given) or the City-designed vehicle exhaust fan controls (MH2.2 key note 15; see VEF-1/2 reads).",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, M5.3-R0 ([internal ref])"
 },
 {
  "id": "s9pw-input-inv01",
  "move": {
   "x": 38918,
   "y": 11379
  },
  "values": {
   "station9.origin_read_status": "INFERRED",
   "station9.origin_read_sheet": "EL2.2-R0",
   "station9.origin_read_evidence": "EL2.2-R0 draws a single rectangle (about 630 x 390 mm) in room 221 north end, beside Pnl EM, with ONE leader from the stacked labels INV01 / INV02 / INV03 / INV04 (text at sheet x 1591 pt, y 759-787 pt) and key note 2 symbol beneath it. Rule (INFERRED): all four inverters are in that one cabinet on the steel channel rack; the sheet gives no order or spacing inside it, so INV01 is placed at the cab",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "EL2.2-R0 draws one cabinet (about 630 x 390) in room 221 with one leader from the four labels; all four sit at its point (order inside the cabinet not printed). E6.1-R2 prints 1004/1137/667/678 W against fixture sums 948/1077/600/610 W"
  },
  "short": "INFERRED, EL2.2-R0 ([internal ref])"
 },
 {
  "id": "s9pw-input-inv02",
  "move": {
   "x": 38918,
   "y": 11379
  },
  "values": {
   "station9.origin_read_status": "INFERRED",
   "station9.origin_read_sheet": "EL2.2-R0",
   "station9.origin_read_evidence": "EL2.2-R0 draws a single rectangle (about 630 x 390 mm) in room 221 north end, beside Pnl EM, with ONE leader from the stacked labels INV01 / INV02 / INV03 / INV04 (text at sheet x 1591 pt, y 759-787 pt) and key note 2 symbol beneath it. Rule (INFERRED): all four inverters are in that one cabinet on the steel channel rack; the sheet gives no order or spacing inside it, so INV02 is placed at the cab",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "EL2.2-R0 draws one cabinet (about 630 x 390) in room 221 with one leader from the four labels; all four sit at its point (order inside the cabinet not printed). E6.1-R2 prints 1004/1137/667/678 W against fixture sums 948/1077/600/610 W"
  },
  "short": "INFERRED, EL2.2-R0 ([internal ref])"
 },
 {
  "id": "s9pw-input-inv03",
  "move": {
   "x": 38918,
   "y": 11379
  },
  "values": {
   "station9.origin_read_status": "INFERRED",
   "station9.origin_read_sheet": "EL2.2-R0",
   "station9.origin_read_evidence": "EL2.2-R0 draws a single rectangle (about 630 x 390 mm) in room 221 north end, beside Pnl EM, with ONE leader from the stacked labels INV01 / INV02 / INV03 / INV04 (text at sheet x 1591 pt, y 759-787 pt) and key note 2 symbol beneath it. Rule (INFERRED): all four inverters are in that one cabinet on the steel channel rack; the sheet gives no order or spacing inside it, so INV03 is placed at the cab",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "EL2.2-R0 draws one cabinet (about 630 x 390) in room 221 with one leader from the four labels; all four sit at its point (order inside the cabinet not printed). E6.1-R2 prints 1004/1137/667/678 W against fixture sums 948/1077/600/610 W"
  },
  "short": "INFERRED, EL2.2-R0 ([internal ref])"
 },
 {
  "id": "s9pw-input-inv04",
  "move": {
   "x": 38918,
   "y": 11379
  },
  "values": {
   "station9.origin_read_status": "INFERRED",
   "station9.origin_read_sheet": "EL2.2-R0",
   "station9.origin_read_evidence": "EL2.2-R0 draws a single rectangle (about 630 x 390 mm) in room 221 north end, beside Pnl EM, with ONE leader from the stacked labels INV01 / INV02 / INV03 / INV04 (text at sheet x 1591 pt, y 759-787 pt) and key note 2 symbol beneath it. Rule (INFERRED): all four inverters are in that one cabinet on the steel channel rack; the sheet gives no order or spacing inside it, so INV04 is placed at the cab",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "EL2.2-R0 draws one cabinet (about 630 x 390) in room 221 with one leader from the four labels; all four sit at its point (order inside the cabinet not printed). E6.1-R2 prints 1004/1137/667/678 W against fixture sums 948/1077/600/610 W"
  },
  "short": "INFERRED, EL2.2-R0 ([internal ref])"
 },
 {
  "id": "s9pw-assist-d103-ps902",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "",
   "station9.origin_read_evidence": "The PS902 is only a line in the 08 06 71 hardware group 07 (D103; spec PDF p. 363) with no location text. E4.3-R0 is a schematic: item 4 'power supply - Crest 88-50 or approved equal' with no plan position. EP2.1-R1 (rendered at 150 dpi around D103 / UTR 103 / WR 104 / Floor Watch 3.12) shows the strike, pushbuttons, ADO P2-37, keynote 23 pull-cord station and call circuits, no power-supply symbol",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND,  ([internal ref])"
 },
 {
  "id": "s9sx-PLAN-HANGER-48-1",
  "move": {
   "x": 12602,
   "y": 19296
  },
  "values": {
   "station9.origin_read_status": "OBSERVED",
   "station9.origin_read_sheet": "S103-R1 plan detail A",
   "station9.origin_read_evidence": "Detail A is the enlargement of the slide-pole platform drawn in the S103 main plan at grids 3-4 / E (leader with 'A S103' there). Its leader 'HSS 48x4.8 HANGER (2 LOCATIONS) Tf=25 kN' ends in a circle at the south side of beam B1, where the HSS 76x76x6.4 cross member meets it. Grid 3 = 11277.3 and E = 21013.5 in the model frame, so 12602 / 19296.",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "S407-R1 section 4 prints 1741 from grid E against the plan detail's 1717 (kept, plan detail used); the '2 LOCATIONS' note is unresolved (one hanger drawn); top elevation not printed"
  },
  "short": "OBSERVED, S103-R1 ([internal ref])"
 },
 {
  "id": "s9sx-PLAN-C100-OPEN-6",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "S104-R1",
   "station9.origin_read_evidence": "Vector scan of S104-R1 (ran): exactly five 43.2 pt (1524 mm) squares with the X-and-OPEN symbol, at x 13678, 18656, 23533, 28410, 33186 mm, y 20099 mm, which are the model's OPEN-1..5. No sixth square on the main roof plan or the high-roof inset; none on S101-S103. The only other framed roof opening is the ROOF ACCESS HATCH (leader 'C100x8 framing around roof access hatch'), already in the model a",
   "station9.origin_read_ref": "[internal ref]",
   "station9.origin_read_note": "S104-R1 draws exactly five OPEN boxes (x 13 678, 18 656, 23 533, 28 410, 33 186; y 20 099); with the roof hatch (s9sx-C100-HATCH-*) that likely makes the six: this planned element may be the hatch counted twice"
  },
  "short": "NOT_FOUND, S104-R1 ([internal ref])"
 },
 {
  "id": "s9sx-PLAN-ENTRANCE-STRUTS",
  "move": null,
  "values": {
   "station9.origin_read_status": "NOT_FOUND",
   "station9.origin_read_sheet": "S002-R1 detail E; S102-R1",
   "station9.origin_read_evidence": "S002-R1/E gives the angle pair 2-L102x102x7.9 @ 900 O/C between the weld plate (325x150x16 @ 900 O/C) and the continuous shelf angle, 'length of angles 200+/-', 'see arch' and 'confirm with architectural drawings'. No dimension from a corner or door jamb to the first or last strut is printed anywhere I read (S002 detail E, S102 plan with 'ENTRANCE SLAB REFER TO DETAIL E/S002 TYPICAL', S201 pilaste",
   "station9.origin_read_ref": "[internal ref]"
  },
  "short": "NOT_FOUND, S002-R1 ([internal ref])"
 }
];

type El = { id: string; kind: string; planned?: unknown; levelId?: string; offsetMm?: number; position?: { x: number; y: number }; placement?: { position: { x: number; y: number } } & Record<string, unknown>; values?: Record<string, unknown> };

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "component"] },
  parameters: {},
  run(ctx) {
    ctx.label("Station 9 origin apply: sheet positions for elements at the origin");
    const counts = { moved: 0, valued: 0, missing: [] as string[] };
    for (const r of ROWS) {
      const el = ctx.model.find(r.id) as unknown as El | undefined;
      if (!el) { counts.missing.push(r.id); continue; }
      if (r.move) {
        const at = el.kind === "component" ? el.placement?.position : el.position;
        if (at && (at.x !== r.move.x || at.y !== r.move.y)) {
          if (el.kind === "component") ctx.edit({ type: "set_element_placement", elementId: r.id, placement: { ...el.placement, position: { x: r.move.x, y: r.move.y } } } as never);
          else if (el.planned !== undefined) ctx.edit({ type: "place_planned_part", partId: r.id, levelId: el.levelId, position: { x: r.move.x, y: r.move.y }, offsetMm: el.offsetMm ?? 0 } as never);
          else ctx.edit({ type: "move_elements", ids: [r.id], delta: { x: r.move.x - at.x, y: r.move.y - at.y } } as never);
          counts.moved++;
        }
      }
      if (el.kind === "part" && !r.move) continue; // not found on a sheet: the record stays in the pinned read (parts may carry open issues)
      if (el.kind === "part") {
        // A part takes only its type's parameters (MUTINY-LOG RA-21): append one line to the evidence field its type has.
        const key = ["station9_evidence", "evidence", "source"].find((k) => typeof el.values?.[k] === "string");
        if (!key) { counts.missing.push(r.id + " (no evidence field)"); continue; }
        const was = String(el.values![key]);
        const add = " | " + MARK + r.short;
        if (!was.includes(MARK) && was.length + add.length > 400) { counts.missing.push(r.id + " (evidence field full)"); continue; }
        if (!was.includes(MARK)) {
          ctx.edit({ type: "set_parameters", id: r.id, scope: "instance", values: { [key]: was + add } } as never);
          counts.valued++;
        }
      } else {
        const diff = Object.fromEntries(Object.entries(r.values).filter(([k, v]) => (el.values?.[k] ?? null) !== v));
        if (Object.keys(diff).length) { ctx.edit({ type: "set_element_values", elementIds: [r.id], values: diff } as never); counts.valued++; }
      }
    }
    ctx.report("Station 9 origin apply (s9 origin reads, 1 December)", counts);
  },
});
