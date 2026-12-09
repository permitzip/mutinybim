// Generated from the Station 9 tender reads; the generator is not part of this folder. Do not edit by hand.
// Station 9 candidate 43: S001-R1 design criteria and pile resistances, and A000's code analysis, as values (values only).
// Repeatable: on its own output the step changes nothing.
import { defineScript } from "@permitzip/bim-script";

const DATA = {"CRITERIA":{"station9.design_code":"Manitoba Building Code 2011 edition: S001-R1 general note 1, column 1, top (printed)","station9.design_importance":"post disaster: S001-R1 general note 1A, column 1, top (printed)","station9.design_wind_q50_kpa":0.45,"station9.design_snow_ss_kpa":1.9,"station9.design_rain_sr_kpa":0.2,"station9.design_seismic_site_class":"not applicable: S001-R1 general note 2, column 1, top (printed)","station9.design_climate_source":"q50 0.45, Ss 1.9 and Sr 0.2 kPa are S001-R1 general notes 1B to 1D, column 1 top (printed; read from a render, the notes have no text layer). Read: [internal ref]"},"ROOF":{"station9.design_joist_ll_deflection":"L/360 unless otherwise noted: S001-R1 steel joists note 11, column 3, top (printed)","station9.design_snow_note":"S001-R1 steel joists note 1 (printed): the joist fabricator consults the NBC supplements on non-uniform snow loads. No roof snow load, Is or Cb is printed on S001-R1"},"FLOOR":{"station9.design_live_load":"not printed on S001-R1: general notes, foundations, joist, deck, hollowcore, overlay, stair and steel notes read (1 Dec, render). Not carried here"},"HOLLOWCORE":{"station9.design_hollowcore_basis":"design loads and overlay thickness based on a maximum hollowcore camber of 20 mm: S001-R1 hollowcore note 9, column 4 (printed); topping at most 76 mm at supports: bonded overlay note 4 (printed)"},"MECH":{"station9.design_live_load_check":"this slab's own source says 7.6 kPa with 'storage 125 psf stands in'; 125 psf is 5.99 kPa (derived), not 7.6. S001-R1 prints no floor live load, so 7.6 kPa is S103-R1's (not re-read here). Not changed"},"PILE_COMMON":{"station9.design_pile_type":"precast concrete, driven to refusal; ULS already multiplied by phi 0.40: S001-R1 foundations note 3, column 1 (printed)","station9.design_pile_phi":0.4,"station9.design_pile_uplift":"9 kPa factored ULS uplift design value; upper 1.5 m of pile neglected in axial uplift resistance; ULS skin friction x 0.3: S001-R1 foundations note 3E, column 1 (printed)","station9.design_pile_length":"not printed on S001-R1 (driven to refusal, foundations note 3); the model's 1500 stub stays ASSUMED","station9.design_geotech":"Trek Geotechnical, 2022/11/24: S001-R1 foundations note 1, column 1, under the general notes (printed)","station9.design_source":"S001-R1 (Addendum 3) general notes 1, 2 and foundations notes 1, 3; read from a render, 1 Dec. Read: [internal ref]"},"PILE_SIZE":{"300":{"station9.design_pile_uls_kn":550,"station9.design_pile_sls_kn":445,"station9.design_pile_resistance_basis":"300 mm hex: ULS 550 kN, SLS 445 kN, S001-R1 foundations note 3A, column 1 (printed)"},"350":{"station9.design_pile_uls_kn":770,"station9.design_pile_sls_kn":625,"station9.design_pile_resistance_basis":"350 mm hex: ULS 770 kN, SLS 625 kN, S001-R1 foundations note 3B, column 1 (printed)"},"400":{"station9.design_pile_uls_kn":990,"station9.design_pile_sls_kn":800,"station9.design_pile_resistance_basis":"400 mm hex: ULS 990 kN, SLS 800 kN, S001-R1 foundations note 3C, column 1 (printed)"}},"PILE_UPLIFT_NOTE":"this pile's own source (S101-R1 label, an earlier pinned read) prints 'uplift, 10 m min', while station9.length says 1500 stub ASSUMED. S001-R1 prints no length, so the stub is not changed here; asked as S-07","BUILDING":{"station9.code_building":"A000 code analysis, column 1 (printed): post disaster; Group C governs the whole building ('3.2.26'); A2 is under 10 % and not a major occupancy (3.2.2.8); 3.2.2.53 sprinklered, 2 storeys, 1,072 of 2,700 m2; occupant load 59 in all (3.1.17)","station9.code_source":"A000-R0 BUILDING CODE ANALYSIS (text layer and render, 1 Dec). Read: [internal ref]"},"STAFF_ROOMS":["108","111","114","114A","111A","117","202","203","201","215","205","206","207","208","209","210","211","212","213","214"],"staffNote":"on-duty firefighter and EMS staff room: 14 staff in all across 108, 111, 114, 114A, 111A, 117, 202, 203, 201, 215 and 205-214; A000 prints no per-room figure (3.1.17 A, column 1, printed)","SPACES":{"101":{"station9.code_occupancy":"A2 assembly with 102: A000 Table 3.7.2.2.A, column 3 (printed); A2 is not a major occupancy, 3.2.2.8 (printed)","station9.code_occupant_load":10,"station9.code_occupant_load_basis":"18.58 m2 at 1.85 m2 per person = 10: A000 3.1.17 D, column 1 (printed)","station9.code_area_printed_m2":18.58},"102":{"station9.code_occupancy":"A2 assembly with 101: A000 Table 3.7.2.2.A, column 3 (printed); A2 is not a major occupancy, 3.2.2.8 (printed)","station9.code_occupant_load":28,"station9.code_occupant_load_basis":"28, by posted sign: A000 3.1.17 F, column 1 (printed: '=28 * POSTED SIGN')"},"110":{"station9.code_separation":"janitor's room: a zero-rated fire separation, the building being sprinklered: A000 3.3.1.21 (3), column 2 (printed)"},"111":{"station9.code_occupant_load":2,"station9.code_occupant_load_basis":"2 per office, included in the staff count of 14: A000 3.1.17 B, column 1 (printed)"},"114":{"station9.code_occupant_load":2,"station9.code_occupant_load_basis":"2 per office, included in the staff count of 14: A000 3.1.17 C, column 1 (printed)"},"116":{"station9.conflict_code_bay_number":"A000 3.3.1.5, 3.3.1.5.2 and 3.3.1.11 say 'apparatus bay 116'; this space is a vestibule, and 3.1.17 A names the bay 117. Read as the bay, 117 (reading); carried, not resolved"},"117":{"station9.code_egress":"two egress doors required, at least 12 163 mm apart (3.3.1.5, 3.3.1.5.2); occupant load under 60, so doors into exits need not swing in the exit direction (3.3.1.11): A000 column 2 (printed, each naming 'apparatus bay(s) 116')","station9.conflict_code_bay_number":"A000 3.1.17 A names 117 APPARATUS BAYS; 3.3.1.5, 3.3.1.5.2 and 3.3.1.11 say apparatus bay(s) 116, which on A101 and here is a vestibule. Read as 117 (reading); carried, not resolved"},"119":{"station9.code_separation":"janitor's room: a zero-rated fire separation, the building being sprinklered: A000 3.3.1.21 (3), column 2 (printed)"},"123":{"station9.code_service_space":"service space for occasional use (3.3.1.14, column 2); its stair need not meet the tread (280) and riser (125 to 180) rules (3.4.6.8.1, 3.4.6.8.2, column 3): A000 (printed). No guard or handrail exemption is printed"},"200":{"station9.code_occupant_load":7,"station9.code_occupant_load_basis":"68.6 m2 at 9.3 m2 per person = 7: A000 3.1.17 E, column 1 (printed)","station9.code_area_printed_m2":68.6},"205":{"station9.code_room_listing":"A000 3.1.17 A lists 205-214 as sleeping quarters (printed); this space is named SUPPORT SERVICES from another sheet, a room-name conflict already carried here","station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"},"206":{"station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"},"207":{"station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"},"208":{"station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"},"209":{"station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"},"210":{"station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"},"211":{"station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"},"212":{"station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"},"213":{"station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"},"214":{"station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"},"220":{"station9.code_service_space":"service space for occasional use (3.3.1.14, column 2); the hose wash 220 area is an interconnected floor space that need not comply with 3.2.8.3 to 3.2.8.9 (3.2.8, column 2): A000 (printed)"},"221":{"station9.code_area_printed_m2":58.5,"station9.code_egress":"means of egress not applicable, MECH/ELEC 221 is 58.5 m2: A000 3.3.1.3 (7), column 2 (printed)","station9.code_separation":"mech / elec room separated from the building by a 2 h fire separation: A000 3.6.2.1 (6), column 3 (printed)"},"216A":{"station9.code_separation":"janitor's room: a zero-rated fire separation, the building being sprinklered: A000 3.3.1.21 (3), column 2 (printed)"},"111A":{"station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"},"114A":{"station9.code_doors":"20-minute doors are allowed on sleeping quarters doors to corridors: A000 3.1.8.10, column 1 (printed)"}},"STAIR_DOORS":["DSTR1A","DSTR1B","DSTR1C","DSTR1D","DSTR2A","DSTR2B","DSTR2C","DSTR2D"],"EXIT_SEP":"exits require a 45 min fire separation: A000 3.4.4.1, column 2 (printed)","EXIT_PAIR":{"a":"DSTR1C","b":"DSTR2C","minMm":24230},"EXIT_DOOR":{"station9.code_alternative_solution":"exits at least half the diagonal apart, 24.23 m: A000 3.4.2.3, column 2 (printed). An alternative solution reduces the distance between the Stair-1 and Stair 2 exits at the second floor (printed). Its conditions are not printed on A000","station9.conflict_code_half_diagonal":"A000 3.4.2.3 prints 1/2 DIAGONAL = 24.23; both exit schematics print 24.25 (printed). Carried, not resolved","station9.code_door_rating_note":"this door's label is 20 min (08 06 10 UL RATING 20) on a 45 min exit separation (3.4.4.1); A000 allows 20 min doors only on sleeping quarters doors to corridors (3.1.8.10). Printed both; not resolved"},"GLASS":{"station9.code_alternative_solution":"sprinklered glass to achieve a 2 h fire separation: A000 3.1.7.1, column 1 (printed). Printed condition: sprinklered; no other. Tied to this wall as a glazed wall on a 2 h line (reading)","station9.code_separation_required":"2 h between Group C and F2, and between A-2 and F2: A000 3.1.3.1, column 1 (printed)"},"GLASS_IDS":["wall-012fe8e0eeb1dbef-1","wall-390cf4028e768857-1","wall-1093016849a91ef4-1","s9wa-l2-wv029-glass-s","s9wa-l1-wv024-z2-glass-s"],"RAIL":{"guardMin":1070,"handrailLo":865,"handrailHi":965,"guardSrc":"A000 3.4.6.6, column 3 (printed: GUARDS ARE A MIN. OF 1070MM HIGH)","handrailSrc":"A000 3.4.6.5.4, column 3 (printed: HANDRAILS ARE BETWEEN 865 - 965 MM HIGH)","hoseWash":"A000 exempts the hose wash 123 stair from the tread and riser rules only (3.4.6.8.1, 3.4.6.8.2); it prints no guard exemption","pole":"A000 3.3.1.14 names the firepole landing a service space for occasional use (printed); it prints no guard exemption"},"STAIRS":{"exit":{"station9.code_exit_stair":"A000 (printed): 900 clear between handrails (3.4.3.2); headroom 2050 (3.4.3.4); treads at least 280 (3.4.6.8.1); risers 125 to 180 (3.4.6.8.2); a landing where floor to floor > 3.7 m (3.4.6.3.1); handrails both sides, continuous (3.4.6.5.8); 45 min exit separation (3.4.4.1)"},"hoseWash":{"station9.code_service_space":"the hose wash 123 stair qualifies as a service space and need not meet the tread (280) and riser (125 to 180) rules: A000 3.4.6.8.1 and 3.4.6.8.2, column 3 (printed); service space for occasional use, 3.3.1.14"},"riserLo":125,"riserHi":180}};

type Values = Record<string, string | number | boolean | null>;
type Pt = { x: number; y: number };
type El = { id: string; kind: string; values?: Record<string, unknown>; typeName?: string; number?: string; name?: string; levelId?: string;
  bounds?: { outline?: Pt[] }; mark?: string; hostId?: string; offset?: number; width?: number; heightMm?: number;
  start?: Pt; end?: Pt; placement?: { start?: Pt; end?: Pt } };

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["slab", "component", "space", "opening", "wall", "architecture.railing", "architecture.stair"] },
  parameters: {},
  run(ctx) {
    ctx.label("Station 9 candidate 43: S001-R1 and A000 as values (s9cc), unchecked");
    const missing: string[] = [];
    const counts = { slabs: 0, piles: 0, spaces: 0, doors: 0, walls: 0, railings: 0, stairs: 0 };
    const setValues = (id: string, want: Values): number => {
      const el = ctx.model.find(id) as unknown as El | undefined;
      if (!el) { missing.push(id); return 0; }
      const diff = Object.fromEntries(Object.entries(want).filter(([k, v]) => (el.values?.[k] ?? null) !== v));
      if (Object.keys(diff).length === 0) return 0;
      ctx.edit({ type: "set_element_values", elementIds: [id], values: diff } as never);
      return 1;
    };
    const mm = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

    // 1. S001-R1 on the structural slabs and the piles.
    for (const sl of ctx.model.ofKind("slab") as unknown as El[]) {
      const roof = sl.id.startsWith("s9s-R-"), floor = sl.id.startsWith("s9s-L1-") || sl.id.startsWith("s9s-L2-");
      if (!roof && !floor) continue;
      const src = String(sl.values?.["station9.source"] ?? "");
      const want: Values = { ...DATA.CRITERIA, ...(roof ? DATA.ROOF : DATA.FLOOR), ...(/hollowcore/i.test(src) ? DATA.HOLLOWCORE : {}), ...(sl.id === "s9s-L2-mech" ? DATA.MECH : {}) };
      counts.slabs += setValues(sl.id, want);
    }
    for (const p of ctx.model.ofKind("component") as unknown as El[]) {
      if (!p.id.startsWith("s9s-P-")) continue;
      const size = /(300|350|400)\s*$/.exec(String(p.typeName ?? ""))?.[1];
      if (!size) { missing.push(p.id + " (pile size)"); continue; }
      const uplift = /uplift/i.test(String(p.values?.["station9.source"] ?? ""));
      const want: Values = { "station9.design_code": DATA.CRITERIA["station9.design_code"], "station9.design_importance": DATA.CRITERIA["station9.design_importance"],
        ...DATA.PILE_COMMON, ...(DATA.PILE_SIZE as Record<string, Values>)[size], ...(uplift ? { "station9.design_pile_uplift_note": DATA.PILE_UPLIFT_NOTE } : {}) };
      counts.piles += setValues(p.id, want);
    }

    // 2. A000 on the spaces.
    const area = (o: Pt[]) => Math.abs(o.reduce((a, p, i) => { const q = o[(i + o.length - 1) % o.length]!; return a + (q.x * p.y - p.x * q.y); }, 0)) / 2e6;
    const spaces = ctx.model.ofKind("space") as unknown as El[];
    for (const sp of spaces) {
      const n = String(sp.number ?? "");
      const want: Values = { ...DATA.BUILDING };
      if ((DATA.STAFF_ROOMS as string[]).includes(n)) want["station9.code_occupancy_staff"] = DATA.staffNote;
      Object.assign(want, (DATA.SPACES as Record<string, Values>)[n] ?? {});
      const printed = want["station9.code_area_printed_m2"];
      if (typeof printed === "number" && sp.bounds?.outline?.length) {
        const a = Math.round(area(sp.bounds.outline) * 100) / 100;
        want["station9.code_area_model_m2"] = a;
        want["station9.code_area_check"] = `the modelled space is ${a} m2 against A000's ${printed} m2 (derived from the space outline)`;
      }
      counts.spaces += setValues(sp.id, want);
    }

    // 3. Stair doors and the exit-spacing alternative solution.
    const openings = ctx.model.ofKind("opening") as unknown as El[];
    const byMark = new Map(openings.filter((o) => o.mark).map((o) => [o.mark!, o]));
    const centre = (o: El): Pt | undefined => {
      const w = ctx.model.find(o.hostId ?? "") as unknown as El | undefined;
      const a = w?.start ?? w?.placement?.start, b = w?.end ?? w?.placement?.end;
      if (!a || !b || o.offset === undefined || o.width === undefined) return undefined;
      const len = Math.hypot(b.x - a.x, b.y - a.y), t = (o.offset + o.width / 2) / len;
      return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
    };
    const pa = byMark.get(DATA.EXIT_PAIR.a), pb = byMark.get(DATA.EXIT_PAIR.b);
    const ca = pa && centre(pa), cb = pb && centre(pb);
    const exitMm = ca && cb ? Math.round(Math.hypot(ca.x - cb.x, ca.y - cb.y)) : undefined;
    for (const mark of DATA.STAIR_DOORS as string[]) {
      const o = byMark.get(mark);
      if (!o) { missing.push(mark); continue; }
      const want: Values = { "station9.code_exit_separation": DATA.EXIT_SEP, "station9.code_source": DATA.BUILDING["station9.code_source"] };
      if (mark === DATA.EXIT_PAIR.a || mark === DATA.EXIT_PAIR.b) {
        Object.assign(want, DATA.EXIT_DOOR);
        if (exitMm !== undefined) {
          want["station9.code_exit_spacing_model_mm"] = exitMm;
          want["station9.code_exit_spacing_check"] = `${DATA.EXIT_PAIR.a} to ${DATA.EXIT_PAIR.b}, door centre to centre in the model: ${mm(exitMm)} mm against 24 230, ${mm(DATA.EXIT_PAIR.minMm - exitMm)} mm short (derived). The alternative solution covers this; its distance is not printed`;
        } else missing.push("exit pair centres");
      }
      counts.doors += setValues(o.id, want);
    }

    // 4. The grid-3 glazed walls on the 2 h line.
    for (const id of DATA.GLASS_IDS as string[]) counts.walls += setValues(id, { ...DATA.GLASS, "station9.code_source": DATA.BUILDING["station9.code_source"] });

    // 5. Railings: the code value beside the modelled height. No height changes.
    const R = DATA.RAIL;
    for (const r of ctx.model.ofKind("architecture.railing") as unknown as El[]) {
      if (r.id.startsWith("s9sl-fence")) continue;
      const h = Number(r.heightMm ?? r.values?.["architecture.railing_height_mm"]);
      const want: Values = { "station9.code_source": DATA.BUILDING["station9.code_source"] };
      if (r.id.endsWith("-wall")) {
        want["station9.code_handrail_range_mm"] = `${R.handrailLo} to ${R.handrailHi}`;
        want["station9.code_handrail_check"] = `modelled ${mm(h)}: ${h >= R.handrailLo && h <= R.handrailHi ? "inside" : "outside"} ${R.handrailLo} to ${R.handrailHi}, ${R.handrailSrc}`;
      } else {
        want["station9.code_guard_min_mm"] = R.guardMin;
        want["station9.code_guard_check"] = h >= R.guardMin ? `modelled ${mm(h)}: meets the ${mm(R.guardMin)} minimum, ${R.guardSrc}` : `modelled ${mm(h)}: ${mm(R.guardMin - h)} below the ${mm(R.guardMin)} minimum, ${R.guardSrc}. Height not changed`;
        if (r.values?.["architecture.rail_handrail"] === true) want["station9.code_handrail_range_mm"] = `${R.handrailLo} to ${R.handrailHi} (${R.handrailSrc}); this guard's handrail has no modelled height`;
        if (r.id.startsWith("s9sg-guard-hw-")) want["station9.code_service_space_note"] = R.hoseWash;
        if (r.id.startsWith("s9sg-guard-pole")) want["station9.code_service_space_note"] = R.pole;
      }
      counts.railings += setValues(r.id, want);
    }

    // 6. Stairs: the exit-stair rules, the hose wash exemption, and each stair's riser against 125 to 180 (derived).
    const levels = ctx.model.levels() as unknown as { id: string; elevationMm: number }[];
    const elev = (id: unknown) => levels.find((l) => l.id === id)?.elevationMm;
    for (const st of ctx.model.ofKind("architecture.stair") as unknown as El[]) {
      const hw = st.id.includes("hose-wash");
      const want: Values = { ...(hw ? DATA.STAIRS.hoseWash : DATA.STAIRS.exit), "station9.code_source": DATA.BUILDING["station9.code_source"] };
      const lo = elev(st.levelId), hi = elev(st.values?.["architecture.top_level"]), n = Number(st.values?.["architecture.risers"]);
      if (lo !== undefined && hi !== undefined && n > 0) {
        const r = Math.round(((hi - lo) / n) * 10) / 10;
        const inside = r >= DATA.STAIRS.riserLo && r <= DATA.STAIRS.riserHi;
        want["station9.code_riser_check"] = `${mm(hi - lo)} over ${n} risers = ${r} mm (derived, the model's levels): ${inside ? "inside" : "outside"} A000's 125 to 180${hw && !inside ? ", which the service-space exemption waives" : ""}`;
      } else missing.push(st.id + " (rise)");
      counts.stairs += setValues(st.id, want);
    }

    ctx.report("Station 9 candidate 43: S001-R1 and A000 as values (s9cc)", { ...counts, exitSpacingMm: exitMm ?? null, missing });
  },
});
