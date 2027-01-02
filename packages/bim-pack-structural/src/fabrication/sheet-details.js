// SPDX-License-Identifier: Apache-2.0
/**
 * The views that make a member or a plate clear enough to lay out: a cut wherever something is welded on, each end of a
 * member drawn larger with its holes and copes, a plate with its welded edge and its top, and the notes. Every line comes
 * from the built pieces, none from a stored picture. Each view is drawn by itself, measured, and then put where the sheet
 * has room (`shelve`), so a member with more plates or a deeper section needs no layout of its own. The copied drawings call
 * these through the sheet they draw on. Paper millimeters, y up; pieces in model millimeters.
 */
const THIN = { w: 0.18 }, LINE = { w: 0.35 }, THICK = { w: 0.5 }, HIDDEN = { w: 0.18, dash: [1.5, 1] }, CENTER = { w: 0.13, dash: [4, 1, 0.6, 1] };
const TEXT = 2.2, TITLE = 2.6, NEAR = 0.5, BACK = 50;
/** The most room put between two views in a row and between two rows, paper mm. More than that and views that belong together drift apart. */
const APART = { across: 24, down: 14 };
const range = (vals) => [Math.min(...vals), Math.max(...vals)];
const sorted = (vals) => [...vals].sort((a, b) => a - b).filter((v, i, all) => i === 0 || v - all[i - 1] > NEAR);
/** Whichever of the scales, largest first, is the first to be that small or smaller. */
const scaleAt = (steps, least) => steps.find((n) => n >= least - 1e-9) ?? steps[steps.length - 1];

export function detailViews({ rowH, rowV, textWidth, wrapText, lenText, sizeText, scaleText, scaleSteps, inInches, words }, facts) {
  let last = 1;
  /** What a view is drawn with. It keeps its own items until the view is placed. */
  function pen() {
    const items = [];
    const P = (pts, o = {}) => items.push({ k: "path", pts, w: o.w ?? 0.35, dash: o.dash ?? null, closed: o.closed === true, fill: o.fill === true });
    const T = (s, x, y, h = TEXT, o = {}) => items.push({ k: "text", s: words(s), x, y, h: Math.max(h, TEXT), align: o.align ?? "left", rot: o.rot ?? 0, bold: o.bold === true });
    const C = (c, r, o = {}) => items.push({ k: "circle", c, r, w: o.w ?? 0.3, dash: o.dash ?? null, fill: o.fill === true });
    const row = { P, T, rec() {} }, tick = (x, y) => P([[x - 0.9, y - 0.9], [x + 0.9, y + 0.9]], LINE);
    /** One dimension. A figure too long for its space stands past its end, `out` −1 or 1. */
    const dimH = (a, b, y, from, value, out = 1) => {
      const [x0, x1] = range([a, b]), s = lenText(value), w = textWidth(s, TEXT), sg = Math.sign(y - from) || 1, fits = x1 - x0 >= w + 1.4;
      for (const x of [x0, x1]) { P([[x, from], [x, y + sg * 1.5]], THIN); tick(x, y); }
      const at = fits ? (x0 + x1) / 2 : out < 0 ? x0 - w / 2 - 1.6 : x1 + w / 2 + 1.6;
      P([[fits || out > 0 ? x0 : x0 - w - 2.4, y], [fits || out < 0 ? x1 : x1 + w + 2.4, y]], THIN);
      T(s, at, y + 0.8, TEXT, { align: "center" });
    };
    const dimV = (a, b, x, from, value, out = 1) => {
      const [y0, y1] = range([a, b]), s = lenText(value), w = textWidth(s, TEXT), sg = Math.sign(x - from) || 1, fits = y1 - y0 >= w + 1.4;
      for (const y of [y0, y1]) { P([[from, y], [x + sg * 1.5, y]], THIN); tick(x, y); }
      const at = fits ? (y0 + y1) / 2 : out < 0 ? y0 - w / 2 - 1.6 : y1 + w / 2 + 1.6;
      P([[x, fits || out > 0 ? y0 : y0 - w - 2.4], [x, fits || out < 0 ? y1 : y1 + w + 2.4]], THIN);
      T(s, x - 0.8, at, TEXT, { align: "center", rot: Math.PI / 2 });
    };
    const arrow = (tip, from) => {
      const a = Math.atan2(from[1] - tip[1], from[0] - tip[0]), c = Math.cos(a), s = Math.sin(a);
      P([tip, [tip[0] + 1.7 * c - 0.55 * s, tip[1] + 1.7 * s + 0.55 * c], [tip[0] + 1.7 * c + 0.55 * s, tip[1] + 1.7 * s - 0.55 * c]], { ...THIN, closed: true, fill: true });
    };
    /** Words on a short shelf, with an arrow from it to what they name. */
    const leader = (says, tip, [x, y], dir = 1) => {
      const list = Array.isArray(says) ? says : [says], knee = [x, y + 0.75];
      P([tip, knee, [x + dir * 2.4, knee[1]]], THIN); arrow(tip, knee);
      list.forEach((s, i) => T(s, x + dir * 3, y - 3.1 * i, TEXT, { align: dir < 0 ? "right" : "left" }));
    };
    /** A fillet weld by its AWS symbol: the size left of its triangle, the length right of it, a circle for all around. */
    const fillet = (tip, [x, y], { size, length = "", both = false, around = false, dir = 1 }) => {
      const run = 14 + (length ? textWidth(length, TEXT) + 1 : 0), t0 = (dir > 0 ? x : x - run) + 6.5;
      P([tip, [x, y], [x + dir * run, y]], THIN); arrow(tip, [x, y]);
      for (const sg of both ? [-1, 1] : [-1]) {
        P([[t0, y], [t0, y + sg * 2.6], [t0 + 2.6, y]], { ...THIN, closed: true });
        const at = sg < 0 ? y - 2.5 : y + 0.9;
        T(size, t0 - 0.8, at, TEXT, { align: "right" });
        if (length) T(length, t0 + 3.4, at, TEXT);
      }
      if (around) C([x, y], 1.2, THIN);
    };
    const hole = (c, r) => { C(c, r); P([[c[0] - r - 1, c[1]], [c[0] + r + 1, c[1]]], CENTER); P([[c[0], c[1] - r - 1], [c[0], c[1] + r + 1]], CENTER); };
    /** Where the material goes on and the drawing does not. */
    const broken = (x, y0, y1) => { const m = (y0 + y1) / 2; P([[x, y0 - 2], [x, m - 2], [x - 1.2, m - 0.7], [x + 1.2, m + 0.7], [x, m + 2], [x, y1 + 2]], THIN); };
    return { items, P, T, C, row, dimH, dimV, leader, fillet, hole, broken, arrow };
  }
  const boxOf = (items) => {
    const xs = [], ys = [];
    for (const it of items) {
      if (it.k === "path") for (const [x, y] of it.pts) { xs.push(x); ys.push(y); }
      else if (it.k === "circle") { xs.push(it.c[0] - it.r, it.c[0] + it.r); ys.push(it.c[1] - it.r, it.c[1] + it.r); }
      else {
        const w = textWidth(it.s, it.h, it.bold), c = Math.cos(it.rot), s = Math.sin(it.rot), a = it.align === "center" ? -w / 2 : it.align === "right" ? -w : 0;
        for (const [u, v] of [[a, -0.25 * it.h], [a + w, -0.25 * it.h], [a, it.h * 0.75], [a + w, it.h * 0.75]]) { xs.push(it.x + u * c - v * s); ys.push(it.y + u * s + v * c); }
      }
    }
    const [x0, x1] = range(xs), [y0, y1] = range(ys);
    return { x0, x1, y0, y1 };
  };
  const moved = (it, dx, dy) => (it.k === "path" ? { ...it, pts: it.pts.map(([x, y]) => [x + dx, y + dy]) } : it.k === "circle" ? { ...it, c: [it.c[0] + dx, it.c[1] + dy] } : { ...it, x: it.x + dx, y: it.y + dy });

  /** A view with its name under it, as big as it came out. */
  function view(name, n, make) {
    const p = pen();
    make(p);
    const b = boxOf(p.items), title = n ? `${name}   ${scaleText(n)}` : name;
    if (title) { const x = (b.x0 + b.x1) / 2, w = textWidth(title, TITLE, true); p.T(title, x, b.y0 - 6.2, TITLE, { align: "center", bold: true }); p.P([[x - w / 2, b.y0 - 7.4], [x + w / 2, b.y0 - 7.4]], LINE); }
    return { items: p.items, box: boxOf(p.items) };
  }
  /**
   * Views side by side from the top left, each row as high as its highest. Gives the smallest place left under them, or null
   * when they do not fit, and then nothing is drawn. With `apart` the room left over goes between the views and the rows.
   */
  function shelve(items, views, area, gap = 9, apart = null) {
    const rows = [[]];
    let x = area.x0, top = area.y1, low = area.y1;
    for (const { items: own, box: b } of views) {
      const w = b.x1 - b.x0, h = b.y1 - b.y0;
      if (x > area.x0 && x + w > area.x1) { x = area.x0; top = low - gap; rows.push([]); }
      if (x + w > area.x1 + 0.01 || top - h < area.y0 - 0.01) return null;
      rows[rows.length - 1].push({ own, dx: x - b.x0, dy: top - b.y1, right: x + w });
      x += w + gap; low = Math.min(low, top - h);
    }
    const down = apart ? Math.min(apart.down, (low - area.y0) / (rows.length + 1)) : 0;
    let first = 0;
    rows.forEach((row, r) => {
      const free = row.length ? area.x1 - row[row.length - 1].right : 0, across = apart ? Math.min(apart.across, free / (row.length + 1)) : 0, start = r && row.length === 1 ? first : apart ? (free - across * (row.length - 1)) / 2 : 0;
      if (!r) first = start;
      row.forEach(({ own, dx, dy }, i) => items.push(...own.map((it) => moved(it, dx + start + across * i, dy - down * (r + 1)))));
    });
    return { x, top: top - down * rows.length, low: low - down * rows.length };
  }
  /** The views at the largest scale that lets all of them stand in the room, down from `most` times smaller than full size. `make` can be several ways to lay them out, the best first. */
  function shelveAll(items, make, area, most) {
    const steps = scaleSteps([1, 2, 5, 10, 20, 25, 50, 100, 200]);
    for (const n of steps.filter((k) => k >= scaleAt(steps, most))) for (const way of [make].flat()) { const at = shelve(items, way(n), area, 9, area.apart ?? APART); if (at) { last = n; return at; } }
    throw new Error("the detail views do not fit on this sheet");
  }

  /** A thickness as it is: a fraction of an inch where it is one, or its decimals. */
  const thick = (mm) => { const v = mm / 25.4; return inInches(() => sizeText(mm)).includes("/") && Math.abs(v * 16 - Math.round(v * 16)) > 0.02 ? `${Number(v.toFixed(3))}"` : across(mm); };
  const inch = (mm) => inInches(() => lenText(mm)), across = (mm) => inInches(() => sizeText(mm));
  /** How many holes of each size, for a leader. */
  const sizesOf = (holes) => { const m = new Map(); for (const h of holes) m.set(h.d, (m.get(h.d) ?? 0) + 1); return [...m].map(([d, k]) => `${k} x Ø${across(d)}`); };

  /** One end of a rolled member, near enough to lay out its holes and its cope: every distance from the end itself and from the top. */
  function memberEnd(part, end, n) {
    const h = part.profile.depth, L = part.length, tf = part.profile.tf ?? 0, inFrom = (x) => (end === "start" ? x : L - x);
    const holes = part.holes.filter((q) => q.face === "web" && inFrom(q.x) < Math.min(L / 2, 1.5 * h)), copes = part.cuts.filter((c) => c.kind === "cope" && c.end === end);
    if (!holes.length && !copes.length) return null;
    const seen = Math.min(L / 2, Math.max(h * 0.45, ...holes.map((q) => inFrom(q.x) + 60), ...copes.map((c) => c.length + 60))), dir = end === "start" ? 1 : -1;
    return view(`DETAIL AT ${facts.endName(part, end)}`, n, (p) => {
      const X = (x) => (dir * x) / n, Y = (y) => y / n, top = h / 2, corner = (side) => copes.find((c) => c.side === side);
      const edge = [];
      for (const side of ["bottom", "top"]) {
        const c = corner(side), sg = side === "top" ? 1 : -1, r = c?.r ?? 0, own = [];
        if (!c) own.push([0, sg * top]);
        else {
          const y = sg * (top - c.depth);
          own.push([0, y], [c.length - r, y], ...Array.from({ length: r ? 7 : 0 }, (_, i) => { const a = ((i + 1) * Math.PI) / 16; return [c.length - r + r * Math.sin(a), y + sg * r * (1 - Math.cos(a))]; }), [c.length, y + sg * r], [c.length, sg * top]);
        }
        edge.push(...(side === "bottom" ? own.reverse() : own));
      }
      p.P([[seen, -top], ...edge, [seen, top]].map(([x, y]) => [X(x), Y(y)]), THICK);
      for (const side of ["top", "bottom"]) { const sg = side === "top" ? 1 : -1, c = corner(side); p.P([[X(c && c.depth > tf ? c.length : 0), Y(sg * (top - tf))], [X(seen), Y(sg * (top - tf))]], LINE); }
      p.broken(X(seen), Y(-top), Y(top));
      for (const q of holes) p.hole([X(inFrom(q.x)), Y(q.y)], q.d / 2 / n);
      const lows = sorted([0, ...holes.map((q) => inFrom(q.x))]), out = -dir;
      // From the end to the holes, under the view.
      if (lows.length > 1) lows.slice(1).forEach((x, i) => p.dimH(X(0), X(x), Y(-top) - 7 - 5 * i, Y(-top) - 1, x, dir));
      // Up the end: the holes from the top and from the bottom, then the member's depth.
      inInches(() => {
        const vals = sorted([-top, ...holes.map((q) => q.y), top]), x0 = X(0) + out * (copes.length ? 14 : 9);
        if (vals.length > 2) rowV(p.row, { vals, at: Y, line: x0, from: X(0) + out, ord: "need" });
        p.dimV(Y(-top), Y(top), vals.length > 2 ? x0 + out * 7 : x0, X(0) + out, h);
        for (const c of copes) {
          const sg = c.side === "top" ? 1 : -1, y = Y(sg * top);
          p.dimH(X(0), X(c.length), y + sg * 7, y + sg, c.length, -out);
          p.dimV(Y(sg * (top - c.depth)), y, X(0) + out * 6, X(0) + out, c.depth, sg);
          if (c.r) { const a = Math.PI / 4, tip = [X(c.length - c.r + c.r * Math.sin(a)), Y(sg * (top - c.depth + c.r * (1 - Math.cos(a))))]; p.leader([`R${across(c.r)}`], tip, [X(seen) + dir * 4, Y(sg * (top - c.depth)) - sg * 7], dir); }
        }
      });
      const spot = holes.reduce((best, q) => (!best || inFrom(q.x) > inFrom(best.x) || (inFrom(q.x) === inFrom(best.x) && q.y < best.y) ? q : best), null);
      if (spot) { const r = spot.d / 2 / n, c = [X(inFrom(spot.x)), Y(spot.y)]; p.leader([...sizesOf(holes), "IN WEB"], [c[0] + dir * r * 0.7, c[1] - r * 0.7], [X(seen) + dir * 4, c[1] - 6], dir); }
    });
  }

  /** What is welded on, by where along the member it stands: pieces that share a place share a cut. */
  function groupsOf(boxes) {
    const all = boxes.map((b) => ({ b, x: range(b.pts.map((q) => q[0])) })).sort((p, q) => p.x[0] - q.x[0]), out = [];
    for (const one of all) {
      const last = out[out.length - 1], from = last && Math.max(last.x[0], one.x[0]), to = last && Math.min(last.x[1], one.x[1]);
      // Two plates back to back on a web stand a web and a plate apart. One cut shows both.
      if (last && to - from > -BACK && last.boxes.every((b) => b.center[1] * one.b.center[1] < 0 || to - from > -NEAR)) { last.boxes.push(one.b); last.x = to >= from ? [from, to] : [to, from]; } else out.push({ boxes: [one.b], x: one.x });
    }
    return out.map((g, i) => ({ ...g, letter: String.fromCharCode(65 + i), at: (g.x[0] + g.x[1]) / 2 }));
  }

  /** The member cut where pieces are welded on: each piece from the member's center lines and from the face it is welded to. */
  function cut(G, group, n) {
    const { section: s, main, holes } = G, look = group.at < main.length / 2 ? -1 : 1, foot = facts.foot(group.boxes[0].part);
    return view(foot ? `VIEW ${group.letter}-${group.letter}, ${facts.footName(group.boxes[0].part)}` : `SECTION ${group.letter}-${group.letter}`, n, (p) => inInches(() => {
      const U = (u) => (look * u) / n, V = (v) => v / n, mu = s.width / 2, mv = s.depth / 2;
      const plates = group.boxes.map((b) => ({ b, u: range(b.pts.map((q) => q[1])), v: range(b.pts.map((q) => q[2])), x: range(b.pts.map((q) => q[0])), holes: holes.filter((h) => h.part === b.part) }));
      const all = { u: range([-mu, mu, ...plates.flatMap((q) => q.u)]), v: range([-mv, mv, ...plates.flatMap((q) => q.v)]) }, left = Math.min(U(all.u[0]), U(all.u[1])), right = Math.max(U(all.u[0]), U(all.u[1]));
      p.P([[left - 3, 0], [right + 3, 0]], CENTER); p.P([[0, V(all.v[0]) - 3], [0, V(all.v[1]) + 3]], CENTER);
      for (const q of plates) p.P([[U(q.u[0]), V(q.v[0])], [U(q.u[1]), V(q.v[0])], [U(q.u[1]), V(q.v[1])], [U(q.u[0]), V(q.v[1])]], { ...THICK, closed: true });
      for (const loop of s.loops) p.P(loop.map(([u, v]) => [U(u), V(v)]), { ...LINE, closed: true });
      const line = { down: V(all.v[0]) - 8, up: V(all.v[1]) + 7, left: left - 8, right: right + 8 };
      for (const q of plates) {
        const legs = q.b.part.profile.kind === "L", flat = legs || q.x[1] - q.x[0] < Math.min(q.u[1] - q.u[0], q.v[1] - q.v[0]), size = facts.weldOf(q.b.part);
        // Of an angle only the leg that faces along the member shows its holes round.
        if (legs) q.holes = q.holes.filter((h) => Math.abs(h.a[0]) > 0.7);
        for (const h of q.holes) if (flat) p.hole([U(h.c[1]), V(h.c[2])], h.d / 2 / n);
        if (foot) {
          // From the plate's edges to its holes and the column's center line, each way.
          // The center line has no figure of its own where a hole all but stands on it.
          const past = (vals) => sorted(vals.some((v) => Math.abs(v) < 3) ? vals : [0, ...vals]), us = past([look * q.u[0], look * q.u[1], ...q.holes.map((h) => look * h.c[1])]), vs = past([...q.v, ...q.holes.map((h) => h.c[2])]);
          const low = rowH(p.row, { vals: us, at: (u) => u / n, line: line.down, from: V(q.v[0]) - 1, ord: "need" }), out = rowV(p.row, { vals: vs, at: V, line: line.left, from: left - 1, ord: "need" });
          p.dimH(us[0] / n, us[us.length - 1] / n, low - 4, low - 0.5, us[us.length - 1] - us[0]); p.dimV(V(q.v[0]), V(q.v[1]), out - 4, out - 0.5, q.v[1] - q.v[0]);
          const h = q.holes.reduce((best, one) => (!best || look * one.c[1] + one.c[2] > look * best.c[1] + best.c[2] ? one : best), null);
          if (h) p.leader([...sizesOf(q.holes), `IN ${q.b.mark}`], [U(h.c[1]) + (h.d / 2 / n) * 0.7, V(h.c[2]) + (h.d / 2 / n) * 0.7], [right + 4, V(q.v[1]) + 3], 1);
          p.T(facts.footName(q.b.part) === "BASE PLATE" ? "C.L. COLUMN" : "C.L. BEAM", 1, V(all.v[1]) + 3.6, TEXT);
          continue;
        }
        // Which way it stands out from the member, and the face it is welded to.
        const cu = (q.u[0] + q.u[1]) / 2, cv = (q.v[0] + q.v[1]) / 2, upward = Math.abs(cu) < mu * 0.35 && Math.abs(cv) > mv - NEAR, sg = Math.sign(upward ? cv : cu), face = sg * (upward ? q.v : q.u)[sg > 0 ? 0 : 1], tip = sg * (upward ? q.v : q.u)[sg > 0 ? 1 : 0], k = upward ? 2 : 1;
        const outs = sorted([face, tip, ...q.holes.map((h) => sg * h.c[k])]);
        if (upward) {
          rowV(p.row, { vals: sg > 0 ? outs : outs.map((v) => -v).reverse(), at: V, line: line.left, from: Math.min(U(q.u[0]), U(q.u[1])) - 1, ord: "need" });
        } else {
          const vals = sg * look > 0 ? outs : outs.map((v) => -v).reverse();
          rowH(p.row, { vals, at: (u) => u / n, line: line.down, from: V(q.v[0]) - 1, ord: "need" });
        }
        const side = (upward ? sg : sg * look) > 0;
        if (flat && upward) {
          // On a flange, its face seen: its width and its rows of holes, from edge to edge past the center line.
          const us = sorted([look * q.u[0], look * q.u[1], ...q.holes.map((h) => look * h.c[1])]), from = V(sg * tip) + sg;
          us.slice(1).forEach((u, i) => p.dimH(us[i] / n, u / n, from + sg * 7, from, u - us[i], i + 1 < us.length / 2 ? -1 : 1));
        } else if (flat) {
          // Its face is seen: how far down the member it stands, with its holes.
          const x = side ? line.right : line.left;
          const from = (side ? right : left) + (side ? 1 : -1), end = rowV(p.row, { vals: sorted([...q.v, ...q.holes.map((h) => h.c[2])]), at: V, line: x, from, ord: "need" });
          p.dimV(V(q.v[1]), V(mv), end + (side ? 5.5 : -5.5), end + (side ? 1.6 : -1.6), mv - q.v[1]);
        } else {
          for (const h of q.holes.filter((one, i, list) => list.findIndex((o) => Math.abs(o.c[k] - one.c[k]) < NEAR) === i)) p.P(upward ? [[U(q.u[0]) - look * 1.5, V(h.c[2])], [U(q.u[1]) + look * 1.5, V(h.c[2])]] : [[U(h.c[1]), V(q.v[0]) - 1.5], [U(h.c[1]), V(q.v[1]) + 1.5]], CENTER);
          // On its edge: from the member's center line to the face the beam's web lies against.
          const toward = facts.bears(q.b.part, G), t = upward ? q.u : q.v, at = Math.abs(toward) > 0 ? t[toward > 0 ? 1 : 0] : t[Math.abs(t[0]) < Math.abs(t[1]) ? 0 : 1];
          if (upward) p.dimH(0, U(at), sg > 0 ? line.up : line.down - 7, V(sg * tip) + sg, Math.abs(at), U(at) < 0 ? -1 : 1);
          else p.dimV(0, V(at), side ? line.right : line.left, (side ? right : left) + (side ? 1 : -1), Math.abs(at), at < 0 ? -1 : 1);
        }
        // The two fillets, at their size.
        if (size) {
          const a = size / n, f = upward ? V(sg * face) : U(sg * face), o = upward ? sg : sg * look, t = flat ? null : upward ? q.u.map(U) : q.v.map(V);
          if (t) for (const [m, away] of [[Math.min(...t), -1], [Math.max(...t), 1]]) p.P(upward ? [[m, f], [m + away * a, f], [m, f + o * a]] : [[f, m], [f, m + away * a], [f + o * a, m]], { ...THIN, closed: true, fill: true });
        }
        // Its mark over it, or under it where the member's flange is just above.
        const under = Math.max(...q.v) < mv && V(mv - (main.profile.tf ?? 0)) - V(Math.max(...q.v)) < 5.5;
        // Beside it on the side away from the center line.
        const leftOf = upward && cu < 0, inside = V(sg * tip) - sg * 4, onTip = upward && !flat && q.holes.some((h) => Math.abs(V(h.c[2]) - inside - 1) < 2) ? (sg > 0 ? V(tip) + 1 : V(-tip) - 3) : inside;
        if (flat && upward) { p.T(q.b.mark, Math.max(...q.u.map(U)) + 3, V(cv), TITLE, { bold: true }); continue; }
        // Lines run down past a plate under the member: the center line, and those that dimension the plates at its sides.
        const falls = upward && sg < 0 ? [0, ...plates.filter((o) => o !== q).flatMap((o) => [...o.u, ...o.holes.map((h) => h.c[1])]).map(U)] : [], wide = textWidth(q.b.mark, TITLE, true);
        const beside = (d, away) => { const x = U(cu) + d * away, [from, to] = range([x, x + d * wide]); return falls.every((l) => l < from - 0.6 || l > to + 0.6) ? { x, d } : null; };
        const spot = upward ? [3, 4.5, 6, 8, 10, 13, 16].flatMap((away) => (leftOf ? [-1, 1] : [1, -1]).map((d) => beside(d, away))).find(Boolean) ?? { x: U(cu) + (leftOf ? -3 : 3), d: leftOf ? -1 : 1 } : null;
        p.T(q.b.mark, spot ? spot.x : (U(sg * face) + U(sg * outs[1])) / 2, upward ? onTip : under ? V(Math.min(...q.v)) - 3.6 : (V(Math.max(...q.v)) > -6 && Math.max(...q.v) < 0 ? 0 : V(Math.max(...q.v))) + 1.6, TITLE, { bold: true, align: spot ? (spot.d < 0 ? "right" : "left") : "center" });
      }
    }));
  }

  const notesView = (title, notes, width) => {
    const p = pen();
    let y = 0;
    p.T(title, 0, y, TITLE, { bold: true });
    notes.forEach((s, i) => wrapText(words(s), TEXT, width - 6, false, textWidth).forEach((line, k) => { y -= 3.9; if (!k) p.T(`${i + 1}.`, 0, y); p.T(line, 5.5, y); }));
    return { items: p.items, box: { ...boxOf(p.items), x1: width } };
  };

  return {
    /** Where an assembly's cuts are taken, marked on its front view before anything else is written there. */
    cuts(S, G, X, Y) {
      const [lo, hi] = G.ext[2];
      for (const g of groupsOf(G.boxes)) {
        const foot = facts.foot(g.boxes[0].part), look = g.at < G.main.length / 2 ? 1 : -1, px = foot ? X(look > 0 ? G.ext[0][0] : G.ext[0][1]) - look * 9 : X(g.at);
        for (const [y, sg] of [[Y(hi) + 2, 1], [Y(lo) - 1, -1]]) {
          const end = y + sg * (sg > 0 ? 4 : 2.6);
          S.P([[px, y], [px, end]], THICK);
          S.P([[px, end], [px + look * 3, end]], THIN);
          S.P([[px + look * 4.6, end], [px + look * 3, end + 0.55], [px + look * 3, end - 0.55]], { ...THIN, closed: true, fill: true });
          // Under the view the letter goes to the first place no dimension's line would run through it: behind the cut, past its arrow, or farther out.
          const wide = textWidth(g.letter, TITLE, true) + 1.4, places = [px - look - (look > 0 ? wide - 0.4 : 0.4), px + look * 5.4 - (look > 0 ? 0.4 : wide - 0.4), ...[1, 2, 3, 4, 5, 6].map((k) => px + look * (5.4 + k * 1.5) - (look > 0 ? 0.4 : wide - 0.4))];
          const struck = (at) => !foot && sg < 0 && [0, G.main.length, ...G.boxes.flatMap((q) => range(q.pts.map((c) => c[0]))), ...G.ext[0]].some((x) => X(x) > at - 0.6 && X(x) < at + wide + 0.6), left = places.find((at) => !struck(at)) ?? places[0];
          S.T(g.letter, left + 0.4, end - (sg > 0 ? 1.4 : 0.2), TITLE, { bold: true });
          S.marks.push({ x0: left, x1: left + wide, y0: end - (sg > 0 ? 2.2 : 1), y1: end + 3.2 });   // no weld's leader through the letter
          S.taken.push({ x0: px - 3.2, x1: px + 5, y0: Math.min(y, end) - 0.6, y1: Math.max(y, end) + 2.4 });
        }
      }
    },
    /** Everything of an assembly's sheet under its two long views. Returns where the free room starts. */
    assembly(S, G, { top, low, right, notes }) {
      const ends = facts.rolled(G.main) ? ["start", "end"] : [], area = { x0: 18, x1: right, y0: low, y1: top, apart: { across: APART.across, down: 5 } };
      const text = notesView("NOTES", notes, 118);
      return shelveAll(S.items, (n) => [...groupsOf(G.boxes).map((g) => cut(G, g, n)), ...ends.flatMap((e) => memberEnd(G.main, e, n) ?? []), text], area, 2);
    },
    /** A member's own sheet under its elevation: its ends, its section and the notes. */
    member(items, part, { top, low, right, notes }) {
      const s = part.profile, section = (n) => view("SECTION", n, (p) => inInches(() => {
        for (const loop of s.loops) p.P(loop.map(([u, v]) => [u / n, v / n]), { ...THICK, closed: true });
        const w = s.width / 2 / n, d = s.depth / 2 / n;
        p.P([[-w - 3, 0], [w + 3, 0]], CENTER); p.P([[0, -d - 3], [0, d + 3]], CENTER);
        p.dimH(-w, w, -d - 8, -d - 1, s.width); p.dimV(-d, d, -w - 7, -w - 1, s.depth);
        // Each kind by its own parts. A catalog's thickness is named as it is, to the sheet's own step.
        if (s.kind === "I") { p.leader([`WEB ${across(s.tw)}`], [s.tw / 2 / n, -d / 3], [w + 4, -d / 3 - 4]); p.leader([`FLANGE ${across(s.tf)}`], [w * 0.7, d], [w + 4, d + 4]); }
        else if (s.kind === "C") { p.leader([`WEB ${thick(s.tw)}`], [-w + s.tw / n, -d / 3], [w + 4, -d / 3 - 4]); p.leader([`FLANGE ${thick(s.tf)}`], [w * 0.7, d], [w + 4, d + 4]); }
        else if (s.kind === "L") p.leader([`LEGS ${thick(s.t)}`], [-w + s.t / n, d / 3], [w + 4, d / 3 + 4]);
        else if (s.kind === "RHS") p.leader([`WALL ${thick(s.t)}`, ...(s.ro ? [`OUTSIDE CORNER R${across(s.ro)}`] : [])], [w, d / 3], [w + 4, d / 3 + 4]);
        else p.leader([`WALL ${thick(s.t)}`], [w * Math.cos(0.5), w * Math.sin(0.5)], [w + 4, w * Math.sin(0.5) + 4]);
        if (s.r && s.kind !== "I" && s.kind !== "RHS") p.leader([`R${across(s.r)}`], s.kind === "L" ? [-w + (s.t + s.r * 0.29) / n, -d + (s.t + s.r * 0.29) / n] : [-w + (s.tw + s.r * 0.29) / n, d - (s.tf + s.r * 0.29) / n], [w + 4, s.kind === "L" ? 0 : d / 3 - 2]);
      }));
      const text = notesView("NOTES", notes, 118);
      return shelveAll(items, (n) => [...["start", "end"].flatMap((e) => memberEnd(part, e, n) ?? []), section(n), text], { x0: 18, x1: right, y0: low, y1: top }, 2);
    },
    /** A plate's own sheet: its face, its edge beside it, its welded edge, its top and its holes. */
    plate(items, part, { top, low, right, notes }) {
      const { length: L } = part, b = part.profile.b, t = part.profile.t, way = facts.lies(part), weld = facts.weldFor(part);
      const face = (n) => view(way?.weld || way?.end ? "PLATE, FACE" : "PLATE", n, (p) => inInches(() => {
        const X = (x) => x / n, Y = (y) => (y + b / 2) / n;
        p.P([[0, 0], [X(L), 0], [X(L), Y(b / 2)], [0, Y(b / 2)]], { ...THICK, closed: true });
        for (const h of part.holes) p.hole([X(h.x), Y(h.y)], h.d / 2 / n);
        const xs = sorted([0, ...part.holes.map((h) => h.x), L]), ys = sorted([-b / 2, ...part.holes.map((h) => h.y), b / 2]);
        const under = xs.length > 2 ? rowH(p.row, { vals: xs, at: X, line: -8, from: -1, ord: "need" }) - 4.5 : -8;
        p.dimH(0, X(L), under, xs.length > 2 ? under + 4 : -1, L);
        const beside = ys.length > 2 ? rowV(p.row, { vals: ys, at: Y, line: X(L) + 9, from: X(L) + 1, ord: "need" }) + 4.5 : X(L) + 9;
        p.dimV(0, Y(b / 2), beside, ys.length > 2 ? beside - 4 : X(L) + 1, b);
        // The edge, from the same heights as the face beside it.
        const e0 = beside + 16, w = t / n, over = Y(b / 2);
        p.P([[e0, 0], [e0 + w, 0], [e0 + w, Y(b / 2)], [e0, Y(b / 2)]], { ...THICK, closed: true });
        for (const y of ys.slice(1, -1)) p.P([[e0 - 2, Y(y)], [e0 + w + 2, Y(y)]], CENTER);
        p.dimH(e0, e0 + w, over + 6, over + 1, t);
        p.T("EDGE", e0 + w / 2, over + 11, TEXT, { align: "center" });
        if (way?.end) {
          // Welded at its end: hatched there, with the length of the weld across the plate.
          const x = way.end > 0 ? X(L) : 0, sg = way.end;
          for (let y = 1; y < over; y += 2.4) p.P([[x, y], [x - sg * 1.5, y - 1]], THIN);
          p.T("WELDED END", x - sg * 5, over / 2, TEXT, { align: "center", bold: true, rot: Math.PI / 2 });
          p.fillet([x, over], sg > 0 ? [X(L) - 7, over + 7] : [7, over + 7], { size: across(weld.size), length: inch(b), both: true, dir: -sg });
        }
        const h = part.holes.reduce((best, q) => (!best || q.x < best.x || (q.x === best.x && q.y > best.y) ? q : best), null), up = way?.weld > 0;
        if (h) { const r = h.d / 2 / n; p.leader(sizesOf(part.holes).map((s) => `${s} HOLE${part.holes.length > 1 ? "S" : ""}`), [X(h.x) - r * 0.7, Y(h.y) + (up ? -1 : 1) * r * 0.7], [-7, way?.end < 0 ? over * 0.9 : over / 2], -1); }   // over the words at a welded end
        if (way?.weld) {
          const y = up ? over : 0, sg = up ? 1 : -1;
          for (let x = 1; x < X(L); x += 2.4) p.P([[x, y], [x - 1, y - sg * 1.5]], THIN);   // hatched where it is welded
          p.T("WELDED EDGE", X(L * 0.36), up ? y - 4.6 : y + 3, TEXT, { align: "center", bold: true });
          p.fillet([0, y], [-8, y - sg * 7], { size: across(weld.size), length: inch(L), both: true, dir: -1 });
        }
        if (way?.top) { const x = way.top > 0 ? X(L) : 0, d = way.top; const y = up ? over - 4.6 : 3; p.T("TOP", x - d * 8.6, y, TEXT, { align: "center", bold: true }); p.P([[x - d * 5, y + 0.8], [x - d * 0.8, y + 0.8]], THIN); p.arrow([x - d * 0.6, y + 0.8], [x - d * 4, y + 0.8]); }
      }));
      return shelveAll(items, (n) => [face(n), notesView("NOTES", notes, 118)], { x0: 18, x1: right, y0: low, y1: top }, 1);
    },
    /** The scale the views placed last came out at. */
    scale: () => last,
    notes: notesView, view, shelve, shelveAll, pen, across, inch, inInches, sorted, rowH, rowV,
  };
}
