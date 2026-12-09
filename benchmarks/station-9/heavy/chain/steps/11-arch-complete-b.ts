// Station 9 stage B architecture completeness (tender 543-2022B): window openings, the glazed doors D100B, D106 and D107B,
// the held rooms, ceilings room by room, casework outside the kitchen, and the roof plan's skylights and access items. UNCHECKED.
// Generated from the Station 9 tender reads; the generator is not part of this folder. Do not edit by hand.
// Glazing lines 54, room labels 55, ceiling tags 80, casework 12, roof items 25, doors 3. Units mm; +x east, +y north.
import { defineScript, units, building, type ScriptContext } from "@permitzip/bim-script";

type P = readonly [number, number];
const BUILDING = "tender 543-2022B as issued for construction, not as-built";
// [id, level, a, b, band thickness, sheet]
const GLAZING: ReadonlyArray<readonly [string, string, P, P, number, string]> = [["s9ac-win-L1-GH001","L1",[5984,28843],[7184,28843],44,"A101-R0"],["s9ac-win-L1-GH002","L1",[11784,28834],[12334,28834],383,"A101-R0"],["s9ac-win-L1-GH003","L1",[15434,28813],[15984,28813],425,"A101-R0"],["s9ac-win-L1-GH004","L1",[16634,28813],[17234,28813],425,"A101-R0"],["s9ac-win-L1-GH005","L1",[22734,28834],[23334,28834],383,"A101-R0"],["s9ac-win-L1-GH006","L1",[23984,28834],[24534,28834],383,"A101-R0"],["s9ac-win-L1-GH007","L1",[27634,28813],[28184,28813],425,"A101-R0"],["s9ac-win-L1-GV001","L1",[3075,28276],[3075,25876],44,"A101-R0"],["s9ac-win-L1-GV002","L1",[7825,23826],[7825,23726],64,"A101-R0"],["s9ac-win-L1-GV003","L1",[8863,23826],[8863,23726],65,"A101-R0"],["s9ac-win-L1-GV004","L1",[10019,23826],[10019,23726],109,"A101-R0"],["s9ac-win-L1-GV005","L1",[11043,23826],[11043,23726],110,"A101-R0"],["s9ac-win-L1-GV006","L1",[41459,24476],[41459,23626],44,"A101-R0"],["s9ac-win-L1-GV007","L1",[10966,23676],[10966,22826],45,"A101-R0"],["s9ac-win-L1-GV008","L1",[41459,23576],[41459,21176],44,"A101-R0"],["s9ac-win-L1-GV009","L1",[11248,20876],[11248,17276],58,"A101-R0"],["s9ac-win-L1-GV010","L1",[11248,17226],[11248,15926],58,"A101-R0"],["s9ac-win-L1-GV011","L1",[3077,17126],[3077,14626],45,"A101-R0"],["s9ac-win-L1-GV012","L1",[11248,15876],[11248,13476],58,"A101-R0"],["s9ac-win-L1-GV013","L1",[11184,13076],[11184,11976],185,"A101-R0"],["s9ac-win-L1-GV014","L1",[11184,11926],[11184,10776],185,"A101-R0"],["s9ac-win-L1-GV015","L1",[3077,13426],[3077,8026],45,"A101-R0"],["s9ac-win-L1-GV016","L1",[3077,7976],[3077,5376],45,"A101-R0"],["s9ac-win-L1-GV017","L1",[3077,5326],[3077,2926],45,"A101-R0"],["s9ac-win-L1-GV018","L1",[11184,4026],[11184,2926],185,"A101-R0"],["s9ac-win-L2-GH001","L2",[924,20915],[1374,20915],44,"A102-R0"],["s9ac-win-L2-GH002","L2",[3474,8079],[7624,8079],45,"A102-R0"],["s9ac-win-L2-GH003","L2",[4574,13222],[7624,13222],44,"A102-R0"],["s9ac-win-L2-GH004","L2",[3574,28843],[8374,28843],44,"A102-R0"],["s9ac-win-L2-GH005","L2",[3474,76],[11524,76],45,"A102-R0"],["s9ac-win-L2-GH006","L2",[12674,28833],[13274,28833],383,"A102-R0"],["s9ac-win-L2-GH007","L2",[13924,28833],[14474,28833],383,"A102-R0"],["s9ac-win-L2-GH008","L2",[17574,28833],[18124,28833],383,"A102-R0"],["s9ac-win-L2-GH009","L2",[11674,2487],[18674,2487],45,"A102-R0"],["s9ac-win-L2-GH010","L2",[20024,28833],[20574,28833],383,"A102-R0"],["s9ac-win-L2-GH011","L2",[22474,28833],[23024,28833],383,"A102-R0"],["s9ac-win-L2-GH012","L2",[24874,28833],[25474,28833],383,"A102-R0"],["s9ac-win-L2-GH013","L2",[27324,28833],[27874,28833],383,"A102-R0"],["s9ac-win-L2-GH014","L2",[18724,2487],[28424,2487],45,"A102-R0"],["s9ac-win-L2-GH015","L2",[29774,28833],[30324,28833],383,"A102-R0"],["s9ac-win-L2-GH016","L2",[32224,28833],[32774,28833],383,"A102-R0"],["s9ac-win-L2-GH017","L2",[34674,28833],[35224,28833],383,"A102-R0"],["s9ac-win-L2-GH018","L2",[28474,2487],[35424,2487],45,"A102-R0"],["s9ac-win-L2-GH019","L2",[37074,28833],[37674,28833],383,"A102-R0"],["s9ac-win-L2-GH020","L2",[38924,28843],[41474,28843],44,"A102-R0"],["s9ac-win-L2-GV001","L2",[41459,28775],[41459,25675],44,"A102-R0"],["s9ac-win-L2-GV002","L2",[38522,25325],[38522,25075],44,"A102-R0"],["s9ac-win-L2-GV003","L2",[41459,25625],[41459,21175],44,"A102-R0"],["s9ac-win-L2-GV004","L2",[11248,20875],[11248,15925],59,"A102-R0"],["s9ac-win-L2-GV005","L2",[11248,15875],[11248,13475],59,"A102-R0"],["s9ac-win-L2-GV006","L2",[11248,13075],[11248,11975],59,"A102-R0"],["s9ac-win-L2-GV007","L2",[11248,11925],[11248,10775],59,"A102-R0"],["s9ac-win-L2-GV008","L2",[11248,4025],[11248,2925],59,"A102-R0"],["s9ac-win-L2-GV009","L2",[11509,2325],[11509,125],44,"A102-R0"]];
const DATUMS: Record<string, { sillMm: number; headMm: number; evidence: string; basis: string }> = {"L1-punched":{"sillMm":762,"headMm":2438,"evidence":"OBSERVED | REPORTED","basis":"A301-R1 4 north elevation: U/S WINDOW SILL 100 762, T/O WINDOW 102 438. Applied to every main-floor glazing line drawn in a wall 300 mm or thicker (the punched CW1 windows)."},"L1-storefront":{"sillMm":0,"headMm":2438,"evidence":"INFERRED | REPORTED","basis":"A301-R1 1 west and 2 east elevations: glazed screens run from the main floor to U/S CANOPY SOFFIT 102 438. Applied to thin main-floor glazing lines in exterior or glazed walls."},"L1-interior":{"sillMm":914,"headMm":2438,"evidence":"UNTESTED | ASSUMED","basis":"Interior glazing between the west block and the apparatus bay (grid 2, x 11 248). No elevation of these lites was read; sill 914 and the exterior head 2438 are assumed."},"L2-all":{"sillMm":585,"headMm":2591,"evidence":"OBSERVED | REPORTED","basis":"A301-R1 3 south, 4 north, 9 and 11 outdoor area elevations: U/S WINDOW SILL 104 547 (585 AFF), T/O WINDOW 106 553 (2591 AFF). Where the host wall is lower than the head (2590 glazed walls) the head is held to the wall top."}};
const WINDOW_SOURCE = "A301-R1 (Addendum 2) exterior elevations 1-4 and 9-14; general note 2 'ALL WINDOWS TO ALIGN WITH METAL WALL PANEL'; window type CW1 with glazing GL1 (A001-R1 legend)";
const MIN_WINDOW = 300, MAX_OFFSET = 250;
const DOORS: ReadonlyArray<{ mark: string; level: string; sheet: string; host: { id: string; from: number[]; to: number[]; thicknessMm: number; heightMm: number; kind: string; basis: string; evidence: string }; centre: number[]; widthMm: number; heightMm: number; operation: string; side: 1 | -1; evidence: string; rating: string; basis: string }> = [{"mark":"D107B","level":"L1","sheet":"A101-R0","host":{"id":"s9ac-w-D107B","from":[5771,25777],"to":[8487,25777],"thicknessMm":100,"heightMm":3048,"kind":"glazed","basis":"Glazed screen between Vestibule 107 and Lobby 106 on the A-GLAZ-FULL layer of A101-R0, collinear with L1-WH020 (y 25 777) and run west to the IT 105 enclosure (x 5 863 less half its 184 mm). The plan reader omits A-GLAZ-FULL from walls, so the frozen model has no host here.","evidence":"INFERRED | REPORTED"},"centre":[7809,25760],"widthMm":1062,"heightMm":2135,"operation":"SINGLE_SWING_RIGHT","side":1,"evidence":"OBSERVED | REPORTED","rating":"08 06 10 PDF 355, D107B, UL RATING blank","basis":"[internal ref] swing rule run once with A-GLAZ-FULL admitted as a door layer (diagnostic; it also recovers D108 where the frozen model has it, the regression check named in the door identity review): centre 20.993, 13.315 sheet m, 1062 mm, hinge east, opens north, tag 316 mm away. Handing follows D107A, the same swing on the same axis."},{"mark":"D106","level":"L1","sheet":"A101-R0","host":{"id":"s9ac-w-D106","from":[5863,22532],"to":[7683,22532],"thicknessMm":100,"heightMm":3048,"kind":"glazed","basis":"Glazed screen across the north passage between the W/C 104 enclosure (x 5 863) and the Floor Watch 108 wall L1-WV047 (x 7 683), collinear with L1-WH007 (y 22 532). Lobby corridor door per 08 06 10.","evidence":"INFERRED | REPORTED"},"centre":[6539,22564],"widthMm":1062,"heightMm":2135,"operation":"SINGLE_SWING_LEFT","side":1,"evidence":"OBSERVED | REPORTED","rating":"08 06 10 PDF 355, D106, UL RATING blank","basis":"Same diagnostic swing read: centre 19.723, 16.511 sheet m, 1062 mm, hinge west, opens north, tag 503 mm away."},{"mark":"D100B","level":"L1","sheet":"A101-R0","host":{"id":"s9ac-w-D100B","from":[5867,13279],"to":[5867,17270],"thicknessMm":100,"heightMm":3048,"kind":"glazed","basis":"Interior glazed screen on the east side of Vestibule 100, from L1-WH004's east end (y 13 279) to L1-WH005's (y 17 270). Detail 2/A509-R0 establishes the interior glazed frame; 08 06 10 calls D100B the interior barrier-free door.","evidence":"INFERRED | REPORTED"},"centre":[5882,14015],"widthMm":1062,"heightMm":2135,"operation":"SINGLE_SWING_LEFT","side":1,"evidence":"OBSERVED | REPORTED","rating":"08 06 10 PDF 355, D100B, UL RATING blank","basis":"Same diagnostic swing read: centre 19.066, 25.060 sheet m, 1062 mm, hinge south, opens west into the vestibule, tag 371 mm away."}];
// [level, number, name, label point, sheet]
const ROOMS: ReadonlyArray<readonly [string, string, string, P, string]> = [["L1","102","TRAINING CLASSROOM",[7371,8297],"A101-R0"],["L1","106","LOBBY",[9501,24838],"A101-R0"],["L1","113","SHOWER",[20250,26978],"A101-R0"],["L1","114","INVESTIGATORS OFFICE",[24554,26781],"A101-R0"],["L1","124","SCBA",[42272,9864],"A101-R0"],["L1","121","EVIDENCE",[27042,21880],"A101-R0"],["L1","114A","SLEEP QTRS",[27368,27644],"A101-R0"],["L1","107","VESTIBULE",[5835,26149],"A101-R0"],["L1","105","IT",[4208,24026],"A101-R0"],["L1","103","UTR",[4157,18814],"A101-R0"],["L1","101","LOBBY",[8119,15205],"A101-R0"],["L1","108","FLOOR WATCH",[8847,19061],"A101-R0"],["L1","111","CAPT/LIEUT OFFICE",[16577,26683],"A101-R0"],["L1","115","HAZMAT EQUP. STORAGE",[33788,26685],"A101-R0"],["L1","126","SPRINKLER ROOM",[39471,27704],"A101-R0"],["L1","123","HOSE WASH",[38838,14354],"A101-R0"],["L1","125","PPE STORAGE",[38645,7104],"A101-R0"],["L1","117","APPARATUS BAYS",[22347,14131],"A101-R0"],["L1","118","AMB RESTOCK",[20314,21622],"A101-R0"],["L1","120","W/R",[24845,21478],"A101-R0"],["L1","110","JAN.",[15336,25047],"A101-R0"],["L1","111A","SLEEP QTRS",[12678,27824],"A101-R0"],["L1","100","VESTIBULE",[4302,16296],"A101-R0"],["L1","102A","STORAGE",[5372,1583],"A101-R0"],["L1","102B","STORAGE",[9833,1583],"A101-R0"],["L1","112","STORAGE",[17784,21566],"A101-R0"],["L1","116","VESTIBULE",[40127,24738],"A101-R0"],["L1","109","CORR",[30451,24685],"A101-R0"],["L1","104","W/C",[4711,21950],"A101-R0"],["L1","119","JANTIOR",[22550,22520],"A101-R0"],["L1","122","TOOL REPAIR",[32632,21341],"A101-R0"],["L2","203","DAY ROOM",[6006,24604],"A102-R0"],["L2","215","OFFICE",[39532,27006],"A102-R0"],["L2","220","HOSE WASH",[38635,14573],"A102-R0"],["L2","221","MECH/ ELECTRICAL",[39423,5801],"A102-R0"],["L2","116","APPARATUS BAYS",[23482,15267],"A102-R0"],["L2","202","KITCHEN",[6924,19338],"A102-R0"],["L2","200","FITNESS AREA",[6933,3798],"A102-R0"],["L2","218","SHOWER",[28796,24359],"A102-R0"],["L2","219","SHOWER",[31942,24363],"A102-R0"],["L2","205","SUPPORT SERVICES",[13393,27117],"A102-R0"],["L2","206","SLEEP QTRS",[17422,27649],"A102-R0"],["L2","207","SLEEP QTRS",[19936,27649],"A102-R0"],["L2","208","SLEEP QTRS",[22309,27649],"A102-R0"],["L2","209","SLEEP QTRS",[24841,27649],"A102-R0"],["L2","210","SLEEP QTRS",[27214,27649],"A102-R0"],["L2","211","SLEEP QTRS",[29662,27649],"A102-R0"],["L2","212","SLEEP QTRS",[32001,27649],"A102-R0"],["L2","213","SLEEP QTRS",[34461,27649],"A102-R0"],["L2","214","SLEEP QTRS",[36958,27683],"A102-R0"],["L2","201","OUTDOOR AREA",[4392,10789],"A102-R0"],["L2","204","CORR LAUNDRY",[23966,24448],"A102-R0"],["L2","216A","JANITOR",[21154,24359],"A102-R0"],["L2","217","SHOWER",[26508,24359],"A102-R0"],["L2","216B",null,[22761,24359],"A102-R0"]];
const OUTLINES: Record<string, { outline: number[][]; basis: string }> = {"L1-101":{"outline":[[5871,12611],[8856,12611],[8856,13279],[11183,13279],[11183,18426],[7683,18426],[7683,22532],[5863,22532],[5867,13279]],"basis":"Lobby from the Vestibule 100 screen (D100B) east to grid 2 (L1-WV024-z2), the D102 recess at L1-bridge-28 to the south, north up the passage to the D106 screen; its east edge north of y 18 426 is the Floor Watch 108 wall L1-WV047. The kernel finds a gap where Floor Watch's south side has no drawn wall. Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L1-106":{"outline":[[5863,22532],[7683,22532],[7683,23725],[11183,23725],[11183,23062],[13818,23062],[13818,25777],[5863,25777]],"basis":"Elevator lobby closed at D106 (south), D107B (north, the new screen), D108 (Floor Watch's glazed front, y 23 725), DSTR1A (Stair 1, L1-bridge-15) and D109 (L1-bridge-39, x 13 818). The stretch x 13 818 at y 23 763-24 485 has no drawn wall; the D109 line is projected across it. Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L1-107":{"outline":[[3147,25727],[5863,25727],[5863,25777],[8487,25777],[8487,28817],[3147,28817]],"basis":"Vestibule between the west storefront (L1-WV004), the north wall with D107A, L1-WV003 (107.1 Storage beyond) and the IT 105 wall / D107B screen to the south. Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L1-108":{"outline":[[7683,18426],[11183,18426],[11183,23725],[7683,23725]],"basis":"Floor Watch inside L1-WV047, grid 2 and its glazed front L1-glazed-D108. The south side has no drawn wall on the read: closed at y 18 426, the south end of L1-WV047 (A602-R1 views 4-8 show the CMU/glazed enclosure). Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L1-109":{"outline":[[13818,23763],[33722,23763],[33722,25777],[13818,25777]],"basis":"Corridor between L1-bridge-12 and L1-WH020 from the D109 line (x 13 818) to the DSTR2A line (x 33 722). The D117 alcove south of L1-bridge-12 is left with the apparatus bays; the east approach beyond Stair 2 to D116B is left with Stair 2's landing (undecided on the sheet). Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L1-110":{"outline":[[13721,22437],[16574,22437],[16574,23763],[13721,23763]],"basis":"Janitor enclosure off D110: L1-WH030, L1-WV025, L1-WV032 and L1-bridge-12 (1/A701 places 110 here). Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L1-112":{"outline":[[16574,21013],[18671,21013],[18671,23763],[16574,23763]],"basis":"Storage off D112 between L1-WV032's line and L1-WV023, L1-WH036 to L1-bridge-12. Includes the space under Stair 1's upper flight: the sheet does not settle where it ends (held-rooms review). Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L1-116":{"outline":[[38204,23765],[41452,23765],[41452,25777],[38204,25777]],"basis":"Vestibule between D116B (L1-bridge-10) and D116A (east wall), L1-WH072 to L1-WH020. Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L1-117":{"outline":[[11183,3323],[35865,3323],[35865,21015],[30886,21015],[30886,23763],[28448,23763],[28448,21013],[11183,21013]],"basis":"One apparatus hall: the five four-fold door lines (y 3 323) to L1-WH036, grid 2 to L1-bridge-30/L1-WV050, with the D117 alcove up to L1-bridge-12. The bay-side opening to Hose Wash 123 (x 35 865, y 14 926-17 176) is closed on the wall line. Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L1-123":{"outline":[[35865,11965],[41452,11965],[41452,21015],[35865,21015]],"basis":"Hose wash tower footprint at the main floor: L1-WH071/WH067, the east wall, L1-bridge-19 and the bay-side line x 35 865 (opening closed on the line). The stair and equipment are inside. Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L1-124":{"outline":[[35865,8647],[41452,8647],[41452,11965],[35865,11965]],"basis":"SCBA between L1-WH074 and L1-WH071/WH067, off D124 (L1-bridge-30). Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L1-125":{"outline":[[35865,109],[41452,109],[41452,8647],[35865,8647]],"basis":"PPE Storage from the south wall L1-WH070 to L1-WH074, off D125 (L1-bridge-30); the 159 mm jog at L1-WV074 is ignored. Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L2-200":{"outline":[[1610,107],[11182,107],[11182,8008],[9004,8008],[9004,8116],[1610,8116]],"basis":"Fitness inside the south glazing, L2-WV041, L2-WV029 and L2-WH010 / L2-bridge-18 (D200). Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L2-201":{"outline":[[1620,8116],[9004,8116],[9004,13183],[1620,13183]],"basis":"Concrete patio between L2-WH010, L2-WH009, L2-WV041's line and L2-bridge-17: the walls around it, not the curb/guard walking-surface edge (A102 views 1-2), which this read does not carry. Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L2-202":{"outline":[[1620,13183],[9120,13183],[9120,13279],[11151,13279],[11151,21013],[1620,21013]],"basis":"Kitchen half of the open Kitchen/Day Room envelope, split on the range/TV partition line (L2-WH008 / L2-WH012, y 21 013) projected across its open ends. Includes the west corridor strip. The tender does not draw a separate line (held-rooms review: undecidable). Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L2-203":{"outline":[[715,21013],[11151,21013],[11151,28809],[715,28809]],"basis":"Day Room half of the same envelope, north of the projected partition to the north wall, L2-WV025 to grid 2. Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L2-204":{"outline":[[11151,23764],[38592,23764],[38592,26388],[11151,26388]],"basis":"Corridor spine between L2-WH028 and L2-bridge-10 from grid 2 to L2-bridge-11 (D215). The west return beside the Day Room is left in 203 (width undecidable). Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L2-205":{"outline":[[11190,26388],[16037,26388],[16037,28809],[11190,28809]],"basis":"Support Services between L2-WV012, L2-bridge-10, L2-WV002 and the north wall, off D205. Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."},"L2-220":{"outline":[[35860,11965],[41459,11965],[41459,21014],[35860,21014]],"basis":"Hose wash tower at the second floor: its wall faces, L2-bridge-16 to L2-bridge-15-z2. One flat polygon; it counts the stair void and open hose-peg strip as floor (held-rooms review asks for a datum decision). Wall centrelines on plan (the outline overlaps each bounding wall by half its thickness)."}};
const SKIP: Record<string, string> = {"L2-116":"A102-R0 prints APPARATUS BAYS 116 over the open-to-below bay: the main-floor room, not a second-floor space."};
// [level, kind, height, finish, at, sheet, text]
const CEILING_TAGS: ReadonlyArray<readonly [string, string, number | null, string | null, P, string, string]> = [["L1","finish-only",null,"WOOD",[4922,31372],"A201-R0","WOOD"],["L1","finish-only",null,"SALVAGED",[4921,31039],"A201-R0","SALVAGED"],["L1","exposed",null,null,[39450,29530],"A201-R0","EXP"],["L1","height",3048,"ACT",[12689,29229],"A201-R0","3048 AFF / ACT"],["L1","height",3048,"ACT",[15282,29223],"A201-R0","3048 AFF / ACT"],["L1","height",3048,"GWB",[20108,29223],"A201-R0","3048 AFF / GWB"],["L1","height",3048,"ACT",[25163,29223],"A201-R0","3048 AFF / ACT"],["L1","height",3048,"ACT",[27375,29223],"A201-R0","3048 AFF / ACT"],["L1","height",3048,"GWB",[9922,27998],"A201-R0","3048 AFF / GWB"],["L1","height",3048,"ACT",[6221,27688],"A201-R0","3048 AFF / ACT"],["L1","exposed",null,null,[33042,26878],"A201-R0","EXP"],["L1","height",3048,"ACT",[10582,25122],"A201-R0","3048 AFF / ACT"],["L1","height",3048,"ACT",[23852,25072],"A201-R0","3048 AFF / ACT"],["L1","height",3048,"ACT",[39182,24042],"A201-R0","3048 AFF / ACT"],["L1","exposed",null,null,[4307,23586],"A201-R0","EXP"],["L1","finish-only",null,"WOOD",[43766,23282],"A201-R0","WOOD"],["L1","open",null,null,[38213,23068],"A201-R0","OPEN"],["L1","finish-only",null,"SALVAGED",[43767,22949],"A201-R0","SALVAGED"],["L1","open",null,null,[14606,22714],"A201-R0","OPEN"],["L1","exposed",null,null,[40765,22650],"A201-R0","EXP"],["L1","height",3048,"GWB",[4714,21808],"A201-R0","3048 AFF / GWB"],["L1","open",null,null,[38213,21719],"A201-R0","OPEN"],["L1","open",null,null,[15232,21639],"A201-R0","OPEN"],["L1","height",3048,"ACT",[29848,21413],"A201-R0","3048 AFF / ACT"],["L1","height",3048,"ACT",[35090,21355],"A201-R0","3048 AFF / ACT"],["L1","height",3048,"GWB",[15107,20119],"A201-R0","3048 AFF / GWB"],["L1","exposed",null,null,[31138,19761],"A201-R0","EXP"],["L1","exposed",null,null,[21748,19760],"A201-R0","EXP"],["L1","exposed",null,null,[19084,19755],"A201-R0","EXP"],["L1","exposed",null,null,[28238,19755],"A201-R0","EXP"],["L1","exposed",null,null,[16861,19748],"A201-R0","EXP"],["L1","height",3048,"GWB",[23862,19170],"A201-R0","3048 AFF / GWB"],["L1","open",null,null,[39824,18582],"A201-R0","OPEN"],["L1","height",3048,"GWB",[5268,18418],"A201-R0","3048 AFF / GWB"],["L1","height",3048,"ACT",[8953,17988],"A201-R0","3048 AFF / ACT"],["L1","height",3048,"GWB",[4700,15565],"A201-R0","3048 AFF / GWB"],["L1","height",3048,"ACT",[13094,14769],"A201-R0","3048 AFF / ACT"],["L1","exposed",null,null,[38748,13956],"A201-R0","EXP"],["L1","height",3048,"GWB",[4579,12644],"A201-R0","3048 AFF / GWB"],["L1","height",3048,"GWB",[10039,12632],"A201-R0","3048 AFF / GWB"],["L1","exposed",null,null,[38758,10818],"A201-R0","EXP"],["L1","height",3048,"GWB",[12328,10037],"A201-R0","3048 AFF / GWB"],["L1","height",3048,"GWB",[5017,8294],"A201-R0","3048 AFF / GWB"],["L1","height",3048,"ACT",[5561,5185],"A201-R0","3048 AFF / ACT"],["L1","exposed",null,null,[38712,4649],"A201-R0","EXP"],["L1","height",3048,"ACT",[7732,-2422],"A201-R0","3048 AFF / ACT"],["L1","height",3048,"ACT",[6036,-2423],"A201-R0","3048 AFF / ACT"],["L2","height",2590,"GWB",[19913,30154],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[14105,30109],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[17350,30102],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[36940,30100],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[27159,30094],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[34443,30088],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[29593,30086],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[32004,30083],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[22252,30081],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[24693,30059],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"ACT",[43444,25986],"A202-R0","2590 AFF / ACT"],["L2","height",2590,"ACT",[23149,24138],"A202-R0","2590 AFF / ACT"],["L2","height",3373,"WOOD",[5486,22978],"A202-R0","3373 AFF / WOOD"],["L2","height",null,"GWB",[15127,21648],"A202-R0","ACT AFF / GWB"],["L2","height",2590,"ACT",[38221,21610],"A202-R0","2590 AFF / ACT"],["L2","height",2590,"GWB",[31727,19451],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[30140,19426],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[20307,19339],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[21994,19339],"A202-R0","2590 AFF / GWB"],["L2","height",2590,"GWB",[25262,19130],"A202-R0","2590 AFF / GWB"],["L2","finish-only",null,"WOOD",[797,18653],"A202-R0","WOOD"],["L2","finish-only",null,"SALVAGED",[797,18320],"A202-R0","SALVAGED"],["L2","height",3373,"WOOD",[6635,16465],"A202-R0","3373 AFF / WOOD"],["L2","exposed",null,null,[23695,15843],"A202-R0","EXP"],["L2","exposed",null,null,[38727,14710],"A202-R0","EXP"],["L2","height",2590,"ACT",[10343,14483],"A202-R0","2590 AFF / ACT"],["L2","height",3163,"GWB",[7153,14202],"A202-R0","3163 AFF / GWB"],["L2","open",null,null,[5205,9891],"A202-R0","OPEN"],["L2","height",3163,"GWB",[8524,6612],"A202-R0","3163 AFF / GWB"],["L2","exposed",null,null,[38701,4457],"A202-R0","EXP"],["L2","height",3373,"WOOD",[6338,3229],"A202-R0","3373 AFF / WOOD"],["L2","finish-only",null,"WOOD",[24687,1286],"A202-R0","WOOD"],["L2","finish-only",null,"SALVAGED",[24687,953],"A202-R0","SALVAGED"]];
const CEILING_DEFAULTS: Record<string, { heightMm: number; finish: string; basis: string; evidence: string }> = {"L1":{"heightMm":3048,"finish":"ACT","basis":"A201-R0 prints 3048 AFF on every tagged main-floor ceiling; an untagged room takes it","evidence":"INFERRED | REPORTED"},"L2":{"heightMm":2590,"finish":"GWB","basis":"A202-R0 typical 2590 AFF; an untagged room takes it","evidence":"INFERRED | REPORTED"}};
const TAG_REACH = 1500;
// [id, level, centre, width (x), depth (y), type, height, layer, sheet]
const CASE: ReadonlyArray<readonly [string, string, P, number, number, string, number, string, string]> = [["s9ac-mw-L1-01","L1",[23677,28263],4360,760,"desk",762,"A-FLOR-CASE","A101-R0"],["s9ac-mw-L1-02","L1",[16091,28221],4361,760,"desk",762,"A-FLOR-CASE","A101-R0"],["s9ac-mw-L1-03","L1",[21054,26428],544,1050,"vanity",915,"A-FLOR-CASE","A101-R0"],["s9ac-mw-L1-04","L1",[20500,22521],2190,1090,"counter",915,"A-FLOR-CASE","A101-R0"],["s9ac-mw-L1-05","L1",[23911,21756],495,947,"vanity",915,"A-FLOR-CASE","A101-R0"],["s9ac-mw-L1-06","L1",[9434,17734],3315,762,"desk",762,"A-FLOR-CASE","A101-R0"],["s9ac-mw-L1-07","L1",[4574,12824],2393,610,"counter",915,"A-FLOR-CASE","A101-R0"],["s9ac-mw-L1-08","L1",[39421,12440],3634,760,"desk",762,"A-FLOR-CASE","A101-R0"],["s9ac-mw-L2-01","L2",[22508,22835],757,1683,"counter",915,"A-FLOR-CASE","A102-R0"],["s9ac-mw-L2-02","L2",[27220,23151],544,1050,"vanity",915,"A-FLOR-CASE","A102-R0"],["s9ac-mw-L2-03","L2",[27948,23151],544,1050,"vanity",915,"A-FLOR-CASE","A102-R0"],["s9ac-mw-L2-04","L2",[31001,23151],544,1050,"vanity",915,"A-FLOR-CASE","A102-R0"]];
const CASE_HEIGHTS: Record<string, { heightMm: number; rule: string; evidence: string; source?: string }> = {"vanity":{"heightMm":915,"rule":"about 544 x 1050 or 495 x 947 washroom and shower vanities","source":"A601-R0 (Shower 113) and A606-R1 (Showers 217-219) print 915 to counter top; A900 section 1","evidence":"OBSERVED | REPORTED"},"desk":{"heightMm":762,"rule":"760 deep and over 3 m long (Floor Watch, offices)","source":"A602-R1 Floor Watch elevations print 762 (T/O DESK TO ALIGN); A900 sections 7 and 9","evidence":"OBSERVED | REPORTED"},"counter":{"heightMm":915,"rule":"any other casework piece","source":"A603-R0 Hose Wash counter 915 (3634 x 760, matching the plan piece); A900 sections 5, 10-12 for the rest","evidence":"OBSERVED (hose wash) / INFERRED (others) | REPORTED"}};
// [id, level, centre, width, depth, type, category, height, source, evidence, layer, sheet]
const FIX: ReadonlyArray<readonly [string, string, P, number, number, string, string, number, string, string, string, string]> = [["s9ac-fx-L1-004","L1",[12556,26310],2286,813,"murphy bed","furniture",610,"A900-R0 details 2-4 MURPHY BED; plan footprint is the bed let down","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FLOR-FIXT","A101-R0"],["s9ac-fx-L1-006","L1",[27187,26246],2286,686,"murphy bed","furniture",610,"A900-R0 details 2-4 MURPHY BED; plan footprint is the bed let down","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FLOR-FIXT","A101-R0"],["s9ac-fx-L1-007","L1",[22630,23369],1701,611,"shelving","casework",2134,"A900-R0 adjustable shelving; plan footprint","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FLOR-FIXT","A101-R0"],["s9ac-fx-L1-012","L1",[23615,20735],297,353,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FLOR-FIXT","A101-R0"],["s9ac-fx-L1-014","L1",[3466,18116],91,966,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FLOR-FIXT","A101-R0"],["s9ac-fx-L2-002","L2",[40891,28547],407,174,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-005","L2",[17830,28228],538,193,"wall shelf or wardrobe","casework",1830,"A606-R1 sleep quarters elevations","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-006","L2",[20268,28228],538,193,"wall shelf or wardrobe","casework",1830,"A606-R1 sleep quarters elevations","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-007","L2",[22706,28228],538,193,"wall shelf or wardrobe","casework",1830,"A606-R1 sleep quarters elevations","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-008","L2",[25145,28228],538,193,"wall shelf or wardrobe","casework",1830,"A606-R1 sleep quarters elevations","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-009","L2",[27583,28228],538,193,"wall shelf or wardrobe","casework",1830,"A606-R1 sleep quarters elevations","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-010","L2",[30022,28228],538,193,"wall shelf or wardrobe","casework",1830,"A606-R1 sleep quarters elevations","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-011","L2",[32460,28228],538,193,"wall shelf or wardrobe","casework",1830,"A606-R1 sleep quarters elevations","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-012","L2",[34898,28228],538,193,"wall shelf or wardrobe","casework",1830,"A606-R1 sleep quarters elevations","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-013","L2",[37337,28228],538,193,"wall shelf or wardrobe","casework",1830,"A606-R1 sleep quarters elevations","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-014","L2",[14252,28043],560,559,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-015","L2",[39911,27973],425,688,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-017","L2",[17889,27932],613,337,"locker","casework",1830,"A606-R1 sleep quarters elevations (LOCKERS)","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-018","L2",[20327,27932],613,337,"locker","casework",1830,"A606-R1 sleep quarters elevations (LOCKERS)","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-019","L2",[22765,27932],613,337,"locker","casework",1830,"A606-R1 sleep quarters elevations (LOCKERS)","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-020","L2",[25205,27932],613,337,"locker","casework",1830,"A606-R1 sleep quarters elevations (LOCKERS)","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-021","L2",[27643,27932],613,337,"locker","casework",1830,"A606-R1 sleep quarters elevations (LOCKERS)","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-022","L2",[30082,27932],613,337,"locker","casework",1830,"A606-R1 sleep quarters elevations (LOCKERS)","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-023","L2",[32520,27932],613,337,"locker","casework",1830,"A606-R1 sleep quarters elevations (LOCKERS)","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-024","L2",[34958,27932],613,337,"locker","casework",1830,"A606-R1 sleep quarters elevations (LOCKERS)","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-025","L2",[37397,27932],613,337,"locker","casework",1830,"A606-R1 sleep quarters elevations (LOCKERS)","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-047","L2",[40891,27196],407,173,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-050","L2",[40891,26947],407,174,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-052","L2",[40054,26297],712,688,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-054","L2",[40891,25596],407,173,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-057","L2",[40891,25347],407,174,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-059","L2",[39911,24697],425,688,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-064","L2",[40891,23996],407,173,"fixture","furniture",900,"plan footprint","OBSERVED (footprint) / UNTESTED (type, height) | ASSUMED","A-FU-FIX","A102-R0"],["s9ac-fx-L2-072","L2",[20980,21420],1829,610,"shelving","casework",2134,"A900-R0 adjustable shelving; plan footprint","OBSERVED (footprint) / UNTESTED (height) | ASSUMED","A-FU-FIX","A102-R0"]];
const EXTRA_WALLS: ReadonlyArray<{ id: string; level: string; from: number[]; to: number[]; thicknessMm: number; heightMm: number; kind: string; sheet: string; basis: string; evidence: string }> = [{"id":"s9ac-w-116-jamb","level":"L1","from":[38204,24422],"to":[38204,23765],"thicknessMm":200,"heightMm":3048,"kind":"interior","sheet":"A101-R0","basis":"A101-R0 draws the D116B jamb wall continuing south from the door to the Stair 2 wall L1-WH072; the plan read stops L1-bridge-10 at y 24 422, leaving a 562.5 mm face gap that kept Vestibule 116 from tracing (MUTINY-LOG.arch AC-02). This piece runs on L1-bridge-10's line to L1-WH072's centreline.","evidence":"OBSERVED | REPORTED"}];
const EXPOSED: Record<string, { heightMm: number; basis: string }> = {"L1-117":{"heightMm":7734,"basis":"Apparatus bays open to the roof: A401-R0 sections 2-3 show the bay to the roof structure; T/O STEEL 107 734 (the structure step's roof level, S104-R1). Was the bay door wall height (4567)."},"L1-123":{"heightMm":10111,"basis":"Hose wash tower open to its high roof: T/O HIGH PARAPET 110 721 (A401-R0); the structure step's high roof slab sits 2377 above 107 734 = 110 111."},"L2-220":{"heightMm":6149,"basis":"Same tower roof, 110 111 less the second floor 103 962."}};
const WINDOW_OVERRIDES: Record<string, { sillMm: number; headToWallTop: boolean; basis: string; evidence: string }> = {"s9ac-win-L1-GV008":{"sillMm":0,"headToWallTop":true,"basis":"A301-R1 2 east elevation: at grid E the CW1 stack runs from the main floor to T/O WINDOW 106 553 in six panels (two storeys). The main-floor part is held to the wall top (3962); the second-floor part is GV003.","evidence":"OBSERVED | REPORTED"}};
// [id, kind, centre, width (x), depth (y), source]
const ROOF: ReadonlyArray<readonly [string, string, P, number, number, string, number, number, string]> = [["s9ac-roof-skylight-1","skylight",[13716,20150],1524,1524,"A103-R0 keynote 4 SKYLIGHT (A-ROOF-GLAZ)",7788,685,"printed: T/O CURB MIN. 685 FROM T/O SHEATHING 107 788, so T/O curb 108 473 (A508-R0 detail 1 TYP. SKYLIGHT SECTION DETAIL); the glazing above the curb is not modelled"],["s9ac-roof-skylight-2","skylight",[18694,20150],1524,1524,"A103-R0 keynote 4 SKYLIGHT (A-ROOF-GLAZ)",7788,685,"printed: T/O CURB MIN. 685 FROM T/O SHEATHING 107 788, so T/O curb 108 473 (A508-R0 detail 1 TYP. SKYLIGHT SECTION DETAIL); the glazing above the curb is not modelled"],["s9ac-roof-skylight-3","skylight",[23571,20150],1524,1524,"A103-R0 keynote 4 SKYLIGHT (A-ROOF-GLAZ)",7788,685,"printed: T/O CURB MIN. 685 FROM T/O SHEATHING 107 788, so T/O curb 108 473 (A508-R0 detail 1 TYP. SKYLIGHT SECTION DETAIL); the glazing above the curb is not modelled"],["s9ac-roof-skylight-4","skylight",[28449,20150],1524,1524,"A103-R0 keynote 4 SKYLIGHT (A-ROOF-GLAZ)",7788,685,"printed: T/O CURB MIN. 685 FROM T/O SHEATHING 107 788, so T/O curb 108 473 (A508-R0 detail 1 TYP. SKYLIGHT SECTION DETAIL); the glazing above the curb is not modelled"],["s9ac-roof-skylight-5","skylight",[33224,20150],1524,1524,"A103-R0 keynote 4 SKYLIGHT (A-ROOF-GLAZ)",7788,685,"printed: T/O CURB MIN. 685 FROM T/O SHEATHING 107 788, so T/O curb 108 473 (A508-R0 detail 1 TYP. SKYLIGHT SECTION DETAIL); the glazing above the curb is not modelled"],["s9ac-roof-roof-access-hatch-4","roof-access-hatch",[38849,12569],1220,1220,"A103-R0 keynote 1 ROOF ACCESS HATCH (A-ROOF-ACCESS)",8058,300,"printed: curb 300 MIN (A508-R0 detail 7 ROOF HATCH SECTION), above the roof surface (scaled: sloped insulation top under the hatch, SE-E)"],["s9ac-roof-roof-walkway-or-ladder-5","roof-equipment-sleeper",[32912,10999],200,2311,"A103-R0 keynote 5 PROVIDE CUSTOM SLEEPER FOR MECH. EQUIP. (A-ROOF-ACCESS), with A508-R0 detail 8 ROOF TOP SLEEPER DETAIL",7992,150,"printed: T/O sleeper at least 150 above the insulation (A508-R0 detail 8), standing on the roof surface (scaled, SE-N)"],["s9ac-roof-roof-walkway-or-ladder-6","roof-equipment-sleeper",[33954,10999],200,2311,"A103-R0 keynote 5 PROVIDE CUSTOM SLEEPER FOR MECH. EQUIP. (A-ROOF-ACCESS), with A508-R0 detail 8 ROOF TOP SLEEPER DETAIL",7995,150,"printed: T/O sleeper at least 150 above the insulation (A508-R0 detail 8), standing on the roof surface (scaled, SE-N)"],["s9ac-roof-walkway-pad-1-1","roof-walkway-pad",[8191,17635],914,2688,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 1)",7995,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (NW-S)"],["s9ac-roof-walkway-pad-1-2","roof-walkway-pad",[8191,20322],914,2688,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 1)",7995,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (NW-W)"],["s9ac-roof-walkway-pad-2-1","roof-walkway-pad",[9213,15834],2958,915,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 2)",8031,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (NW-S)"],["s9ac-roof-walkway-pad-2-2","roof-walkway-pad",[12171,15834],2958,915,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 2)",8031,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (NW-S)"],["s9ac-roof-walkway-pad-2-3","roof-walkway-pad",[15129,15834],2958,915,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 2)",8031,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (NW-S)"],["s9ac-roof-walkway-pad-2-4","roof-walkway-pad",[18087,15834],2958,915,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 2)",8031,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (NW-S)"],["s9ac-roof-walkway-pad-2-5","roof-walkway-pad",[21046,15834],2958,915,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 2)",8092,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (NW-E)"],["s9ac-roof-walkway-pad-2-6","roof-walkway-pad",[24004,15834],2958,915,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 2)",8069,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (NE-W)"],["s9ac-roof-walkway-pad-2-7","roof-walkway-pad",[26962,15834],2958,915,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 2)",8014,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (NE-S)"],["s9ac-roof-walkway-pad-2-8","roof-walkway-pad",[29920,15834],2958,915,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 2)",8023,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (NE-S)"],["s9ac-roof-walkway-pad-2-9","roof-walkway-pad",[32878,15834],2958,915,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 2)",8033,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (NE-S)"],["s9ac-roof-walkway-pad-3-1","roof-walkway-pad",[34815,12365],916,2618,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 3)",8025,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (SE-N)"],["s9ac-roof-walkway-pad-3-2","roof-walkway-pad",[34815,14982],916,2618,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 3)",8076,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (SE-N)"],["s9ac-roof-walkway-pad-4-1","roof-walkway-pad",[35613,10598],2511,916,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 4)",7993,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (SE-E)"],["s9ac-roof-walkway-pad-4-2","roof-walkway-pad",[38124,10598],2511,916,"A103-R0 keynote 3 WALKING SURFACE (A-ROOF-PATT hatched band, run 4)",8043,25,"ASSUMED 25 thick on the roof surface (the pad thickness is not printed); surface scaled from the sloped insulation (SE-E)"],["s9ac-roof-scupper-N","roof-scupper",[38596,21135],625,391,"A103-R0 keynote 13 SCUPPER. REFER TO DETAILS (raised roof, north wall)",10127,100,"ASSUMED 100 high at the raised roof's low line (the scupper size is not printed on A103; A502-R0 detail 2.2 draws the canopy scupper, not this one)"],["s9ac-roof-scupper-S","roof-scupper",[38596,15913],625,391,"A103-R0 keynote 13 SCUPPER. REFER TO DETAILS (raised roof, south wall)",10127,100,"ASSUMED 100 high at the raised roof's low line (the scupper size is not printed on A103; A502-R0 detail 2.2 draws the canopy scupper, not this one)"]];
// Roof slopes (roof lane, 30 Nov): sloped-insulation facets, one shed roof each, falling at 2 % MIN to the RD drain they name (A103-R0).
const ROOF_SLOPES: ReadonlyArray<{ id: string; group: string; drain: string; outline: number[][]; directionDeg: number; baseAbsMm: number; thicknessMm: number; note: string }> = [{"id":"s9ac-roof-slope-NW-N","group":"main","drain":"NW","outline":[[529,28547],[21132,28547],[12192,21623]],"directionDeg":90,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-NW-W","group":"main","drain":"NW","outline":[[529,28547],[12192,21623],[529,13305]],"directionDeg":180,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-NW-S","group":"main","drain":"NW","outline":[[529,13305],[12192,21623],[21132,13305]],"directionDeg":-90,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-NW-E","group":"main","drain":"NW","outline":[[21132,28547],[21132,13305],[12192,21623]],"directionDeg":0,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-NE-N","group":"main","drain":"NE","outline":[[21132,28547],[41171,28547],[31700,21623]],"directionDeg":90,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-NE-W","group":"main","drain":"NE","outline":[[21132,28547],[31700,21623],[21132,13305]],"directionDeg":180,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-NE-S","group":"main","drain":"NE","outline":[[21132,13305],[31700,21623],[35548,15718]],"directionDeg":-80.4977,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-NE-E","group":"main","drain":"NE","outline":[[41171,28547],[41171,21330],[35548,21330],[35548,15718],[31700,21623]],"directionDeg":0,"baseAbsMm":7788,"thicknessMm":127,"note":"the raised roof block (48.732-54.879 x 17.745-23.357, A103-R0 A-WALL-EXT FNSH) is cut out; its own roof is the HIGH facets"},{"id":"s9ac-roof-slope-SW-N-1","group":"main","drain":"SW","outline":[[529,13305],[1724.5,13305],[1724.5,12691.8]],"directionDeg":90,"baseAbsMm":7895.4,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-SW-N-2","group":"main","drain":"SW","outline":[[8873.5,13305],[21132,13305],[12192,7323],[8873.5,9025.1]],"directionDeg":90,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-SW-N-3","group":"main","drain":"SW","outline":[[1724.5,13305],[8873.5,13305],[8873.5,13291.9],[1724.5,13291.9]],"directionDeg":90,"baseAbsMm":7907.4,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-SW-W-1","group":"main","drain":"SW","outline":[[529,13305],[1724.5,12691.8],[1724.5,1085.4],[529,373]],"directionDeg":180,"baseAbsMm":7997.4,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-SW-W-2","group":"main","drain":"SW","outline":[[8873.5,9025.1],[12192,7323],[8873.5,5345.5]],"directionDeg":180,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-SW-W-3","group":"main","drain":"SW","outline":[[8873.5,8008.7],[8873.5,5345.5],[1724.5,1085.4],[1724.5,8008.7]],"directionDeg":180,"baseAbsMm":7854.4,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-SW-S","group":"main","drain":"SW","outline":[[529,373],[12192,7323],[21132,373]],"directionDeg":-90,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-SW-E","group":"main","drain":"SW","outline":[[21132,13305],[21132,373],[12192,7323]],"directionDeg":0,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-SE-N","group":"main","drain":"SE","outline":[[21132,13305],[35548,15718],[41171,15718],[31700,7323]],"directionDeg":80.5,"baseAbsMm":7788,"thicknessMm":127,"note":"north face runs along the drawn centre-to-raised-roof valley line and the raised roof block's south wall; uphill is the normal of the line from (34.316,25.77) to (48.732,23.357), toward the north"},{"id":"s9ac-roof-slope-SE-W","group":"main","drain":"SE","outline":[[21132,13305],[31700,7323],[21132,373]],"directionDeg":180,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-SE-S","group":"main","drain":"SE","outline":[[21132,373],[31700,7323],[41171,373]],"directionDeg":-90,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-SE-E","group":"main","drain":"SE","outline":[[41171,15718],[41171,373],[31700,7323]],"directionDeg":0,"baseAbsMm":7788,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-HIGH-N","group":"high","drain":"N","outline":[[35939,18523],[41252,18523],[38284,20939]],"directionDeg":-90,"baseAbsMm":10127,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-HIGH-S","group":"high","drain":"S","outline":[[35939,18523],[38284,16108],[41252,18523]],"directionDeg":90,"baseAbsMm":10127,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-HIGH-NW","group":"high","drain":"N","outline":[[35939,20939],[38284,20939],[35939,18523]],"directionDeg":135.8544,"baseAbsMm":10127,"thicknessMm":127,"note":"corner facet falls to the drawn diamond valley N-W"},{"id":"s9ac-roof-slope-HIGH-NE","group":"high","drain":"N","outline":[[38284,20939],[41252,20939],[41252,18523]],"directionDeg":50.8539,"baseAbsMm":10127,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-HIGH-SW","group":"high","drain":"S","outline":[[35939,18523],[38284,16108],[35939,16108]],"directionDeg":-135.8425,"baseAbsMm":10127,"thicknessMm":127,"note":""},{"id":"s9ac-roof-slope-HIGH-SE","group":"high","drain":"S","outline":[[41252,18523],[41252,16108],[38284,16108]],"directionDeg":-50.8655,"baseAbsMm":10127,"thicknessMm":127,"note":""}];
const ROOF_RISE = 0.02;
const ROOF_SLOPE_SOURCE = {"main":"A103-R0 SLOPE 2% MIN. arrows and valley lines to the RD drain (T/O ROOF SHEATHING 107 788 printed (A703-R0, A511-R0, A512-R0, A401-R0, A504-R0, A507-R0, A508-R0 detail 2)); build-up 127 from T/O ROOF DRAIN 107 915 printed (A508-R0 detail 2): 127 above the sheathing, taken as the roof build-up at the drain; A001-R0 roof types R1/R2 (sloped polyiso insulation, R-40 average)","high":"A103-R0 raised roof diamond valleys and SLOPE 2% MIN. arrows to the scuppers (keynote 13); base ASSUMED: S104-R1 high roof deck top (U/S 110 073 printed on A703/A511/A512 plus 38 deck = 110 111) plus the same 16 mm build-up the main roof shows between deck top and T/O sheathing (107 788 against 107 772); build-up ASSUMED equal to the main roof's drain build-up; the high roof's own drain or scupper level is not printed"};
const SLAB_SUMP = {"id":"s9ac-fx-L1-002","at":[37858,28047],"diameter":760,"note":"Keynote 3 identifies the A101 generic fixture symbol as a sump pit connected to the weeping tile. MP4.1-R0 duplex sump detail identifies pumps P-3A/P-3B and a 150 mm float spacing. Excavation depth is unreported."};
const SLAB_FEATURES = [{"id":"trench-1","label":"Apparatus bay trench drain 1","note":"Keynote 6. Length ±10972 TYP. printed; width ≈300 scaled between solid lines. Grate at the low line of the drawn 0.5% falls. Grate and trough depth unprinted here.","heightBasis":"Main floor datum 100000 is the reference. Absolute grate lip and invert are unreported.","length":10972,"grade":0.5,"related":"s9pb-fixture-l1-117-td-1-1","footprint":[[13648,16123],[13948,5152]],"fall":[[[12564,12719],[13569,12719]],[[15068,12719],[14028,12719]],[[13128,17870],[13128,16917]],[[13798,3688],[13798,4570]]]},{"id":"trench-2","label":"Apparatus bay trench drain 2","note":"Keynote 6. Length ±10972 TYP. printed; width ≈300 scaled between solid lines. Grate at the low line of the drawn 0.5% falls. Grate and trough depth unprinted here.","heightBasis":"Main floor datum 100000 is the reference. Absolute grate lip and invert are unreported.","length":10972,"grade":0.5,"related":"s9pb-fixture-l1-117-td-1-2","footprint":[[18517,16123],[18817,5152]],"fall":[[[17432,12719],[18437,12719]],[[19937,12719],[18896,12719]],[[17996,17870],[17996,16917]],[[18667,3688],[18667,4570]]]},{"id":"trench-3","label":"Apparatus bay trench drain 3","note":"Keynote 6. Length ±10972 TYP. printed; width ≈300 scaled between solid lines. Grate at the low line of the drawn 0.5% falls. Grate and trough depth unprinted here.","heightBasis":"Main floor datum 100000 is the reference. Absolute grate lip and invert are unreported.","length":10972,"grade":0.5,"related":"s9pb-fixture-l1-117-td-1-3","footprint":[[23385,16123],[23685,5152]],"fall":[[[22300,12719],[23306,12719]],[[24805,12719],[23764,12719]],[[22865,17870],[22865,16917]],[[23535,3688],[23535,4570]],[[23359,20127],[23359,18152]]]},{"id":"trench-4","label":"Apparatus bay trench drain 4","note":"Keynote 6. Length ±10972 TYP. printed; width ≈300 scaled between solid lines. Grate at the low line of the drawn 0.5% falls. Grate and trough depth unprinted here.","heightBasis":"Main floor datum 100000 is the reference. Absolute grate lip and invert are unreported.","length":10972,"grade":0.5,"related":"s9pb-fixture-l1-117-td-1-4","footprint":[[28253,16123],[28553,5152]],"fall":[[[27169,12719],[28174,12719]],[[29673,12719],[28633,12719]],[[27733,17870],[27733,16917]],[[28403,3688],[28403,4570]]]},{"id":"trench-5","label":"Apparatus bay trench drain 5","note":"Keynote 6. Length ±10972 TYP. printed; width ≈300 scaled between solid lines. Grate at the low line of the drawn 0.5% falls. Grate and trough depth unprinted here.","heightBasis":"Main floor datum 100000 is the reference. Absolute grate lip and invert are unreported.","length":10972,"grade":0.5,"related":"s9pb-fixture-l1-117-td-1-5","footprint":[[33122,16123],[33422,5152]],"fall":[[[32037,12719],[33042,12719]],[[34542,12719],[33501,12719]],[[32601,17870],[32601,16917]],[[33272,3688],[33272,4570]]]},{"id":"apron","label":"Apparatus apron and Addendum 3 bay-edge dimension","note":"R1 cloud adds the 2388 dimension from the interior B-edge slab line to the upper apron/bay transition line at the east bay. Apron falls south at 2%. Keynote 24 squares remain centered about the bollard pairs.","heightBasis":"Fall 2% printed; absolute apron elevations are not on A100.","grade":2,"footprint":[[11276,2912],[35653,372]],"fall":[[[18596,2453],[18596,866]]]},{"id":"tower-upper","label":"Hose wash tower floor falls","note":"Four 0.5% fall arrows to the drawn point drain. Keynote 1 future equipment footprint inside the outline.","grade":0.5,"footprint":[[35935,20851],[41121,12102]],"fall":[[[36694,16264],[38016,16264]],[[40556,16088],[39163,16088]],[[38387,18822],[38387,18011]],[[39234,12895],[39234,14077]]]},{"id":"tower-middle","label":"Hose wash floor and housekeeping pad","note":"Drawn diagonals meet the round drain; the sheet gives no fall rate for this rectangle. Keynote 15 gives a housekeeping pad, size coordinated with the manufacturer.","footprint":[[35917,11890],[41139,8768]]},{"id":"tower-lower-west","label":"Hose wash south slab falls (west)","note":"The four 0.5% arrows converge at the low point in the drawn panel. The recessed strip between the panels is 200 + 200 wide and keyed 27 for flat gear-locker post mounting.","grade":0.5,"footprint":[[35953,6792],[38369,354]],"fall":[[[36235,3511],[37099,3511]],[[38210,3511],[37346,3511]],[[37223,4976],[37223,4288]],[[37223,2365],[37223,2753]]]},{"id":"tower-lower-east","label":"Hose wash south slab falls (east)","note":"The four 0.5% arrows converge at the low point in the drawn panel. The recessed strip between the panels is 200 + 200 wide and keyed 27 for flat gear-locker post mounting.","grade":0.5,"footprint":[[38722,6792],[41139,354]],"fall":[[[38898,3511],[39763,3511]],[[40874,3511],[40010,3511]],[[39886,4976],[39886,4288]],[[39886,2365],[39886,2753]]]},{"id":"pole-west","label":"Firepole landing mat depression (west)","note":"Keynote 5. Round depression ±Ø952 printed. Depth coordinated with the mat manufacturer. MP2.0-R0 keynote 6 calls for a floor drain below each mat.","diameter":952,"related":"s9pb-fixture-l1-117-west-pole-fd-1","footprint":[[13304,20656],[14257,19704]]},{"id":"pole-east","label":"Firepole landing mat depression (east)","note":"Keynote 5. Round depression ±Ø952 printed. Depth coordinated with the mat manufacturer. MP2.0-R0 keynote 6 calls for a floor drain below each mat.","diameter":952,"related":"s9pb-fixture-l1-117-east-pole-fd-1","footprint":[[32742,20656],[33695,19704]]},{"id":"washrooms","label":"Both public washrooms topping depression","note":"Keynote 10. ±2309 × ±5053, aligned with finish faces. Finished tile is flush with corridor flooring. Depression depth depends on the build-up and is not printed.","width":2309,"length":5053,"footprint":[[3474,22467],[5755,17423]]},{"id":"edge-north","label":"North concrete entry slab edge","note":"Keynote 11. Approx. 4270 wide × 1750 projection, aligned to glazing/door frame; coordinate with sidewalk extent.","related":"s9sx-ES-N","width":4270,"length":1750,"footprint":[[5931,30428],[10200,28823]]},{"id":"edge-west","label":"West concrete entry slab edge","note":"Keynote 11. ±2903 along slab edge and aligned with landscape sawcut. Grade line and slab elevation are separate.","related":"s9sx-ES-W","footprint":[[-7,15459],[3121,12566]]},{"id":"edge-east-north","label":"East concrete entry slab edge, north","note":"Keynote 11. Projects ±1736 from the main slab edge; coordinate with sidewalk extent.","related":"s9sx-ES-E2","footprint":[[41280,25701],[43079,23973]]},{"id":"edge-east-south","label":"East concrete entry slab edge, south","note":"Keynote 11. Projects ±1736 from the main slab edge; align with opening and coordinate with sidewalk extent.","related":"s9sx-ES-E1","footprint":[[41280,16176],[43079,14695]]},{"id":"grade-beam","label":"FW1 grade beam alignment","note":"General notes 1 and 5. Offset foundation/wall alignments are dimensioned at the E-line returns; preserve the tagged returns in the architectural read. See printed offsets and structural cross-check.","offsets":"E-line west: 203, 2398, 216, 2338, 61, 1329. E-line east: 2083, 457, 285, 2346, 92, 109 and 76. The strings dimension different faces and returns; they are not all beam centerline offsets.","related":"s9s-GB-5, s9s-GB-6, s9s-GB-9, s9s-GB-10, s9s-GB-13","footprint":[[11258,23973],[41562,20903]]}];
const ELEVATIONS = {"source":{"sheet":"A301-R1","revision":"Addendum 2","sha256":"92a8c3233901243a2ddc178bb5559253a5b953348605bf77d5e760cd07147fb5"},"extentFormat":"[material, lower projected model mm, upper projected model mm, base elevation absolute mm, top elevation absolute mm]; named fields are maxima and exclude drawn openings. Each extent is in its view's axis.","faces":[{"key":"west","view":"1/A301-R1","axis":"y","hosts":["wall-2a1872aef9b3d400-1","wall-a5687e3939518cf5-1","wall-5f0940cf35bab6ec-1","wall-9f2c6a0b0a93b929-1","wall-c4906b4766e94e89-1","wall-db082ba7a1ecd1b6-1","wall-ad89fedda998540f-1","wall-b0fb17a8d63d4916-1"],"datums":[100000,103962,108332,103048,107632,102438,102135],"text":"Brick above the 103048 soffit line and below the 107632 soffit below parapet. CMP-1 around the main-floor CW1, at canopy, raised parapet and returns. 435 end returns. Brick setting-out strings show 3800 / 19 courses and 6000 / 30 courses.","extents":[["brick",20734,28329,103048,107632],["brick",13622,20734,103048,107632],["brick",7628,13622,103048,107310],["brick",643,7628,103048,107632],["CMP-1 parapet",-68,29040,107632,108332],["CMP-1 upper step",15730,21318,108332,110650],["CMP-1 below brick",-68,29040,100000,103048]]},{"key":"east","view":"2/A301-R1","axis":"y","hosts":["wall-1597968468174e86-1","wall-c4fff7fb4b1ea7c9-1","wall-7e0653545898fd88-1","wall-ee7ec20bb98e8bdb-1"],"datums":[100000,103962,108332,104547,106553,102438],"text":"MWP vertical seams across the east field, except doors, CW1 and louvres. CMP-1 on the raised parapet and grid-E entrance canopy and opening surrounds. ±600 typical panel seams and two ±1200 Addendum 2 louvres.","extents":[["MWP field",-145,28989,100000,108332],["CMP-1 upper step",15680,21318,108332,110650],["CMP-1 canopy",23630,25713,102438,103962]]},{"key":"south","view":"3/A301-R1","axis":"x","hosts":["wall-fe9d4c936934b087-1","wall-40064ec99f2f1eec-1","wall-ac469a827ad8161e-1","wall-b610dd34a695585d-1","wall-aef382282d0a119c-1","wall-ecf1c9cf66ac98ea-1","wall-95da213a65f966d5-1","wall-551b96b8ff1669e4-1","wall-1d0732b5e221af5e-1","wall-cbb2d3247b93d38c-1","wall-c606f75f727c55d1-1","wall-4ff5810bde1959de-1","wall-97469bd776ca11e0-1","wall-e1d6d3465482314b-1"],"datums":[100000,103962,108332,104547,106553],"text":"MWP vertical field around CW1/GL1 clerestory and five bay openings. CMP-1 at the tall raised parapet, bay door jambs and the band below clerestory. Tower louvre ±600 above the east wall of the bay apron.","extents":[["MWP field",0,41630,100000,108332],["CMP-1 upper step",35560,41656,108332,110750],["CMP-1 band below glazing",11582,35407,104290,104547]]},{"key":"north","view":"4/A301-R1","axis":"x","hosts":["wall-aa461422ce7bad37-1","wall-fb2e6fdec63f6a96-1","wall-58ea8e951704dc26-1"],"datums":[100000,103962,108332,104547,106553,102438],"text":"MWP vertical field with expansion joints noted. Six W1 main-floor lites (762 sill plus 1676 height), eleven W2 second-floor lites and two wide CW1 lites. CMP-1 at the entrance canopy and tower/parapet projection.","extents":[["MWP field",1,41631,100000,108332],["CMP-1 upper step",35535,41631,108332,110650],["CMP-1 entry canopy",5970,10288,102438,103962]]},{"key":"wing_south","view":"5–6/A301-R1","hosts":["wall-fe9d4c936934b087-1","wall-3c6028e118d2205f-1","wall-db542f1ab81e9341-1"],"datums":[100000,103962,108332,104547,106553],"text":"Grid A–B width 2540. View 5 vertical MWP below CW1 sill 104547 with CMP-1 return. Opposite face in view 6 shows horizontal WOOD SALVAGED revised by Addendum 2 and a CMP-1 edge; wood from main floor to the window head line."},{"key":"wing_west","view":"7–8/A301-R1","hosts":["wall-3deeea69f22731a8-1","wall-190050dee380b629-1","wall-631e67e662cd868d-1","wall-0b76226277d36a24-1"],"datums":[100000,103962,108332,103048,107106],"text":"Grid 1 wing projections. Both views show horizontal WOOD SALVAGED from main floor to the 103048 soffit; view 8 continues it above the soffit on the upper return. View 7 has ALUM-2 edge trim and CMP-1 around CW1, below the 107106 deep glulam."},{"key":"outdoor_south","view":"9/A301-R1","hosts":["wall-250f256238d880e9-1","wall-388a03df92552b76-1"],"datums":[103962,104547,106553,107632,108332],"text":"MWP between second floor and 107632 soffit outside CW1; CMP-2 fascia 107632–108332. 4270 field width over 14 seams; ALUM-1 near grid-1 opening, with metal guard below."},{"key":"outdoor_west","view":"10/A301-R1","hosts":["wall-ad89fedda998540f-1"],"datums":[103962,107538,107632,108332],"text":"Grid C–D brick field 6000 wide, 30 brick courses, from second floor 103962 to T/O wall 107538. CMP-2 fascia above soffit 107632 to parapet 108332."},{"key":"outdoor_north","view":"11/A301-R1","hosts":["wall-574f4c72a8874723-1","wall-0a48537950d451c9-1"],"datums":[103962,104547,106553,107632,108332],"text":"MWP between second floor and soffit outside door and CW1; CMP-2 fascia 107632–108332. 4229 field width over 14 seams. ALUM-1 at grid-1 opening."},{"key":"outdoor_east","view":"12/A301-R1","hosts":["wall-82cb8ae0d290af0a-1"],"datums":[103962,106553,107632,108332],"text":"MWP field outside the door/CW1 transom; CMP-2 fascia from 107632 soffit to 108332 parapet. 305 from wall face at grid C."},{"key":"outdoor_returns","view":"13–14/A301-R1","hosts":["wall-388a03df92552b76-1","wall-0a48537950d451c9-1","wall-ad89fedda998540f-1"],"datums":[103048,103962,107632,108332],"text":"The two grid-1 returns carry ALUM-2 folded edges and CMP-1 below the metal guards, U/S soffit 103048 below floor 103962. ±383 matching vertical return; open to beyond above guards."}],"louvres":[{"id":"east-upper-1","host":"wall-ee7ec20bb98e8bdb-1","axis":"y","along":1595,"width":600,"bottom":106553,"top":107313,"view":"2/A301-R1","basis":"Printed ±600 typical width and T/O window datum 106553 at louvre bottom; height scaled approximately 760."},{"id":"east-upper-2","host":"wall-ee7ec20bb98e8bdb-1","axis":"y","along":5862,"width":600,"bottom":106553,"top":107313,"view":"2/A301-R1","basis":"Printed ±600 typical width and T/O window datum 106553 at louvre bottom; height scaled approximately 760."},{"id":"east-upper-3","host":"wall-ee7ec20bb98e8bdb-1","axis":"y","along":11349,"width":600,"bottom":106553,"top":107313,"view":"2/A301-R1","basis":"Printed ±600 typical width and T/O window datum 106553 at louvre bottom; height scaled approximately 760."},{"id":"east-lower-1","host":"wall-1597968468174e86-1","axis":"y","along":5558,"width":1200,"bottom":102750,"top":103510,"view":"2/A301-R1","basis":"Addendum 2 cloud: ±1200 (four panels), 2700 minimum. Bottom approx. 2750 above main floor 100000 and height approx. 760 scaled."},{"id":"east-lower-2","host":"wall-1597968468174e86-1","axis":"y","along":11044,"width":1200,"bottom":102750,"top":103510,"view":"2/A301-R1","basis":"Addendum 2 cloud: ±1200 (four panels), 2700 minimum. Bottom approx. 2750 above main floor 100000 and height approx. 760 scaled."},{"id":"south-tower","host":"wall-e1d6d3465482314b-1","axis":"x","along":37115,"width":600,"bottom":104547,"top":108332,"view":"3/A301-R1","basis":"Printed ±600, starts 949 east of grid 8. Bottom at sill line 104547 and top at parapet 108332."}],"sign":{"host":"wall-5f0940cf35bab6ec-1","view":"1/A301-R1","text":"STATION No.9","span":[7628,13673],"bottom":103048,"top":103770,"basis":"Letter base aligned with brick/soffit line 103048; top scaled at approximately 103770. The projection does not establish the mounting wall's depth."},"curtain":{"view":"2/A301-R1","mark":"CW1 / GL1 at grid E","ids":["s9ac-win-L1-GV008","s9ac-win-L2-GV003"],"hostIds":["wall-1597968468174e86-1","wall-c4fff7fb4b1ea7c9-1"],"span":[21115,23630],"bottom":100000,"top":106553,"note":"Six visibly continuous panels over two floors. ±2490 to white frame; lower rail centres marked ±1181 twice, upper rail centres ±966 twice. Adjacent northern glazing starts at 104547. Candidate has a 103962–104547 solid strip across the lower glazing width."}};
// Fix lane (30 Nov): the sheet's stair geometry, recorded on the frozen step's stairs (same ids). MUTINY-LOG.arch AC-10.
const STAIR_FIX: ReadonlyArray<{ id: string; values: Record<string, string | number> }> = [{"id":"station9b-stair-1","values":{"station9.geometry_status":"differs from sheet: the engine builds 12 + 11 risers, foot x 14236 (11T @ 280 = 3080, landing 102 067); A701-R0 draws 14 + 9 (MUTINY-LOG.arch AC-10)","station9.sheet_flights":"14 + 9 risers, 23 equal (A701-R0/3, /4 '14 EQ. RISERS', '9 EQ. RISERS')","station9.sheet_flight_1":"A701-R0/1 13T @ 280 = 3643: foot riser x 13675 to the landing at x 17318, centre y 21730, 14 risers, 100 000 to 102 409","station9.sheet_flight_2":"A701-R0/2 8T @ 280 = 2240: x 17034 to x 14794, centre y 23090, 9 risers, 102 409 to 103 962","station9.sheet_landing_top_mm":2409,"station9.sheet_landing_source":"T/O LANDING 102 409 printed on A701-R0/3 and /4","station9.correction_evidence":"OBSERVED (A701-R0 text layer and render, 30 Nov) | REPORTED; matches the structure lane's stringers s9sx-ST-S1-*"}},{"id":"station9b-stair-2","values":{"station9.geometry_status":"differs from sheet: the engine builds 12 + 11 risers (flight 1 3080, landing 102 067); A702-R0 draws 11 + 12 (MUTINY-LOG.arch AC-10)","station9.sheet_flights":"11 + 12 risers, 23 equal (A702-R0/3, /4 '11 EQ. RISERS 12 EQ. RISERS')","station9.sheet_flight_1":"A702-R0/1 10T @ 280 = 2800: foot riser x 36762 (scaled, +-30) to the landing at x 39562, centre y 23050, 11 risers, 100 000 to 101 895","station9.sheet_flight_2":"A702-R0/2 11T @ 280 = 3080: x 39807 to x 36727, centre y 21730, 12 risers, 101 895 to 103 962","station9.sheet_landing_top_mm":1895,"station9.sheet_landing_source":"101 895 = 11 of 23 equal risers; A702-R0/3, /4 print T/O LANDING with no figure; A702-R0/5 prints 102 409, Stair 1's figure (14 risers), taken as carried over from A701-R0/5: not followed (RFI)","station9.correction_evidence":"OBSERVED (A702-R0 text layer and render, 30 Nov) / INFERRED (landing figure) | REPORTED; matches s9sx-ST-S2-*"}}];
// Fix lane (30 Nov): the four west bollards of A101-R0's inside pairs at the apparatus bay piers, to S003-R1/E.
const BAY_IN: { note: string; slabThicknessMm: number; gapMm: number; topAboveFootingMm: number; embedMm: number; belowPipeMm: number; footingWideMm: number; pipeDiaMm: number; bollards: { id: string; at: number[]; pier: string; pairedWith: string }[] } | null = {"note":"Ran: A101-R0 shows these west posts at grids 4–7. A803-R0/1,1.1,1.2 gives a 230 mm offset to panel centre, cap datum 101050 and flush 6 mm cap with welded embed anchor. The S003-R1/E build-up with the existing modeled footing yields a 1025 mm cap; the exposed post follows A803. Guess: A101 symbols set the precise plan locations.","slabThicknessMm":350,"gapMm":150,"topAboveFootingMm":1525,"embedMm":1525,"belowPipeMm":150,"footingWideMm":500,"pipeDiaMm":203,"bollards":[{"id":"s9ac-bollard-bay-in-4w","at":[16028,4594],"pier":"grid 4, D1117-A/B","pairedWith":"s9as-bollard-gdo-2"},{"id":"s9ac-bollard-bay-in-5w","at":[20904,4594],"pier":"grid 5, D1117-B/C","pairedWith":"s9as-bollard-gdo-3"},{"id":"s9ac-bollard-bay-in-6w","at":[25781,4594],"pier":"grid 6, D1117-C/D","pairedWith":"s9as-bollard-gdo-4"},{"id":"s9ac-bollard-bay-in-7w","at":[30658,4594],"pier":"grid 7, D1117-D/E","pairedWith":"s9as-bollard-gdo-5"}]};

const at = (p: readonly number[]) => ({ x: units.mm(p[0]!), y: units.mm(p[1]!) });
type Pt = { x: number; y: number };
type Wall = { id: string; start: Pt; end: Pt; thickness: number; height: number; placement?: { levelId?: string }; values?: Record<string, unknown> };
type Opening = { id: string; hostId: string; offset: number; width: number; mark?: string; openingType?: string };
// Included in the generated architecture step, after the opening and elevation reads.
type WallValue = string | number | boolean;
type WallLine = {
  kind: "line"; levelId: string; start: Pt; end: Pt;
  startOffsetMm: number; endOffsetMm: number; lateral: "center"; vertical: "bottom";
};
type ApplyWall = {
  id: string; start: Pt; end: Pt; thickness: number; height: number;
  placement: WallLine; values?: Record<string, WallValue>;
};
type ApplyOpening = {
  id: string; hostId: string; offset: number; width: number; height: number;
  mark?: string; openingType: string; typeId?: string; values?: Record<string, WallValue>;
};
type WallMountedPart = {
  id: string; host?: { kind: string; elementId?: string; stationMm?: number; side?: number; faceOffsetMm?: number };
};

type WallPiece = {
  id: string; to: number; mark: string; ref: string; basis: string;
  height?: number;
  keepPlanLabel?: boolean;
};

function applyWallGeometry(ctx: ScriptContext, phase: "add" | "split" | "door-conflict") {
  const plan = "[internal ref]#A101-";
  const upper = "[internal ref]#A102-";
  const stair = "[internal ref]#A701-";
  const a606 = "[internal ref]#A606-";
  const a603 = "[internal ref]#A603-";
  const a604 = "[internal ref]#A604-";
  const a602 = "[internal ref]#A602-";
  const l1 = "station9b-level-L1-frame-100000";
  const l2 = "station9b-level-L2-frame-103962";
  const eastBay = a604 + "r04c03; " + a604 + "r04c04";
  const geometryDone: string[] = [];
  const rehosted: string[] = [];
  let mountedPartsRetained = 0;
  const xy = (x: number, y: number) => ({ x, y });
  const read = (mark: string, ref: string, basis: string) => ({
    "station9.wall_type": mark, "station9.read_ref": ref, "station9.wall_type_basis": basis,
  });
  const wall = (id: string) => {
    const w = ctx.model.find(id) as unknown as ApplyWall | undefined;
    if (w?.placement?.kind !== "line") throw new Error("Missing wall line: " + id);
    return w;
  };
  const setValues = (id: string, values: Record<string, WallValue | null>) => {
    const el = ctx.model.find(id);
    const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) => (el?.values?.[key] ?? null) !== value));
    if (Object.keys(changed).length) ctx.edit({ type: "set_element_values", elementIds: [id], values: changed } as never);
  };
  const originalSpan = (w: ApplyWall) => JSON.stringify({ start: w.start, end: w.end, thickness: w.thickness, height: w.height });
  const place = (w: ApplyWall, start: Pt, end: Pt, height = w.height) => {
    ctx.edit({ type: "set_element_placement", elementId: w.id, placement: { ...w.placement, start, end }, heightMm: height } as never);
    geometryDone.push(w.id);
  };
  const drawWall = (
    id: string, levelId: string, start: Pt, end: Pt, thickness: number, height: number,
    values: Record<string, WallValue>, baseOffsetMm = 0,
  ) => {
    if (ctx.model.find(id)) return;
    ctx.edit({ type: "create_element", kind: "wall", elementId: id, levelId, placement: { kind: "line", start, end },
      size: { thicknessMm: thickness, heightMm: height }, values, baseOffsetMm } as never);
    geometryDone.push(id);
  };
  const addWall = (id: string, level: string, from: Pt, to: Pt, thickness: number, height: number,
    mark: string, source: string, ref: string, basis: string, external = false, offset = 0, extra = {}) => {
    drawWall(id, level, from, to, thickness, height, {
      "station9.source": source, "station9.stage": "B", "station9.kind": external ? "exterior" : "interior",
      "architecture.is_external": external, ...read(mark, ref, basis), ...extra,
    }, offset);
  };
  if (phase === "door-conflict") {
    setValues("s9d-c6f10f64b478170030011e396a5d1953", {
      "station9.read_ref": stair + "r04c01; " + plan + "r01c02",
      "station9.conflict_dstr1a": "A701 single swing about 1040 (scaled at 4.2417 mm/px); A101 opposing leaves span 2170 (model kept); 08 06 10 p355 prints paired D2/H 1830 x 2135.",
    });
    return;
  }
  const hosted = (id: string, hostId: string, openingType: string, offset: number, width: number, height: number,
    sill: number, source: string, ref: string, extra: Record<string, WallValue> = {}) => {
    if (ctx.model.find(id)) return;
    ctx.edit({ type: "create_hosted", kind: "opening", elementId: id, hostId, openingType, s: offset, side: 1,
      size: { widthMm: width, heightMm: height }, values: {
        "opening.sill_mm": sill, "station9.source": source, "station9.stage": "B", "station9.read_ref": ref, ...extra,
      } } as never);
    geometryDone.push(id);
  };

  // Validate every opening against its future piece before emitting any edits. Recreate moved
  // openings with the same IDs because the pinned engine has no opening rehost command.
  const split = (id: string, axis: "x" | "y", pieces: WallPiece[]) => {
    const w = wall(id);
    const marker = "station9.pre_apply_wall";
    if (w.values?.[marker]) return;
    const length = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
    const station = (n: number) => (n - w.start[axis]) * length / (w.end[axis] - w.start[axis]);
    let from = w.start;
    const segments = pieces.map((piece) => {
      const t = station(piece.to) / length;
      const end = xy(w.start.x + (w.end.x - w.start.x) * t, w.start.y + (w.end.y - w.start.y) * t);
      const row = { ...piece, start: from, end, s0: station(from[axis]), s1: station(end[axis]) };
      from = end;
      return row;
    });
    if (Math.abs(segments.at(-1)!.s1 - length) > 0.01 || segments.some((p) => p.s1 <= p.s0)) {
      throw new Error("Invalid split extents for " + id);
    }
    const openings = ctx.model.ofKind("opening") as unknown as ApplyOpening[];
    const moves = openings.filter((o) => o.hostId === id).flatMap((o) => {
      const segment = segments.find((p) => o.offset - o.width / 2 >= p.s0 && o.offset + o.width / 2 <= p.s1);
      if (!segment) throw new Error("Split crosses " + (o.mark || o.id) + " on " + id);
      return segment.id !== id || segment.s0 !== 0 ? [{ opening: o, segment }] : [];
    });
    const mounts = (ctx.model.ofKind("part") as unknown as WallMountedPart[]).flatMap((part) => {
      const host = part.host;
      if (host?.kind !== "wall_face" || host.elementId !== id || host.stationMm === undefined) return [];
      const stationMm = host.stationMm;
      const piece = segments.find((p) => stationMm >= p.s0 && stationMm <= p.s1);
      if (!piece) throw new Error("Mounted part lies beyond original wall " + id);
      return piece.id !== id || piece.s0 !== 0
        ? [{ id: part.id, host: { ...host, elementId: piece.id, stationMm: stationMm - piece.s0 } }]
        : [];
    });
    if (moves.length) ctx.edit({ type: "delete_elements", ids: moves.map(({ opening }) => opening.id), policy: "refuse" } as never);
    // Reshaping a host propagates to mounted parts. Detach affected mounts before the edit, then
    // restore their host references with seating disabled so the authored world positions stay put.
    if (mounts.length) ctx.edit({ type: "set_part_host", ids: mounts.map((m) => m.id), host: null, seat: false } as never);
    for (const p of segments) {
      const values = { ...read(p.mark, p.ref, p.basis), "station9.wall_split_from": id };
      // The original separation readings are measured from the old start. Clip and rebase each one.
      const runs = Object.entries(w.values ?? {}).filter(([key]) => key.startsWith("station9.separation_run_mm_"));
      const localRuns = runs.flatMap(([, value]) => {
        const [a, b, reading] = JSON.parse(String(value)) as [number, number, string];
        const lo = Math.max(a, p.s0), hi = Math.min(b, p.s1);
        return hi > lo ? [[Math.round(lo - p.s0), Math.round(hi - p.s0), reading]] : [];
      });
      const runValues = Object.fromEntries(localRuns.map((row, i) => [
        "station9.separation_run_mm_" + String(i + 1).padStart(2, "0"), JSON.stringify(row),
      ]));
      if (p.id === id) {
        place(w, p.start, p.end, p.height);
        setValues(id, { ...Object.fromEntries(runs.map(([key]) => [key, null])), ...runValues, ...values, [marker]: originalSpan(w) });
      } else {
        const copied = Object.fromEntries(Object.entries(w.values ?? {}).filter(([key]) => !key.startsWith("station9.separation_run_mm_")));
        const source = String(w.values?.["station9.source"]);
        drawWall(p.id, w.placement.levelId, p.start, p.end, w.thickness, p.height ?? w.height,
          { ...copied, ...runValues, ...values, "station9.source": p.keepPlanLabel ? source : source + " split " + p.id },
          w.placement.startOffsetMm);
      }
    }
    for (const { opening: o, segment: p } of moves) {
      ctx.edit({ type: "create_hosted", kind: "opening", elementId: o.id, hostId: p.id, openingType: o.openingType,
        s: o.offset - p.s0, side: o.values?.["host.side"] === -1 ? -1 : 1, ...(o.mark ? { mark: o.mark } : {}),
        ...(o.typeId ? { typeId: o.typeId } : {}), size: { widthMm: o.width, heightMm: o.height },
        values: { ...o.values, "station9.read_ref": p.ref },
      } as never);
      rehosted.push(o.id);
    }
    for (const mount of mounts) {
      ctx.edit({ type: "set_part_host", ids: [mount.id], host: mount.host, seat: false } as never);
      mountedPartsRetained++;
    }
  };
  if (phase === "split") {
  const east = "wall-1597968468174e86-1";
  split(east, "y", [
    { id: east, to: 21015, mark: "EW1", ref: plan + "r01c05", basis: "printed EW1; inferred extent to the grid E stair south-wall junction" },
    { id: "s9wa-l1-wv011-ew1a", to: 8647, mark: "EW1A", ref: plan + "r02c05", basis: "printed EW1A; inferred extents from stair south-wall junction to WH074" },
    { id: "s9wa-l1-wv011-ew1b", to: 109, mark: "EW1B", ref: plan + "r03c05", basis: "printed EW1B; inferred break at WH074 y 8647" },
  ]);
  const wh028 = "wall-b35c2e384f098838-1";
  split(wh028, "x", [
    { id: "s9wa-l2-wh028-w1", to: 18700, mark: "W1", ref: stair + "r01c02", basis: "printed W1; extent to stair east wall WV021" },
    { id: "s9wa-l2-wh028-w6b", to: 19974, mark: "W6B", ref: a606 + "r01c03", basis: "printed W6B; extent line registered to WV015" },
    // The frozen opening-hosts check matches D216A by its plan host label and exact position.
    { id: "s9wa-l2-wh028-w4", to: 22039, mark: "W4", ref: a606 + "r01c03", basis: "printed W4; extent lines registered to WV015 and WV016", keepPlanLabel: true },
    { id: wh028, to: 34984, mark: "W5", ref: a606 + "r01c04", basis: "printed W5; west extent line registered to WV016" },
  ]);
  const wh029 = "wall-90c08459df0116b3-1";
  split(wh029, "x", [
    { id: wh029, to: 24531, mark: "W1", ref: stair + "r02c01", basis: "printed W1 at stair; inferred extent ends at first shower partition WV017" },
    { id: "s9wa-l2-wh029-w6a", to: 33688, mark: "W6A", ref: a606 + "r02c04; " + a606 + "r02c05", basis: "printed shower-face W6A; inferred start at first shower partition WV017" },
  ]);
  const bridge12 = "wall-a486ea6b322aa1bd-1";
  split(bridge12, "x", [
    { id: bridge12, to: 18700, mark: "W1", ref: stair + "r03c01; " + stair + "r03c02", basis: "printed W1; inferred break at stair east wall" },
    { id: "s9wa-l1-bridge12-w7", to: 33688, mark: "W7", ref: plan + "r01c04", basis: "printed W7; inferred break at stair east wall" },
  ]);
  const grid3L1 = "wall-012fe8e0eeb1dbef-1";
  split(grid3L1, "y", [
    { id: grid3L1, to: 10713, mark: "CW2 / GL2", ref: plan + "r02c02; " + a602 + "r02c06", basis: "printed CW2 / GL2 on enlarged elevations; inferred plan glass extent; existing glazing sills retained" },
    { id: "s9wa-l1-wv024-z2-w1", to: 4066, mark: "W1", ref: plan + "r03c02", basis: "printed W1; boundaries scaled at 0.11811 px/mm" },
    { id: "s9wa-l1-wv024-z2-glass-s", to: 2783, mark: "CW2 / GL2", ref: plan + "r03c02", basis: "inferred from continuation of the thin glass line beyond the CMU" },
  ]);
  const grid3L2 = "wall-1093016849a91ef4-1";
  split(grid3L2, "y", [
    { id: grid3L2, to: 10729, mark: "CW2 / GL2", ref: upper + "r02c02; [internal ref]#A605-r03c08", basis: "printed grid 3 CW2 / GL2; plan glass extent scaled at 0.11811 px/mm" },
    { id: "s9wa-l2-wv029-w1", to: 4083, mark: "W1", ref: upper + "r03c02", basis: "printed W1; boundaries scaled at 0.11811 px/mm" },
    { id: "s9wa-l2-wv029-glass-s", to: 2487, mark: "CW2 / GL2", ref: upper + "r03c02", basis: "inferred from continuation of the thin glass line beyond the CMU" },
  ]);
  const nw = "wall-c4906b4766e94e89-1";
  split(nw, "y", [
    { id: "s9wa-l2-wv025-ew2", to: 27660, mark: "EW2", ref: upper + "r00c01", basis: "printed leader to EW2; inferred break at end of corner callout" },
    { id: nw, to: 20976, mark: "EW3", ref: upper + "r01c01", basis: "printed EW3; inferred break at end of corner callout" },
  ]);
  const bridge30 = "wall-6e6cdb8a87e9e5ed-1";
  split(bridge30, "y", [
    { id: "s9wa-bay-sill-s", to: 11965, mark: "W1", ref: eastBay, basis: "printed mech datum 3353; lower CMU reduced to clear the upper opening", height: 3353 },
    { id: bridge30, to: 2626, mark: "W1", ref: eastBay, basis: "inferred boundary at existing L2 gap end; prior W1 retained" },
  ]);
  ctx.report("Station 9 wall splits and retained mounts", { geometry: geometryDone, rehosted, mountedPartsRetained });
  return;
  }

  const reshape = (id: string, ref: string, start: Pt, end: Pt, height?: number, extra = {}) => {
    const w = wall(id);
    if (w.values?.["station9.pre_apply_wall"]) return;
    place(w, start, end, height);
    setValues(id, { "station9.pre_apply_wall": originalSpan(w), "station9.read_ref": ref, ...extra });
  };
  // A701-R0/4 cuts the east W1A wall of Janitor 110 (L1-WV032), just east
  // of grid 4. Its top meets the underside of the Stair 1 flight at the
  // printed 2504 clear line. Use that face height for the flat wall cap.
  const janitorEast = wall("wall-bd5ebdac6d993502-1");
  const stairUndersideMm = 2504;
  if (janitorEast.height !== stairUndersideMm) {
    place(janitorEast, janitorEast.start, janitorEast.end, stairUndersideMm);
  }
  setValues(janitorEast.id, {
    "station9.height_source": "A101-R0 L1-WV032; A701-R0/1 W1A east face of Janitor 110; /4 at grid 4, 2504 CLR to the underside of the concrete flight. Flat cap uses the printed clear height.",
  });

  const ew2 = "printed EW2; 3050 mm span and approximately 740 mm thickness from plan at 0.11811 px/mm";
  // Register the deep corner assembly to the exterior face drawn on each crop.
  addWall("s9wa-l1-ew2-nw", l1, xy(0, 28667), xy(3050, 28667), 740, 3962, "EW2", "A101-R0 north-west corner", plan + "r01c01", ew2, true);
  addWall("s9wa-l1-ew2-sw", l1, xy(0, 252), xy(3050, 252), 740, 3962, "EW2", "A101-R0 south-west corner", plan + "r04c01", ew2, true);
  reshape("wall-fe9d4c936934b087-1", plan + "r04c01", xy(3050, 107), xy(11507, 107));
  const sw = "wall-3c6028e118d2205f-1";
  reshape(sw, upper + "r04c01", xy(0, 252), xy(3050, 252), undefined,
    read("EW2", upper + "r04c01", "inferred from EW2 callout enclosure; block extended to the 3050 mm corner span"));
  if (wall(sw).thickness !== 740) ctx.edit({ type: "set_element_thickness", elementIds: [sw], thicknessMm: 740 } as never);
  reshape("wall-db542f1ab81e9341-1", upper + "r04c01", xy(3050, 169), xy(3300, 169), undefined,
    read("EW1", upper + "r04c01", "printed EW1 at the adjoining return; inferred trim at end of EW2 corner run"));

  const floorWatch = plan + "r02c02; " + a602 + "r02c06";
  // The dimension witness line touches the south face at grid D + 3861 = 17140 mm.
  addWall("s9wa-l1-floor-watch-s", l1, xy(7683, 17235), xy(11183, 17235), 190, 3049,
    "W1", "A101-R0 Floor Watch 108 south wall", floorWatch, "printed keynote 8 and 3861 mm to the south face");
  hosted("s9wa-floor-watch-s-glass", "s9wa-l1-floor-watch-s", "window", 1750, 3310, 2049, 1000,
    "A602-R0 Floor Watch 108 glazing", floorWatch, { "station9.window_type": "CW2 / GL2", "station9.height_source": "printed 1000 sill and +/-2049 glazing height; width uses opening between modeled returns" });
  reshape("wall-381b3475e16d0c7f-1", floorWatch, xy(7683, 23826), xy(7683, 17235), undefined,
    read("W1", floorWatch, "printed A101 keynote 8; west return extended to the inferred wall centreline"));

  // A603 and A604 show the same lower opening in the bay/hose-wash separation.
  // Keep the 2250 mm plan gap as a host and give the void its scaled 2200 mm width.
  addWall("s9wa-bay-lower-host", l1, xy(35865, 17176), xy(35865, 14926), 196, 3353,
    "W1", "A603-R0 hose wash west wall; A604-R0 east bay wall", a603 + "r02c03; " + a604 + "r06c03",
    "printed W1 on adjacent CMU; lower opening host fills the plan gap");
  hosted("s9wa-hose-west-opening", "s9wa-bay-lower-host", "cased_opening", 1125, 2200, 2200, 0,
    "A603-R0 OPEN TO BEYOND", a603 + "r02c03; " + a603 + "r02c04; " + a604 + "r06c03",
    { "station9.height_source": "printed +/-2200 (11 CMU courses); width scaled at 4.23 mm/px" });
  addWall("s9wa-bay-sill-n", l1, xy(35865, 17176), xy(35865, 16126), 196, 609,
    "W1", "A604-R0 east bay wall north flank", eastBay, "inferred CMU flank from ground-floor wall to second-floor datum", false, 3353);
  addWall("s9wa-bay-upper-host", l2, xy(35865, 16126), xy(35865, 11965), 196, 4381,
    "W1", "A604-R0 east bay upper opening and CMU spandrel", eastBay, "printed CMU over opening; host spans existing L2 gap and starts at T/O MECH", false, -609,
    { "station9.conflict_mech_datum": "A604 T/O MECH 103353 kept; A603 r01c07 prints 103360." });
  hosted("s9wa-bay-upper-opening", "s9wa-bay-upper-host", "cased_opening", 2061.5, 4035, 2847, 0,
    "A604-R0 east bay OPEN TO BEYOND", eastBay,
    { "station9.height_source": "A604 T/O MECH 103353 to head 106200; jambs scaled at 4.233 mm/px" });

  addWall("s9wa-hose-hatch-host", l1, xy(36150, 11965), xy(37200, 11965), 189, 3048,
    "W1", "A603-R0 hose wash south wall", a603 + "r05c01; " + a603 + "r05c04", "printed W1 on adjacent CMU; host closes the drawn hatch surround");
  hosted("s9wa-hose-body-hatch", "s9wa-hose-hatch-host", "door", 525, 1000, 1000, 200,
    "A603-R0 keynote 10 BODY ENTRY HATCH", a603 + "r05c01; " + a603 + "r05c04",
    { "station9.height_source": "printed +/-200 sill and +/-1000 hatch height by CMU courses", "station9.opening_use": "body-entry hatch",
      "station9.be_hatch_size": "PRINTED 915 x 915 body-entry hatch, A101-R0/1 K29. Existing A603-R0/6 opening is about 1000 x 1000 by CMU courses; treated as rough opening (INFERRED). Verify frame and clear opening." });

  const sidelights = [
    ["DSTR1B", "wall-bb48ba776ba81649-1", 3048, stair + "r04c01", "08 06 13 type E"],
    ["DSTR1C", "wall-eb73396e5b7c662b-1", 2240, stair + "r01c01", "08 06 13 type F"],
    ["DSTR1D", "wall-6b14136253016cf6-1", 2591, stair + "r02c01", "08 06 13 type G"],
  ] as const;
  for (const [mark, id, height, ref, frame] of sidelights) {
    const w = wall(id);
    reshape(id, ref, w.start, xy(13400, w.end.y));
    const width = mark === "DSTR1B" ? 713 : 700;
    hosted("s9wa-glass-" + mark.toLowerCase(), id, "window", 12570 - w.start.x + width / 2, width, height, 0,
      "A701-R0 keynote 6 beside " + mark, ref, {
        "station9.window_type": "GL4 fire-rated sidelight", "station9.height_source": frame + " frame head; DSTR1C uses scheduled door head where the frame head is unqualified",
        "station9.opening_width_basis": mark === "DSTR1B" ? "printed +/-713 on A701" : "scaled at 4.2417 mm/px from A701 keynote 6 pane",
      });
  }
  ctx.report("Station 9 wall geometry and openings", { geometry: geometryDone, rehosted });
}

type Space = { id: string; number?: string; levelId?: string; outline?: Pt[]; bounds?: { outline?: Pt[]; boundary?: { elementId: string }[] } };
const labelOf = (w: Wall) => String(w.values?.["station9.source"] ?? w.id).split(" ").pop()!;
const inPoly = (p: Pt, poly: Pt[]) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i]!, b = poly[j]!; if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };
const segDist = (p: Pt, a: Pt, b: Pt) => { const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0; return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy); };
const polyDist = (p: Pt, poly: Pt[]) => (inPoly(p, poly) ? 0 : Math.min(...poly.map((a, i) => segDist(p, a, poly[(i + 1) % poly.length]!))));
const outlineOf = (s: Space): Pt[] | null => s.bounds?.outline ?? s.outline ?? null;
// Candidate 44 (MutinyBIM 1012e9c): the frozen first step's door probe D110-S now closes on its walls. It is room 110
// itself (JAN., behind D110; A101-R0, 1/A701): every corner lies inside 110's drawn outline. Left in, it takes 110's
// OPEN ceiling tag and the sprinkler head's room check. The step deletes it, only while it lies wholly inside 110.
const FOLD = { probe: "station9b-D110-S", room: "s9ac-space-L1-110" };

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening", "space", "ceiling", "component", "architecture.stair"] },
  parameters: {},
  run(ctx) {
    ctx.label("Station 9 stage B architecture completeness (s9ac), unchecked");
    // Fix lane (30 Nov): the engine can't rebuild the exit stairs to the sheet's flights (AC-10), so each records the
    // sheet's geometry as values. Written only where a value differs, so the step stays repeatable.
    for (const f of STAIR_FIX) {
      const st = ctx.model.find(f.id) as unknown as { values?: Record<string, unknown> } | undefined;
      if (!st) { ctx.report(`stair ${f.id} not found; correction not recorded`, {}); continue; }
      const diff = Object.fromEntries(Object.entries(f.values).filter(([k, v]) => st.values?.[k] !== v));
      if (Object.keys(diff).length > 0) ctx.edit({ type: "set_element_values", elementIds: [f.id], values: diff } as never);
    }
    ctx.report("Station 9 exit stairs: sheet geometry recorded (A701-R0, A702-R0; MUTINY-LOG.arch AC-10)", { stairs: STAIR_FIX.map((f) => f.id) });
    const levels = ctx.model.levels() as unknown as { id: string; name: string; elevationMm: number }[];
    // The kernel caps a text value at 400 characters; longer notes are cut here and kept whole in [internal ref].
    const cap = (v: string | number | boolean) => (typeof v === "string" && v.length > 400 ? v.slice(0, 397) + "..." : v);
    const tag = (sheet: string, what: string, evidence: string, extra: Record<string, string | number | boolean> = {}) => Object.fromEntries(Object.entries({ "station9.source": `${sheet} ${what}`, "station9.stage": "B", "station9.evidence": `${evidence}; building: ${BUILDING}`, "station9.lane": "arch-complete", ...extra }).map(([k, v]) => [k, cap(v)]));
    const applyElevations = () => {
      const setElevationValues = (id: string, values: Record<string, string>) => {
        const existing = ctx.model.find(id) as unknown as { values?: Record<string, unknown> } | undefined;
        if (!existing) throw new Error("A301-R1 host not found: " + id);
        const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => existing.values?.[key] !== value));
        if (Object.keys(changes).length > 0) ctx.edit({ type: "set_element_values", elementIds: [id], values: changes } as never);
      };
      for (const face of ELEVATIONS.faces) {
        const key = "station9.a301_" + face.key;
        const values: Record<string, string> = {
          [key]: face.view + " " + face.text,
          [key + "_datums_mm"]: JSON.stringify(face.datums),
        };
        if (face.extents) values[key + "_extents_mm"] = JSON.stringify({ axis: face.axis, regions: face.extents });
        for (const host of face.hosts) setElevationValues(host, values);
      }
      const sign = ELEVATIONS.sign;
      setElevationValues(sign.host, {
        "station9.a301_sign": sign.view + " " + sign.text + ". " + sign.basis,
        "station9.a301_sign_extents_mm": JSON.stringify({ axis: "y", span: sign.span, bottom: sign.bottom, top: sign.top }),
      });
      const cw = ELEVATIONS.curtain;
      for (const id of [...cw.ids, ...cw.hostIds]) setElevationValues(id, {
        "station9.a301_curtain_wall": cw.view + " " + cw.mark + ". " + cw.note,
        "station9.a301_curtain_wall_extents_mm": JSON.stringify({ axis: "y", span: cw.span, bottom: cw.bottom, top: cw.top }),
      });
      let created = 0;
      for (const louvre of ELEVATIONS.louvres) {
        const id = "s9ac-louvre-" + louvre.id;
        if (ctx.model.find(id)) continue;
        const wall = ctx.model.find(louvre.host) as unknown as Wall | undefined;
        const level = levels.find((l) => l.id === wall?.placement?.levelId);
        if (!wall || !level) throw new Error("A301-R1 louvre host or level missing: " + louvre.host);
        const axis = louvre.axis as "x" | "y";
        const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
        const along = (louvre.along - wall.start[axis]) * length / (wall.end[axis] - wall.start[axis]);
        const sill = louvre.bottom - 100000 - level.elevationMm;
        ctx.edit({ type: "create_hosted", elementId: id, kind: "opening", openingType: "louver", hostId: wall.id, s: along, side: 1,
          mark: "A301 louvre " + louvre.id, size: { widthMm: louvre.width, heightMm: louvre.top - louvre.bottom },
          values: tag("A301-R1", louvre.view + " keynote 10 mechanical louvre", "OBSERVED (drawn opening) / INFERRED (scaled bounds) | REPORTED", {
            "opening.sill_mm": sill,
            "architecture.is_external": true,
            "station9.height_source": louvre.basis,
            "station9.a301_louvre_bottom_mm": louvre.bottom,
            "station9.a301_louvre_top_mm": louvre.top,
            "station9.note": "Architectural penetration. Keynote 10 calls for coordination with mechanical and MWP seams.",
          }) } as never);
        created++;
      }
      ctx.report("Station 9 A301-R1 exterior elevations", { faces: ELEVATIONS.faces.length, louvresCreated: created });
    };
    const walls = ctx.model.ofKind("wall") as unknown as Wall[];
    const openings = ctx.model.ofKind("opening") as unknown as Opening[];
    const done = walls.filter((w) => w.id.startsWith("s9ac-")).length + openings.filter((o) => o.id.startsWith("s9ac-")).length;
    if (done > 0) {
      applyElevations();
      applyWallGeometry(ctx, "door-conflict");
      ctx.report("Station 9 architecture completeness: already built", { elements: done });
      return;
    }
    const lv = (name: string) => { const l = levels.find((x) => x.name === name); if (!l) throw new Error(`no level ${name}`); return l.id; };
    const LEVEL: Record<string, string> = { L1: lv("Main floor"), L2: lv("Second floor") };
    const roofLevel = levels.filter((l) => l.elevationMm > 7000).sort((a, b) => a.elevationMm - b.elevationMm)[0];

    // ---- 1. the three glazed doors and their hosts (A101-R0, A-GLAZ-FULL)
    const doorsMade: string[] = [];
    const hostWalls: Wall[] = [];
    for (const d of DOORS) {
      if (openings.some((o) => o.mark === d.mark)) { ctx.report(`door ${d.mark} already modelled`, {}); continue; }
      const h = d.host;
      const wid = building.wall(ctx, { id: h.id, level: LEVEL[d.level]!, from: at(h.from), to: at(h.to), thickness: units.mm(h.thicknessMm), height: units.mm(h.heightMm), label: `${d.level}-${h.id}`,
        values: tag(d.sheet, `${d.level}-${h.id} (host for ${d.mark})`, h.evidence, { "station9.kind": h.kind, "architecture.is_external": false, "station9.height_source": "U/S CEILING 103 048 (A509-R0; A201-R0 3048 AFF); L1 glazed; INFERRED", "station9.note": h.basis }) });
      const along = Math.hypot(d.centre[0]! - h.from[0]!, d.centre[1]! - h.from[1]!);
      const did = building.door(ctx, { id: `s9ac-door-${d.mark}`, wall: wid, along: units.mm(Math.round(along)), width: units.mm(d.widthMm), height: units.mm(d.heightMm), operation: d.operation as "SINGLE_SWING_LEFT", side: d.side, external: false, mark: d.mark,
        values: tag(d.sheet, `${d.mark}; ${d.rating}`, d.evidence, { "station9.tag_status": "printed, swing on A-GLAZ-FULL", "station9.fire_separation": "no separation annotated", "station9.note": d.basis }) });
      doorsMade.push(did);
      hostWalls.push({ id: wid, start: { x: h.from[0]!, y: h.from[1]! }, end: { x: h.to[0]!, y: h.to[1]! }, thickness: h.thicknessMm, height: h.heightMm, placement: { levelId: LEVEL[d.level]! }, values: { "station9.source": h.id, "station9.kind": h.kind } });
    }
    ctx.report("Station 9 glazed doors added (A101-R0)", { count: doorsMade.length, doors: doorsMade });
    // Short wall pieces the plan draws and the plan read lost (each closes a room face; MUTINY-LOG.arch AC-02).
    for (const w of EXTRA_WALLS) {
      building.wall(ctx, { id: w.id, level: LEVEL[w.level]!, from: at(w.from), to: at(w.to), thickness: units.mm(w.thicknessMm), height: units.mm(w.heightMm), label: `${w.level}-${w.id}`,
        values: tag(w.sheet, `${w.level}-${w.id}`, w.evidence, { "station9.kind": w.kind, "architecture.is_external": false, "station9.height_source": "U/S CEILING 103 048 (A509-R0; A201-R0 3048 AFF); L1 interior; INFERRED", "station9.note": w.basis }) });
    }

    // ---- 2. window openings on the walls the glazing lines lie in
    const used = new Map<string, [number, number][]>();
    for (const o of openings) { const l = used.get(o.hostId) ?? []; l.push([o.offset - o.width / 2, o.offset + o.width / 2]); used.set(o.hostId, l); }
    const made: string[] = [], skipped: [string, string][] = [];
    for (const [id, lvl, a, b, band, sheet] of GLAZING) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < MIN_WINDOW) { skipped.push([id, `${Math.round(len)} mm line: a mullion or frame end, not a window`]); continue; }
      const mid = { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 };
      let best: { w: Wall; d: number; s0: number; s1: number; L: number } | null = null;
      for (const w of walls) {
        if (w.placement?.levelId !== LEVEL[lvl]) continue;
        const dx = w.end.x - w.start.x, dy = w.end.y - w.start.y, L = Math.hypot(dx, dy);
        if (L < 1) continue;
        const ux = dx / L, uy = dy / L;
        if (Math.abs(((b[0] - a[0]) * uy - (b[1] - a[1]) * ux) / len) > 0.035) continue; // not parallel
        const d = Math.abs((mid.x - w.start.x) * uy - (mid.y - w.start.y) * ux);
        if (d > Math.max(MAX_OFFSET, w.thickness / 2 + 100)) continue;
        const sa = (a[0] - w.start.x) * ux + (a[1] - w.start.y) * uy, sb = (b[0] - w.start.x) * ux + (b[1] - w.start.y) * uy;
        const s0 = Math.max(Math.min(sa, sb), 50), s1 = Math.min(Math.max(sa, sb), L - 50);
        if (s1 - s0 < MIN_WINDOW) continue;
        if (!best || d < best.d) best = { w, d, s0, s1, L };
      }
      if (!best) { skipped.push([id, "no wall within reach on this line"]); continue; }
      const w = best.w, kind = String(w.values?.["station9.kind"] ?? ""), ext = w.values?.["architecture.is_external"] === true;
      const key = lvl === "L2" ? "L2-all" : band >= 300 ? "L1-punched" : (ext || /exterior/.test(kind)) ? "L1-storefront" : (kind === "glazed" && Math.abs(w.start.x - 11248) > 400) ? "L1-storefront" : "L1-interior";
      const dt = DATUMS[key]!;
      const ov = WINDOW_OVERRIDES[id];
      const head = ov?.headToWallTop ? w.height : Math.min(dt.headMm, w.height), sill = ov ? ov.sillMm : Math.min(dt.sillMm, head - 300);
      let s0 = best.s0, s1 = best.s1;
      for (const [o0, o1] of used.get(w.id) ?? []) { if (o1 <= s0 || o0 >= s1) continue; if (o0 - s0 >= s1 - o1) s1 = Math.min(s1, o0 - 10); else s0 = Math.max(s0, o1 + 10); }
      if (s1 - s0 < MIN_WINDOW) { skipped.push([id, `overlaps an opening in ${labelOf(w)}`]); continue; }
      const width = Math.round(s1 - s0), along = Math.round((s0 + s1) / 2);
      try {
        building.window(ctx, { id, wall: w.id, along: units.mm(along), width: units.mm(width), height: units.mm(head - sill), external: ext || kind === "glazed" && key !== "L1-interior",
          values: { "opening.sill_mm": sill, ...tag(sheet, `glazing ${id.split("-").pop()} in ${labelOf(w)}; ${WINDOW_SOURCE}`, dt.evidence, { "station9.window_type": "CW1 / GL1", "station9.window_datum": key, "station9.host_label": labelOf(w), "station9.datum_basis": ov ? ov.basis : dt.basis, ...(head < dt.headMm ? { "station9.note": `head held to the wall top ${w.height} (drawn ${dt.headMm})` } : {}) }) } });
        const l = used.get(w.id) ?? []; l.push([s0, s1]); used.set(w.id, l);
        made.push(id);
      } catch (e) { skipped.push([id, String((e as Error).message).slice(0, 160)]); }
    }
    ctx.report("Station 9 windows added (A101-R0, A102-R0, A301-R1)", { count: made.length, skipped });

    // ---- 3. held rooms: every printed room number not yet a space
    const spacesBefore = ctx.model.ofKind("space") as unknown as Space[];
    const have = new Set(spacesBefore.map((s) => `${s.levelId}|${s.number}`));
    const roomsMade: string[] = [], roomsAssumed: string[] = [], roomsRefused: [string, string][] = [];
    for (const [lvl, number, name, p, sheet] of ROOMS) {
      if (have.has(`${LEVEL[lvl]}|${number}`)) continue;
      if (SKIP[`${lvl}-${number}`]) { roomsRefused.push([`${lvl}-${number}`, `not a space: ${SKIP[`${lvl}-${number}`]}`]); continue; }
      const sid = `s9ac-space-${lvl}-${number}`;
      have.add(`${LEVEL[lvl]}|${number}`);
      try {
        building.spaceInWalls(ctx, { level: LEVEL[lvl]!, inside: at(p), number, name, id: sid });
        ctx.edit({ type: "set_element_values", elementIds: [sid], values: tag(sheet, `room ${number}`, "INFERRED | REPORTED", { "station9.outline": "traced by the kernel from the walls" }) });
        roomsMade.push(sid);
      } catch (e) {
        const o = OUTLINES[`${lvl}-${number}`];
        if (!o) { roomsRefused.push([`${lvl}-${number}`, String((e as Error).message).slice(0, 200)]); continue; }
        building.space(ctx, { level: LEVEL[lvl]!, number, name, id: sid, outline: o.outline.map((q) => at(q)) });
        ctx.edit({ type: "set_element_values", elementIds: [sid], values: tag(sheet, `room ${number}`, "UNTESTED | ASSUMED", { "station9.outline": `ASSUMED: ${o.basis}` }) });
        roomsAssumed.push(sid);
      }
    }
    ctx.report("Station 9 held rooms added", { traced: roomsMade, assumedOutline: roomsAssumed, refused: roomsRefused });

    // Fold the D110-S probe into room 110 (see FOLD). Here, because room 110 is one of the held rooms added above.
    {
      const probe = ctx.model.find(FOLD.probe) as unknown as Space | undefined;
      const room = ctx.model.find(FOLD.room) as unknown as Space | undefined;
      const po = probe ? outlineOf(probe) : null, ro = room ? outlineOf(room) : null;
      if (probe && po && ro && po.every((p) => polyDist(p, ro) === 0)) {
        ctx.edit({ type: "delete_elements", ids: [FOLD.probe], policy: "refuse" } as never);
        ctx.report("Station 9 probe room folded into its drawn room (candidate 44)", { deleted: FOLD.probe, into: FOLD.room });
      } else if (probe) ctx.report("Station 9 probe room kept: not wholly inside its drawn room", { probe: FOLD.probe, room: FOLD.room, roomFound: !!room });
    }

    // ---- 4. ceilings, one per room, from A201-R0 and A202-R0
    const spaces = (ctx.model.ofKind("space") as unknown as Space[]).filter((s) => outlineOf(s) && (s.levelId === LEVEL.L1 || s.levelId === LEVEL.L2));
    const wallH = new Map((ctx.model.ofKind("wall") as unknown as Wall[]).map((w) => [w.id, w.height]));
    const tagsOf = new Map<string, [number, number][]>();
    CEILING_TAGS.forEach(([lvl, , , , p], i) => {
      const cands = spaces.filter((s) => s.levelId === LEVEL[lvl]).map((s) => ({ s, d: polyDist({ x: p[0], y: p[1] }, outlineOf(s)!) })).filter((c) => c.d <= TAG_REACH).sort((x, y) => x.d - y.d);
      if (cands[0]) { const l = tagsOf.get(cands[0].s.id) ?? []; l.push([i, cands[0].d]); tagsOf.set(cands[0].s.id, l); }
    });
    const ceilings: string[] = [], ceilingRows: string[] = [];
    for (const s of spaces) {
      if (String(s.number ?? "").includes("-") || /^D/.test(String(s.number ?? "")) && !/^D107\.1/.test(String(s.number))) continue;
      const lvl = s.levelId === LEVEL.L1 ? "L1" : "L2";
      // Tags inside the room win; a tag outside every room (a leader tag) reaches the nearest room within TAG_REACH.
      const near = tagsOf.get(s.id) ?? [];
      const tags = (near.some(([, d]) => d === 0) ? near.filter(([, d]) => d === 0) : near).map(([i]) => CEILING_TAGS[i]!);
      const heights = tags.filter((t) => t[1] === "height" && t[2]);
      const exps = tags.filter((t) => t[1] === "exposed");
      // At least as many EXP tags as height tags (the apparatus hall): the room is open to structure.
      const hTag = exps.length >= heights.length && exps.length > 0 ? undefined : heights[0];
      const exp = exps[0];
      const open = tags.find((t) => t[1] === "open");
      if (!hTag && !exp && open) { ceilingRows.push(`${lvl} ${s.number}: no ceiling, tag OPEN (${open[5]})`); continue; }
      const outlineHere = outlineOf(s)!;
      const bound = (s.bounds?.boundary ?? []).length
        ? (s.bounds!.boundary!).map((b) => wallH.get(b.elementId) ?? 0)
        : (ctx.model.ofKind("wall") as unknown as Wall[]).filter((w) => w.placement?.levelId === s.levelId && polyDist({ x: (w.start.x + w.end.x) / 2, y: (w.start.y + w.end.y) / 2 }, outlineHere) <= 300 && outlineHere.some((a, k) => segDist({ x: (w.start.x + w.end.x) / 2, y: (w.start.y + w.end.y) / 2 }, a, outlineHere[(k + 1) % outlineHere.length]!) <= 300)).map((w) => w.height);
      let height: number, finish: string, form: "flat" | "open_to_structure", evidence: string, basis: string, sheet: string;
      if (hTag) { height = hTag[2]!; finish = hTag[3] ?? (hTag[6].includes("ACT") ? "ACT" : CEILING_DEFAULTS[lvl]!.finish); form = "flat"; evidence = "OBSERVED | REPORTED"; basis = `tag '${hTag[6]}'`; sheet = hTag[5]; }
      else if (exp) { const t = exp; const xo = EXPOSED[`${lvl}-${s.number}`]; height = xo ? xo.heightMm : Math.max(CEILING_DEFAULTS[lvl]!.heightMm, ...bound); finish = t[6] === "EXP" ? "exposed structure" : "open"; form = "open_to_structure"; evidence = "OBSERVED | REPORTED"; basis = xo ? `tag '${t[6]}'; ${xo.basis}` : `tag '${t[6]}'; height = tallest bounding wall (to structure), INFERRED`; sheet = t[5]; }
      else { const d = CEILING_DEFAULTS[lvl]!; height = d.heightMm; finish = d.finish; form = "flat"; evidence = d.evidence; basis = d.basis; sheet = lvl === "L1" ? "A201-R0" : "A202-R0"; }
      const outline = outlineOf(s)!;
      const cid = `s9ac-ceiling-${lvl}-${String(s.number).replace(/[^A-Za-z0-9.]/g, "")}`;
      try {
        building.ceiling(ctx, { id: cid, level: LEVEL[lvl]!, outline: outline.map((q) => ({ x: units.mm(q.x), y: units.mm(q.y) })), height: units.mm(height), space: s.id, form });
        ctx.edit({ type: "set_element_values", elementIds: [cid], values: tag(sheet, `ceiling room ${s.number}; M4.1-R0 / M4.2-R0 RCP coordination agree on extents`, evidence, { "station9.ceiling_finish": finish, "station9.ceiling_basis": basis, "station9.room": String(s.number) }) });
        ceilings.push(cid); ceilingRows.push(`${lvl} ${s.number} ${height} ${finish}`);
      } catch (e) { ceilingRows.push(`${lvl} ${s.number} refused: ${String((e as Error).message).slice(0, 120)}`); }
    }
    ctx.report("Station 9 ceilings added (A201-R0, A202-R0)", { count: ceilings.length, rows: ceilingRows });

    // ---- 5. casework outside the kitchen (A101-R0, A102-R0 A-FLOR-CASE; heights A900-A901)
    const allSpaces = ctx.model.ofKind("space") as unknown as Space[];
    const roomAt = (lvl: string, p: P) => allSpaces.find((s) => s.levelId === LEVEL[lvl] && outlineOf(s) && inPoly({ x: p[0], y: p[1] }, outlineOf(s)!) && !String(s.number).includes("-"));
    const caseMade: string[] = [];
    for (const [id, lvl, c, w, d, type, h, layer, sheet] of CASE) {
      const room = roomAt(lvl, c);
      ctx.edit({ type: "create_element", elementId: id, levelId: LEVEL[lvl]!, kind: "component", category: "casework", placement: { kind: "point", position: { x: c[0], y: c[1] }, rotationDeg: 0 }, size: { widthMm: w, depthMm: d, heightMm: h }, label: `${type} ${room ? room.number : ""}`.trim(),
        values: tag(sheet, `${layer} piece at ${c[0]}, ${c[1]}`, `OBSERVED (footprint) / ${CASE_HEIGHTS[type]!.evidence.split(" | ")[0]} (height) | ${CASE_HEIGHTS[type]!.evidence.split(" | ")[1]}`, { "station9.casework_type": type, "station9.height_mm": h, "station9.height_rule": CASE_HEIGHTS[type]!.rule, "station9.room": room ? String(room.number) : "none found", "station9.detail_sheets": "A900-R0, A901-R0", "station9.height_source": String((CASE_HEIGHTS[type] as unknown as { source?: string }).source ?? "") }) } as never);
      caseMade.push(id);
    }
    ctx.report("Station 9 casework added", { count: caseMade.length });
    const fixMade: string[] = [];
    for (const [id, lvl, c, w, d, type, category, h, src, ev, layer, sheet] of FIX) {
      const room = roomAt(lvl, c);
      ctx.edit({ type: "create_element", elementId: id, levelId: LEVEL[lvl]!, kind: "component", category, placement: { kind: "point", position: { x: c[0], y: c[1] }, rotationDeg: 0 }, size: { widthMm: w, depthMm: d, heightMm: h }, label: `${type} ${room ? room.number : ""}`.trim(),
        values: tag(sheet, `${layer} piece at ${c[0]}, ${c[1]}; ${src}`, ev, { "station9.fixture_type": type, "station9.height_mm": h, "station9.room": room ? String(room.number) : "none found" }) } as never);
      fixMade.push(id);
    }
    ctx.report("Station 9 plan fixtures added (lockers, Murphy beds, shelving)", { count: fixMade.length });

    // ---- 6. roof slopes and roof plan items (A103-R0) on the roof level
    const roofMade: string[] = [];
    const slopeMade: string[] = [];
    if (roofLevel) {
      // Sloped insulation: one shed architecture.roof per facet. The engine's roof plane passes through the lowest
      // vertex of the outline at the base offset, so each facet's base offset is the level of that vertex.
      for (const f of ROOF_SLOPES) {
        ctx.edit({ type: "create_element", elementId: f.id, levelId: roofLevel.id, kind: "architecture.roof", placement: { kind: "area", outline: f.outline.map((p) => ({ x: p[0]!, y: p[1]! })) }, size: { thicknessMm: f.thicknessMm }, label: `Roof slope ${f.id.replace("s9ac-roof-slope-", "")} to RD ${f.drain}`,
          values: tag("A103-R0", `${f.id.replace("s9ac-roof-slope-", "")}: SLOPE 2% MIN. toward drain ${f.drain}`, "OBSERVED (valleys, falls and drain positions, on overlay) / ASSUMED (facet planes: the drawn arrows give directions, the plane through the drain is mine) | REPORTED", {
            "architecture.roof_form": "shed", "architecture.slope_rise": ROOF_RISE, "architecture.slope_direction_deg": f.directionDeg, "architecture.base_offset_mm": Math.round((f.baseAbsMm - roofLevel.elevationMm) * 10) / 10,
            "station9.roof_slope_group": f.group, "station9.roof_slope_drain": f.drain, "station9.height_source": cap(ROOF_SLOPE_SOURCE[f.group as "main" | "high"]), "station9.note": f.note || "Sloped insulation layer above the structural deck; the deck itself is the structure step's flat roof slab." }) } as never);
        slopeMade.push(f.id);
      }
      for (const [id, kind, c, w, d, src, baseAbs, h, hbasis] of ROOF) {
        ctx.edit({ type: "create_element", elementId: id, levelId: roofLevel.id, kind: "component", category: kind === "skylight" ? "skylight" : "roof_access", placement: { kind: "point", position: { x: c[0], y: c[1] }, rotationDeg: 0 }, size: { widthMm: w, depthMm: d, heightMm: h }, baseOffsetMm: baseAbs - roofLevel.elevationMm, label: kind,
          values: tag("A103-R0", `${src} at ${c[0]}, ${c[1]}`, "OBSERVED (footprint) | REPORTED", { "station9.roof_item": kind, "station9.height_mm": h, "station9.base_abs_mm": baseAbs, "station9.height_source": cap(hbasis) }) } as never);
        roofMade.push(id);
      }
    }
    ctx.report("Station 9 roof slopes added (A103-R0)", { count: slopeMade.length, level: roofLevel?.name ?? "none" });
    ctx.report("Station 9 roof items added (A103-R0)", { count: roofMade.length, level: roofLevel?.name ?? "none" });

    // ---- 7. apparatus bay bollards inside the bays (A101-R0 keynote 12; S003-R1/E), fix lane 30 Nov
    const bayMade: string[] = [];
    if (BAY_IN) {
      const B = BAY_IN, ftTop = -(B.slabThicknessMm + B.gapMm), ftH = B.embedMm + B.belowPipeMm;
      const top = 1050; // 1.1/A803-R0 cap datum 101050 above main floor 100000.
      for (const b of B.bollards) {
        ctx.edit({ type: "create_element", elementId: b.id, levelId: LEVEL.L1!, kind: "component", category: "bollard", placement: { kind: "point", position: { x: b.at[0]!, y: b.at[1]! }, rotationDeg: 0 }, size: { widthMm: B.pipeDiaMm, depthMm: B.pipeDiaMm, heightMm: top }, label: `Apparatus bay steel bollard, inside, ${b.pier}`,
          values: tag("A101-R0", `keynote 12 BOLLARD - TYP., inside pair at ${b.pier}, west bollard at ${b.at[0]}, ${b.at[1]}; S003-R1/E typical bollard detail at apparatus bay`, "OBSERVED (A101-R0 symbol; S003-R1/E render) / INFERRED (y scaled +-20) | REPORTED", { "station9.detail": "S003-R1/E", "station9.apparatus_bay": true, "station9.height_mm": top, "station9.paired_with": b.pairedWith, "station9.size_basis": `203 dia. sch. 80 galv. pipe filled with concrete; top ${B.topAboveFootingMm} above the footing top, which is ${B.gapMm} below the ${B.slabThicknessMm} S3 slab (S102-R1)`, "station9.note": B.note }) } as never);
        const fid = b.id.replace("bollard-", "footing-bollard-");
        ctx.edit({ type: "create_element", elementId: fid, levelId: LEVEL.L1!, kind: "component", category: "footing", placement: { kind: "point", position: { x: b.at[0]!, y: b.at[1]! }, rotationDeg: 0 }, size: { widthMm: B.footingWideMm, depthMm: B.footingWideMm, heightMm: ftH }, baseOffsetMm: ftTop - ftH, label: "Apparatus bay bollard footing 500 wide x 1675 (S003-R1/E)",
          values: tag("S003-R1/E", `typical bollard detail at apparatus bay (Addendum 3 cloud 250 + 250) under ${b.id}`, "OBSERVED (S003-R1/E render) | REPORTED", { "station9.supports": b.id, "station9.size_basis": `500 wide, ${B.embedMm} + ${B.belowPipeMm} deep, top ${-ftTop} below the floor; square stand-in` }) } as never);
        bayMade.push(b.id, fid);
      }
    }
    ctx.report("Station 9 apparatus bay inside bollards added (A101-R0 keynote 12, S003-R1/E)", { count: bayMade.length, ids: bayMade });

    // ---- 8. A100-R1 plan geometry and constraints. These plan records carry no invented slab grade or depth.
    const slabEvidence = "OBSERVED (A100-R1 plan and printed notes) / INFERRED (scaled footprint) | REPORTED";
    ctx.edit({ type: "create_element", elementId: SLAB_SUMP.id, levelId: LEVEL.L1!, kind: "component", category: "sump_pit", label: "Weeping tile sump pit (duplex P-3A/B)",
      placement: { kind: "point", position: { x: SLAB_SUMP.at[0], y: SLAB_SUMP.at[1] }, rotationDeg: 0 }, size: { widthMm: SLAB_SUMP.diameter, depthMm: SLAB_SUMP.diameter },
      values: tag("A100-R1", "keynote 3; A101-R0 sump symbol; MP4.1-R0 duplex sump detail", slabEvidence, { "station9.note": SLAB_SUMP.note, "station9.diameter_mm": SLAB_SUMP.diameter, "station9.height_source": "Below main floor per keynote 3 and MP4.1-R0. Opening located at main floor datum; pit depth unreported." }) } as never);
    for (const feature of SLAB_FEATURES) {
      const [a, b] = feature.footprint;
      const w = Math.abs(b![0]! - a![0]!);
      const d = Math.abs(b![1]! - a![1]!);
      const position = { x: Math.round((a![0]! + b![0]!) / 2), y: Math.round((a![1]! + b![1]!) / 2) };
      const physicalExtent = feature.id.startsWith("trench-") || feature.id.startsWith("pole-") || feature.id === "washrooms";
      ctx.edit({ type: "create_element", elementId: "s9ac-slab-" + feature.id, levelId: LEVEL.L1!, kind: "component", category: physicalExtent ? "slab_plan_footprint" : "slab_plan_note", label: feature.label,
        placement: { kind: "point", position, rotationDeg: 0 }, size: { widthMm: physicalExtent ? (feature.width ?? w) : 100, depthMm: physicalExtent ? (feature.length ?? d) : 100 },
        values: tag("A100-R1", feature.label, slabEvidence, {
          "station9.note": feature.note,
          "station9.a100_bounds_mm": JSON.stringify(feature.footprint),
          "station9.height_source": feature.heightBasis ?? "Main floor datum 100000 used to place the plan record; feature depth/elevation not established.",
          ...(feature.fall ? { "station9.a100_fall_arrows_mm": JSON.stringify(feature.fall) } : {}),
          ...(feature.grade ? { "station9.a100_fall_pct": feature.grade } : {}),
          ...(feature.length ? { "station9.a100_drawn_length_mm": feature.length } : {}),
          ...(feature.width ? { "station9.a100_drawn_width_mm": feature.width } : {}),
          ...(feature.diameter ? { "station9.a100_drawn_diameter_mm": feature.diameter } : {}),
          ...(feature.offsets ? { "station9.a100_grade_beam_dimensions": feature.offsets } : {}),
          ...(feature.related ? { "station9.a100_related_element": feature.related } : {}),
        }) } as never);
    }
    ctx.report("Station 9 A100-R1 slab plan records", { features: SLAB_FEATURES.length, sump: SLAB_SUMP.id });
    applyElevations();
    applyWallGeometry(ctx, "door-conflict");
  },
});
