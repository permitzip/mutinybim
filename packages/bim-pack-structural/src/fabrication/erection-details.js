// SPDX-License-Identifier: Apache-2.0
/**
 * What an erection drawing says beside its lines: which end of a beam is which, where a beam's top is, which way is north,
 * how a joint is bolted, how a base is set, and what nobody stated. Facts of the build and of the request only. What the
 * request leaves out is printed as not stated, never filled in. Uses the views of `sheet-details.js`.
 */
const THIN = { w: 0.18 }, LINE = { w: 0.35 }, THICK = { w: 0.5 }, CENTER = { w: 0.13, dash: [4, 1, 0.6, 1] }, HIDDEN = { w: 0.18, dash: [1.5, 1] };
const NONE = "NOT STATED", SAME = 0.5;
/** Room under a plan or an elevation for its notes, paper mm. */
const NOTES = 36;
/** How wide a key plan is, paper mm. */
const KEY = 60;
/** The smallest scale a plan or an elevation is drawn at: 1/8" = 1'-0", or 1:100, and half of that on small paper. A bigger building goes on more sheets. */
const SMALLEST = { inches: 96, metric: 100 }, HALF = 2;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The turns that put a member back on itself: none, end over end, and about its own line. */
const TURNS = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];

export function erectionViews(views, { state, built, marks, toLocal, topOf, middleOf, levelText, lenText, sizeText, textWidth, hull, crosses, print, metric, stated, north, turnDeg = 0, withheld, band, names = [] }) {
  const { across, inch } = views, by = new Map(state.connections.map((c) => [c.id, c])), out = new Set(withheld), called = new Map(names);
  /** Which way round a member stands beside the one its assembly drawing shows. */
  const turnOf = (part) => {
    const row = marks.assemblies.find((a) => a.ids.includes(part.id)), shown = row && built.byId.get(row.ids[0]);
    if (!shown || shown === part) return TURNS[0];
    const spots = (m) => built.parts.filter((p) => marks.asmOf.get(p.id) === m.id).flatMap((p) => [[p, middleOf(p)], ...p.holes.map((h) => [p, h.face === "web" ? toWorldOf(p, h.x, 0, h.y) : toWorldOf(p, h.x, h.y, 0)])].map(([q, at]) => { const l = toLocal(m.frame, at, m.voff); return { is: q === m ? "own" : q.profileName, at: [l.x - m.length / 2, l.u, l.v] }; }));
    const want = spots(shown), have = spots(part);
    return TURNS.find((t) => have.every((s) => want.some((w) => w.is === s.is && w.at.every((v, i) => Math.abs(v - t[i] * s.at[i]) < 1)))) ?? null;
  };
  const toWorldOf = (p, x, u, v) => p.frame.o.map((q, i) => q + p.frame.x[i] * x + p.frame.u[i] * u + p.frame.v[i] * (v + (p.voff ?? 0)));
  const steel = built.parts.filter((p) => !p.conn);

  const plateOf = (c) => built.byId.get(`${c.id}:base.plate`), tall = (c) => Math.max(c.start[2], c.end[2]), plateFoot = (q) => Math.min(q.start[2], q.end[2]) - q.profile.t / 2;
  /** Whether some level's plan cuts through this column: how far one looks up and down is the copied drawings' own. */
  const cutBy = (c) => { const z = state.levels.map((l) => l.z).sort((p, q) => p - q); return z.some((at, i) => Math.min(c.start[2], c.end[2]) <= at + Math.min(band, ((z[i + 1] ?? Infinity) - at) / 2) && tall(c) >= at - Math.min(band, (at - (z[i - 1] ?? -Infinity)) / 2)); };
  /** The columns standing one on another over this one that no plan cuts. They are named with it. */
  const above = (part) => { const at = [0, 1].map((i) => part.start[i]), up = built.parts.find((c) => c.type === "column" && c.id !== part.id && Math.hypot(c.start[0] - at[0], c.start[1] - at[1]) < 1 && Math.abs(Math.min(c.start[2], c.end[2]) - tall(part)) < 50 && !cutBy(c)); return up ? [up, ...above(up)] : []; };
  /** What a member's label adds on a plan or an elevation: the top of its steel. An elevation has the columns' tops as levels. */
  const after = (part, kind) => {
    if (part.type === "column") {
      if (kind !== "plan") return "";
      return [part, ...above(part)].map((c, i) => `${i ? `\n${marks.asmMark.get(c.id) || `${called.get(c.id) ?? c.id} WITHHELD`} ${c.profileName}` : ""}\nT.O. COL ${levelText(tall(c))}`).join("");
    }
    return part.type !== "beam" ? "" : kind === "plan" ? ` [${levelText(topOf(part))}]` : `, T.O.S. ${levelText(topOf(part))}`;
  };
  const notesAt = (S, area, title, notes, beside = []) => {
    const room = area.x1 - area.x0, all = (own) => [views.notes(title, notes, Math.min(210, room - (own.length ? KEY + 12 : 30))), ...own], foot = { ...area, y1: area.y0 + NOTES };
    if (!views.shelve(S.items, all(beside), foot) && !views.shelve(S.items, all([]), foot)) throw new Error("the notes do not fit under this drawing");
  };
  /** Where one part of a building in parts stands in the whole of it: the outline of each part's steel, this one's heavy, with its drawing number. */
  const keyPlan = ({ here, sheets }, numbers) => {
    const all = sheets.flat(), low = [0, 1].map((k) => Math.min(...all.map((p) => p[k]))), high = [0, 1].map((k) => Math.max(...all.map((p) => p[k]))), n = Math.max((high[0] - low[0]) / (KEY - 4), (high[1] - low[1]) / (NOTES - 14), 1);
    return views.view("KEY PLAN", null, (p) => {
      const lines = [];
      sheets.forEach((points) => {
        const i = lines.length;
        const line = hull(points.map((q) => [(q[0] - low[0]) / n, (q[1] - low[1]) / n]));
        p.P(line, { ...(i === here ? THICK : THIN), closed: true });
        lines.push(line);
      });
      const said = [];
      [here, ...sheets.keys()].filter((i, n, all) => all.indexOf(i) === n).forEach((i) => {
        const at = [0, 1].map((k) => lines[i].map((q) => q[k])), lo = at.map((v) => Math.min(...v)), hi = at.map((v) => Math.max(...v)), h = 2.2, wide = textWidth(numbers[i], h, i === here);
        const tall = hi[1] - lo[1] > h + 2, broad = hi[0] - lo[0] > wide + 2;
        // Inside its outline where no line runs, or beside one that is only a line of steel. A part with no room for its number goes without.
        if (tall && broad) {
          const mid = [0, 1].map((k) => (lo[k] + hi[k]) / 2), room = [hi[0] - lo[0] - wide - 1, hi[1] - lo[1] - h - 1], tries = [0, -0.25, 0.25, -0.5, 0.5].flatMap((u) => [0, -0.25, 0.25, -0.5, 0.5].map((v) => [mid[0] + u * room[0], mid[1] + v * room[1]]));
          const boxAt = ([x, y]) => ({ x0: x - wide / 2 - 0.4, x1: x + wide / 2 + 0.4, y0: y - h / 2 - 0.4, y1: y + h / 2 + 0.4 });
          const free = (b) => said.every((q) => q.x1 < b.x0 || q.x0 > b.x1 || q.y1 < b.y0 || q.y0 > b.y1) && lines.every((l) => l.every((q, n) => !crosses(q, l[(n + 1) % l.length], b)));
          const spot = tries.find((q) => free(boxAt(q)));
          if (spot) { said.push(boxAt(spot)); p.T(numbers[i], spot[0], spot[1] - h * 0.36, h, { align: "center", bold: i === here }); }
        }
        else if (hi[1] - lo[1] < 0.5 && broad) p.T(numbers[i], (lo[0] + hi[0]) / 2, hi[1] + 1, h, { align: "center", bold: i === here });
        else if (hi[0] - lo[0] < 0.5 && tall) p.T(numbers[i], hi[0] + 1, (lo[1] + hi[1]) / 2 - h * 0.36, h, { bold: i === here });
      });
    });
  };
  /** Where a drawing in parts goes on: a heavy broken line beyond its steel, with the drawing that has the rest. */
  const matchLines = (S, { here, sheets }, frame, named) => {
    const box = sheets.map((q) => [0, 1].flatMap((k) => [Math.min(...q.map((p) => p[k])), Math.max(...q.map((p) => p[k]))])), mine = box[here], over = (a, b, k) => Math.min(a[2 * k + 1], b[2 * k + 1]) - Math.max(a[2 * k], b[2 * k]) > 1;
    /** The side of this steel that another part goes on from. Parts can reach past each other, since a bay's beams are divided at their middles. */
    const mid = (b, k) => (b[2 * k] + b[2 * k + 1]) / 2, beyond = (b, k) => { const s = Math.sign(mid(b, k) - mid(mine, k)); return s && s * (b[2 * k + (s > 0 ? 1 : 0)] - mine[2 * k + (s > 0 ? 1 : 0)]) > 1 && (s > 0 ? b[2 * k] - mine[2 * k + 1] : mine[2 * k] - b[2 * k + 1]) < 1500 && over(b, mine, 1 - k) ? s : 0; };
    const sides = box.map((b, i) => {
      if (i === here) return [0, 0];
      const by = [beyond(b, 0), beyond(b, 1)], far = Math.abs(mid(b, 0) - mid(mine, 0)) >= Math.abs(mid(b, 1) - mid(mine, 1)) ? 0 : 1;
      // Joined steel is always named, and a part past both sides at once by the side it is further off on.
      if (by[0] && by[1]) by[1 - far] = 0;
      if (!by[0] && !by[1] && sheets[here].joined.includes(i)) by[far] = Math.sign(mid(b, far) - mid(mine, far)) || 1;
      return by;
    });
    const next = (k, end) => sides.flatMap((s, i) => (s[k] === (end ? 1 : -1) ? [`E-${sheets[i].number}`] : []));
    const say = (list) => `MATCH LINE, SEE ${list.join(", ")}`, line = (a, b) => S.P([a, b], { w: 0.5, dash: [6, 1.5, 1, 1.5] }), { x0, x1, y0, y1 } = frame, mx = (x0 + x1) / 2, my = (y0 + y1) / 2, up = { align: "center", rot: Math.PI / 2 };
    const put = (text, x, y, o, a, b) => { line(a, b); S.label(text, x, y, 2.2, o); };
    /** Further out, past the words already there: a line and its own words, `lo` to `hi` across it, `from` to `to` along it. */
    const clear = (at, out, lo, hi, k, from, to) => {
      const hits = (v) => S.taken.filter((t) => { const [a0, a1, b0, b1] = k ? [t.y0, t.y1, t.x0, t.x1] : [t.x0, t.x1, t.y0, t.y1]; return a0 < v + hi && a1 > v + lo && b0 < to && b1 > from; });
      let v = at; while (Math.abs(v - at) < 40 && hits(v).length) v += out; return v;
    };
    const [w, e, s, n] = [next(0, false), next(0, true), next(1, false), next(1, true)];
    if (e.length) { const x = clear(x1 + (named.y ? 16 : 3), 1, -1, 6, 0, y0, y1); put(say(e), x + 3, my, up, [x, y0], [x, y1]); }
    if (w.length) { const x = clear(x0 - (named.y ? 31 : 3), -1, -4, 1, 0, y0, y1); put(say(w), x - 1, my, up, [x, y0], [x, y1]); }
    if (n.length) { const y = clear(y1 + (named.x ? 31 : 3), 1, -1, 4, 1, x0, x1); put(say(n), mx, y + 1, { align: "center" }, [x0, y], [x1, y]); }
    if (s.length) { const y = clear(y0 - (named.x ? 16 : 3), -1, -4, 1, 1, x0, x1); put(say(s), mx, y - 3, { align: "center" }, [x0, y], [x1, y]); }
  };

  const arrow = (S, [x, y], angle, size) => { const at = (r, a) => [x + r * Math.cos(angle + a), y + r * Math.sin(angle + a)]; S.P([at(size, 0), at(size, 2.5), at(size * 0.3, Math.PI), at(size, -2.5)], { ...THIN, closed: true, fill: true }); };
  const northArrow = (S, area) => {
    if (north === null) return;
    const c = [area.x1 - 14, area.y1 - 12], a = Math.PI / 2 - (north * Math.PI) / 180;
    S.C(c, 7, LINE); arrow(S, c, a, 6);
    const tip = [c[0] + 10 * Math.cos(a), c[1] + 10 * Math.sin(a) - 1];
    S.T("N", tip[0], tip[1], 3.5, { bold: true, align: "center" });
    S.taken.push({ x0: c[0] - 12, x1: c[0] + 12, y0: c[1] - 12, y1: c[1] + 12 });
  };
  const upWords = turnDeg ? `Up this sheet is ${Math.abs(Number(turnDeg.toFixed(3)))} degrees ${turnDeg > 0 ? "counterclockwise" : "clockwise"} of the model's plan north, along the steel.` : "Up this sheet is the model's plan north.";
  const northWords = turnDeg && north !== null ? `True north is ${Math.abs(Number(north.toFixed(3)))} degrees ${north > 0 ? "clockwise" : "counterclockwise"} from up this sheet. ${upWords}` : north === null ? `True north: ${NONE.toLowerCase()} in the model. ${upWords}` : north === 0 ? "True north is plan north, up this sheet." : `True north is ${Math.abs(Number(north.toFixed(3)))} degrees ${north > 0 ? "clockwise" : "counterclockwise"} from plan north, which is up this sheet.`;
  const boltName = (b) => `Ø${sizeText(b.d)}`;

  return {
    notesRoom: NOTES, after, carried: (ids) => ids.flatMap((id) => { const c = built.byId.get(id); return c?.type === "column" ? above(c).map((q) => q.id) : []; }),
    /** Whether steel drawn `per` times smaller on the layout would be too small to read on the printed sheet. */
    tooSmall: (per) => per / print > (metric ? SMALLEST.metric : SMALLEST.inches) * (print > 1 ? 1 : HALF) + 1e-6,
    /** Where a long elevation can be cut: at the columns that stand on its line. */
    stations: (_grid, axis, ids) => views.sorted(steel.filter((p) => p.type === "column" && ids.includes(p.id)).map((p) => p.start[axis === "y" ? 0 : 1])),
    /** The lines the columns stand on, for a plan with no grid lines one way. Columns that share none, as in a turned building, give none. */
    columnLines: (axis) => {
      const at = [0, 1].map((k) => views.sorted(steel.filter((p) => p.type === "column").map((p) => p.start[k]))), columns = steel.filter((p) => p.type === "column").length;
      return at[0].length * at[1].length > 2 * columns ? [] : at[axis === "x" ? 0 : 1].map((v) => ({ at: v, label: "" }));
    },
    plateTop: (z) => `T.O. PL ${levelText(z)}`,
    /** Off-grid beams, so their lines are dimensioned with the grid's. */
    lines: (axis) => { const k = axis === "x" ? 0 : 1; return [...new Set(steel.filter((p) => p.type === "beam" && Math.abs(p.frame.x[k]) < 1e-6).map((p) => Math.round(p.start[k] * 1000) / 1000))]; },
    plan(S, { M, prims, area, part, frame, named }) {
      const shown = new Set(prims.filter((p) => p.part && p.tag).map((p) => p.part));
      for (const p of shown) {
        if (p.type !== "beam" || out.has(p.id)) continue;
        const t = turnOf(p); if (!t) continue;
        // Inside the beam's own outline, at the end that its assembly drawing has on the left.
        const [a, b] = t[0] > 0 ? [p.start, p.end] : [p.end, p.start], q = M([a[0], a[1]]), r = M([b[0], b[1]]), way = Math.atan2(q[1] - r[1], q[0] - r[0]);
        if (Math.hypot(q[0] - r[0], q[1] - r[1]) > 24) arrow(S, [q[0] - 9 * Math.cos(way), q[1] - 9 * Math.sin(way)], way, 1.1);
      }
      northArrow(S, area);
      const columns = [...shown].filter((p) => p.type === "column"), centered = columns.every((c) => state.grids.x.some((g) => Math.abs(g.at - c.start[0]) < SAME) && state.grids.y.some((g) => Math.abs(g.at - c.start[1]) < SAME));
      notesAt(S, area, "NOTES", [
        `Figures in brackets are the top of steel (T.O.S.) of beams. T.O. COL is the top of a column. Heights are above the model's zero. ${northWords}`,
        "The arrowhead in a beam points to the end that is at the left of its assembly drawing. The bill says which face of a column its assembly drawing shows.",
        `${columns.length && centered ? "Columns are centered on the grid lines. " : state.grids.x.length && state.grids.y.length ? "" : "The model has no grid lines one way or both. Dimensions there are between the lines the columns stand on. "}D marks are the field connection details. The bill lists their drawings.`,
        "Bolts on this drawing are put in at the site. The welds of these pieces are made in the shop.",
        "Erection sequence, temporary bracing and the frame's stability during erection are the erector's and are not covered here.",
      ], part?.sheets ? [keyPlan(part, part.sheets.map((q) => `E-${q.number}`))] : []);
      if (part?.sheets) matchLines(S, part, frame, named);
    },
    /** Before the steel's own names are written, which then keep off it. */
    goesOn(S, { grid, span, ends, low, high }) {
      // A long elevation goes on at a column, which both of its sheets show.
      [[span.n > 1, ends[0] - 8, span.n - 1], [span.n < span.of, ends[1] + 4, span.n + 1]].forEach(([on, x, n]) => { if (on) { S.P([[x, low - 3], [x, high + 15]], { w: 0.5, dash: [6, 1.5, 1, 1.5] }); S.taken.push({ x0: x - 0.6, x1: x + 0.6, y0: low - 3, y1: high + 15 }); S.label(`MATCH LINE, SEE GRID ${grid.label}, ${n} OF ${span.of}`, x, high + 16.5, 2.2, { align: "center" }); } });
    },
    elevation(S, { grid, axis, depth, area }) {
      const list = [...(axis === "y" ? state.grids.y : state.grids.x)].sort((a, b) => a.at - b.at), i = list.findIndex((g) => g.label === grid.label), next = list[axis === "y" ? i + 1 : i - 1], last = list[axis === "y" ? i - 1 : i + 1];
      notesAt(S, area, "NOTES", [
        `${next ? `Looking toward grid ${next.label}.` : last ? `Looking away from grid ${last.label}.` : `Looking along the model's ${axis === "y" ? "+y" : "-x"} axis.`} Members with their line within ${lenText(depth)} of grid ${grid.label}, on either side, are shown. Others are left out.`,
        "T.O.S. is the top of steel at a beam's end. Heights are above the model's zero.",
        "Field connections and their drawings are called out on the erection plan.",
        "Erection sequence, temporary bracing and the frame's stability during erection are the erector's and are not covered here.",
      ]);
    },
    /** Heights an elevation gives beside the model's own levels: the feet and tops of the columns. */
    heights() {
      const columns = steel.filter((p) => p.type === "column"), z = new Map(), say = (at, name) => { const k = Math.round(at * 100) / 100; if (![...(z.get(k) ?? [])].includes(name)) z.set(k, [...(z.get(k) ?? []), name]); };
      for (const c of columns) { say(tall(c), "Top of column"); const plate = plateOf(c); if (plate) { say(plateFoot(plate) + plate.profile.t, "Top of base plate"); } }
      return [...z].map(([at, names]) => ({ name: names.join(" / "), z: at }));
    },
    /** What a field detail says under its views. */
    field(g) {
      const c = g.conn, p = c.params, b = g.bolts[0], f = stated.get(c.id) ?? {}, plate = g.plates.find((q) => q.id.endsWith(".plate")) ?? g.plates[0], web = g.parts.find((q) => q.id === c.beam), weld = built.welds.find((w) => w.conn === c.id), main = g.parts.find((q) => q.id === c.column), reach = main && p.out === 1 || main?.type === "beam" ? main.profile.width / 2 - main.profile.tw / 2 : 0;
      const own = [`Nuts: ${f.nutsPerBolt && f.nutGrade ? `${f.nutsPerBolt} per bolt, ${f.nutGrade}` : NONE.toLowerCase()}. Washers: ${f.washersPerBolt === 0 ? "none" : f.washersPerBolt && f.washerGrade ? `${f.washersPerBolt} per bolt, ${f.washerGrade}${f.washerPlace ? `, ${f.washerPlace}` : ""}` : NONE.toLowerCase()}.`, `Installation: ${f.installation ?? NONE.toLowerCase()}.`];
      const holes = (d) => `Holes ${boltName({ d })}${f.holeType ? `, ${f.holeType}` : `. Hole type: ${NONE.toLowerCase()}`}.`, gripOf = (q) => across(q.grip), last = f.room ?? [];
      if (c.type === "endplate") return [`Grip ${gripOf(b)}, the plate and the support. ${holes(p.hole)}`, ...own, `Shop weld: ${across(weld.size)} fillet, all around the beam's end to its plate.`, "The plate is drawn tight against the support. Shims: none stated.", ...last];
      if (c.type === "clipangle") { const shop = g.bolts.find((q) => q.shop), field = g.bolts.find((q) => !q.shop); return [`Field bolts: grip ${gripOf(field)}, one angle and the support. ${holes(p.hole)}`, `Shop bolts through both angles and the beam's web: grip ${gripOf(shop)}, ${g.bolts.filter((q) => q.shop).length} x ${boltName(shop)} x ${sizeText(shop.length)}.`, ...own, `Beam end to the face of the support ${across(p.gap)}.`, ...last]; }
      if (c.type === "splice") { const flange = g.bolts[0], webBolt = g.bolts[g.bolts.length - 1]; return [`Grip ${gripOf(flange)} at the flanges and ${gripOf(webBolt)} at the web. ${holes(p.hole)}`, ...own, p.jointGap > 0 ? `Gap between the two pieces ${across(p.jointGap)}.` : "The two pieces are drawn end to end with no gap. How they bear on each other: not stated.", "All splice plates ship loose.", ...last]; }
      if (!b || !plate || !web) return [];
      const line = Math.min(...plate.holes.map((h) => Math.min(Math.abs(h.y - plate.profile.b / 2), Math.abs(h.y + plate.profile.b / 2)))), from = plate.profile.b - line, clear = from - reach;
      return [
        `Grip ${across(b.grip)}. Holes ${boltName({ d: p.hole })} in the plate and the web${f.holeType ? `, ${f.holeType}` : `. Hole type: ${NONE.toLowerCase()}`}.`,
        own[0],
        `Installation: ${f.installation ?? NONE.toLowerCase()}. Bolts go in at the site.`,
        ...(weld ? [`Shop weld: ${across(weld.size)} fillet, both sides, ${inch(plate.length)} long.`] : []),
        `Beam end to ${!reach ? "the face of the support" : p.copeL > 0 ? "the face of the support's web" : "the edge of the support's flange"} ${across(p.gap)}.${reach ? ` Bolt line to the edge of the support's flange ${across(Math.abs(clear))}${clear > 0 ? " clear" : " INSIDE"}.` : ""}`,
        ...(c.type === "moment" ? [`Flange plates: grip ${gripOf(g.bolts[g.bolts.length - 1])}, ${across(p.fpT)} plate to the beam's flange. Fillers: none stated.`, `Flange plates' shop weld: ${across(p.fpWeld)} fillet, both sides of each plate to the support.`] : []),
        ...last,
      ];
    },
    /** The foot of an anchor rod plan: each pattern seen from above, its section on the concrete, and the notes. Returns how high it reaches. */
    anchor(S, patterns, notes, area, key = null) {
      const patternView = ({ g, mark, rodMark }, n) => views.view(`BASE PLATE ${mark}`, n, (p) => views.inInches(() => {
        const u = g.col.frame.u, v = g.col.frame.v, c = g.col.start, X = (q) => dot(q.map((k, i) => k - c[i]), u) / n, Y = (q) => dot(q.map((k, i) => k - c[i]), v) / n, wide = g.p.width / 2, long = g.p.length / 2;
        p.P([[-wide / n, -long / n], [wide / n, -long / n], [wide / n, long / n], [-wide / n, long / n]], { ...THICK, closed: true });
        for (const loop of g.col.profile.loops) p.P(loop.map(([a, b]) => [a / n, b / n]), { ...LINE, closed: true });
        for (const r of g.rods) p.hole([X(r.head), Y(r.head)], g.p.hole / 2 / n);
        const xs = views.sorted([-wide, 0, wide, ...g.rods.map((r) => X(r.head) * n)]), ys = views.sorted([-long, 0, long, ...g.rods.map((r) => Y(r.head) * n)]);
        const low = views.rowH(p.row, { vals: xs, at: (q) => q / n, line: -long / n - 8, from: -long / n - 1, ord: "need" }), left = views.rowV(p.row, { vals: ys, at: (q) => q / n, line: -wide / n - 8, from: -wide / n - 1, ord: "need" });
        p.dimH(-wide / n, wide / n, low - 4, low - 0.5, 2 * wide); p.dimV(-long / n, long / n, left - 4, left - 0.5, 2 * long);
        p.P([[0, -long / n - 3], [0, long / n + 3]], CENTER); p.P([[-wide / n - 3, 0], [wide / n + 3, 0]], CENTER);
        const top = g.rods.reduce((a, r) => (X(r.head) + Y(r.head) > X(a.head) + Y(a.head) ? r : a));
        p.leader([`${g.rods.length} RODS ${rodMark}`, `IN Ø${across(g.p.hole)} HOLES`], [X(top.head) + (g.p.hole / 2 / n) * 0.7, Y(top.head) + (g.p.hole / 2 / n) * 0.7], [wide / n + 4, long / n + 3]);
      }));
      const section = ({ g, mark, rodMark, level }, n) => views.view(`SECTION AT ${mark}`, n, (p) => {
        const { tp, grout, embed, projection, washerT, washerSize, rodD, width } = g.p, f = stated.get(g.c.id) ?? {}, wide = width / 2 / n, half = g.p.sy / 2 / n, up = 190 / n, Y = (z) => z / n, under = -tp, crete = -tp - grout, foot = crete - embed;
        const s = g.col.profile, bf = s.width / 2 / n, t = (s.tw ?? s.t) / n;
        for (const x of [-bf, bf]) p.P([[x, 0], [x, up]], LINE);
        // A web behind the flange, or the far side of a wall or a leg.
        for (const x of s.kind === "I" ? [-t / 2, t / 2] : s.kind === "RHS" || s.kind === "CHS" ? [t - bf, bf - t] : [t - bf]) p.P([[x, 0], [x, up]], HIDDEN);
        p.P([[-bf - 2, up], [-1, up], [-0.5, up + 1.2], [0.5, up - 1.2], [1, up], [bf + 2, up]], THIN);
        p.P([[-wide, 0], [wide, 0], [wide, Y(under)], [-wide, Y(under)]], { ...THICK, closed: true });
        if (grout) { p.P([[-wide, Y(under)], [-wide - 1.5, Y(crete)]], THIN); p.P([[wide, Y(under)], [wide + 1.5, Y(crete)]], THIN); }
        p.P([[-wide - 14, Y(crete)], [wide + 14, Y(crete)]], THICK);
        for (let x = -wide - 13; x < wide + 13; x += 4) p.P([[x, Y(crete)], [x - 1.2, Y(crete) - 1.6]], THIN);
        for (const x of [-half, half]) {
          const r = rodD / 2 / n, w = washerSize / 2 / n;
          p.P([[x - r, Y(projection)], [x + r, Y(projection)], [x + r, Y(foot)], [x - r, Y(foot)]], { ...LINE, closed: true });
          p.P([[x - w, 0], [x + w, 0], [x + w, Y(washerT)], [x - w, Y(washerT)]], { ...LINE, closed: true });
          const low = f.nutsUnderPlate ?? 0, over = f.nutsPerRod ? (f.nutsUnderPlate === undefined ? 1 : f.nutsPerRod - low) : 0;
          for (const z of [...Array.from({ length: over }, (_, i) => washerT + i * rodD), ...Array.from({ length: low }, (_, i) => under - (i + 1) * rodD)]) p.P([[x - 1.6 * r, Y(z)], [x + 1.6 * r, Y(z)], [x + 1.6 * r, Y(z + rodD)], [x - 1.6 * r, Y(z + rodD)]], { ...LINE, closed: true });
        }
        const right = wide + 20, vals = views.sorted([foot, crete, 0, projection]), end = views.rowV(p.row, { vals, at: Y, line: right, from: half + 2, ord: "need" });
        p.dimV(Y(foot), Y(projection), end + 6, end + 1.6, projection - foot);
        const left = -wide - 17;
        // Heights at the left, each on its own shelf, clear of the plate and the concrete.
        [["TOP OF PLATE", 0, 6, "SEE SCHEDULE"], ...(grout ? [[`GROUT ${across(grout)}`, (under + crete) / 2, -9]] : [])].forEach(([name, z, at, other]) => { const y = Y(0) + at; p.P([[-wide - 1, Y(z)], [left, y], [left - 2, y]], THIN); p.T(name, left - 3, y + 0.4, 2.2, { align: "right" }); if (other) p.T(level ? levelText(level + z) : other, left - 3, y - 2.8, 2.2, { align: "right" }); });
        p.leader([`${rodMark}: Ø${sizeText(rodD)} x ${sizeText(projection - foot)} ROD, ${g.p.grade}`, "ITS LOWER END: NOT STATED"], [half - rodD / 2 / n, Y((foot + crete) / 2)], [half - 6, Y(foot) - 5], -1);
        p.leader([`PLATE WASHER ${marks.partMark.get(`${g.c.id}.w1`) ?? ""}, ${across(washerT)} x ${across(washerSize)} SQUARE`, `NUTS: ${f.nutsPerRod && f.nutGrade ? `${f.nutsPerRod} PER ROD, ${f.nutGrade}` : NONE}`, ...(f.nutsPerRod ? [`NUTS UNDER THE PLATE: ${f.nutsUnderPlate ?? NONE}`] : [])], [half + washerSize / 2 / n, Y(washerT / 2)], [wide + 8, Y(projection) + 14]);
      });
      const f = stated.get(patterns[0].g.c.id) ?? {}, say = [...notes, `Setting the plates and rods: ${f.setting ?? NONE.toLowerCase()}.`, "Holes for the rods are larger than the rods, and the plate washers cover them. Whether the washers are welded in place: not stated.", "Setting tolerance, edge distance, reinforcement, and the strength and age of the concrete: not stated.", northWords];
      northArrow(S, { x1: area.x1, y1: area.top });
      const drawn = (n) => [...patterns.flatMap((q) => [patternView(q, n), section(q, n)]), ...(key ? [keyPlan({ ...key, sheets: key.sheets.map((q) => q.flatMap(([x, y]) => [-1, 1].flatMap((a) => [-1, 1].map((b) => [x + a * 600, y + b * 600])))) }, key.sheets.map((_q, i) => `AR-${i + 1}`))] : [])], at = views.shelveAll(S.items, [(n) => [...drawn(n), views.notes("NOTES", say, 96)], (n) => [...drawn(n), views.notes("NOTES", say, area.x1 - area.x0)]], area, 5);
      return at;
    },
    /** What a column goes by where no two grid lines cross at it. */
    columnName: (id) => called.get(id) ?? id,
    /** For the bill of a plan: where each column stands, its mark, and the side of it that its assembly drawing shows. */
    columnFaces: (ids) => steel.filter((p) => ids.has(p.id) && p.type === "column").map((p) => {
      const t = turnOf(p), on = (list, v) => list.find((g) => Math.abs(g.at - v) < SAME)?.label, x = on(state.grids.x, p.start[0]), y = on(state.grids.y, p.start[1]), face = p.frame.u.map((v) => -v * (t?.[1] ?? 1));
      return { at: x && y ? `${y}/${x}` : called.get(p.id) ?? p.id, mark: marks.asmMark.get(p.id) ?? "", top: levelText(tall(p)), plate: plateOf(p) ? levelText(plateFoot(plateOf(p)) + plateOf(p).profile.t) : "-", side: !t ? "SEE DRAWING" : Math.abs(face[0]) > 0.99 ? (face[0] > 0 ? "RIGHT" : "LEFT") : Math.abs(face[1]) > 0.99 ? (face[1] > 0 ? "TOP" : "BOTTOM") : "TURNED" };
    }).sort((a, b) => a.at.localeCompare(b.at, "en", { numeric: true })),
  };
}
