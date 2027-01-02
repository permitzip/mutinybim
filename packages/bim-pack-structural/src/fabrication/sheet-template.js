// SPDX-License-Identifier: Apache-2.0
/**
 * The one sheet every fabrication drawing is made on. A column down the right side is kept for it: the bill of materials
 * at the top right, the title block at the bottom right with the revisions over it, and open room between them. The
 * views, dimensions and notes have the rest of the sheet, and nothing of theirs comes into the column. No drawing kind
 * has a layout of its own here. Paper millimeters, from the lower left corner. `sheet-template.d.ts` types it.
 */

const EDGE = 10, HEAVY = 0.5, RULE = 0.35, FINE = 0.18, PAD = 1.4;
/** Letter sizes. The smallest has capitals 1.4 mm high, half of the least height used on a full size 22 x 34 sheet. */
const TEXT = 2.2, NAME = 2.2, ROW = 4.4;

/** Bigger paper is a bigger sheet, and its words grow with it. The biggest are laid out small and printed larger, so they need nothing here. */
const sizeFor = (width) => (width > 700 ? 1.4 : width > 540 ? 1.15 : 1);
/** The width kept for the column on paper this wide. */
export const columnWidth = (width) => Math.round(112 * sizeFor(width));
/** Where the drawing ends and the column begins. */
export const columnStart = (width) => width - columnWidth(width) - EDGE;

const APPROVAL = { drawn: "NOT STATED", checked: "NOT CHECKED", approved: "NOT APPROVED" };

/**
 * The column's drawing for one sheet, as many pages as its bill needs. The first page goes with the views; the others
 * hold the rest of the bill, each with the same title block.
 */
export function templatePages({ width, height, title, status, revisions, bill }, { textWidth, wrapText }) {
  const f = sizeFor(width), x0 = columnStart(width), x1 = width - EDGE, foot = EDGE, head = height - EDGE, pages = [];
  const line = (a, b, w = FINE) => ({ k: "path", pts: [a, b], w });
  const words = (s, x, y, h, o = {}) => ({ k: "text", s, x, y, h: h * f, bold: o.bold === true, align: o.align ?? "left", rot: 0 });
  const fitted = (s, x, y, room, h, o = {}) => { let k = h; while (k > 1.6 && textWidth(s, k * f, o.bold) > room) k -= 0.05; return words(s, x, y, k, o); };
  const pad = PAD * f;

  /** From the foot up: the numbers, the dates and names, the title, the status, then the revisions. Returns how high they reach. */
  const titleBlock = (page, of) => {
    const out = [], cellRow = (y, high, cells) => {
      const total = cells.reduce((n, c) => n + c.wide, 0);
      let x = x0;
      for (const [i, c] of cells.entries()) {
        const w = ((x1 - x0) * c.wide) / total;
        if (i) out.push(line([x, y], [x, y + high]));
        out.push(words(c.name, x + pad, y + high - 2.3 * f, NAME), fitted(c.value, x + pad, y + (high > 8 * f ? 2 : 1.5) * f, w - 2 * pad, c.big ?? TEXT + 0.2, { bold: c.bold }));
        x += w;
      }
      out.push(line([x0, y + high], [x1, y + high]));
      return y + high;
    };
    const cell = (name, value, wide, more = {}) => ({ name, value: value || "NOT STATED", wide, ...more }), low = 7.4 * f;
    let y = cellRow(foot, 11.5 * f, [cell("DRAWING NO.", title.number, 5, { big: 5, bold: true }), cell("REV", title.revision || "-", 1.6, { big: 5, bold: true }), cell("SHEET", `${page} OF ${of}`, 2.4, { big: 2.6 })]);
    y = cellRow(y, low, [cell("DATE", title.date, 3), cell("SCALE", title.scale, 4), cell("PAPER", title.paper, 2)]);
    y = cellRow(y, low, [cell("DRAWN BY", title.drawnBy || APPROVAL.drawn, 3), cell("CHECKED BY", APPROVAL.checked, 3), cell("APPROVED BY", APPROVAL.approved, 3)]);
    y = cellRow(y, low, [cell("MODEL", title.model, 6), cell("MODEL REV", title.modelRevision, 3)]);
    y = cellRow(y, low, [cell("PROJECT", title.project, 6), cell("JOB NO.", title.job, 3)]);
    const names = wrapText(title.title, 3.6 * f, x1 - x0 - 2 * pad, true, textWidth);
    out.push(words(title.kind.toUpperCase(), x0 + pad, y + 1.6 * f, TEXT));
    names.forEach((s, i) => out.push(words(s, x0 + pad, y + (5.4 + 4.8 * (names.length - 1 - i)) * f, 3.6, { bold: true })));
    y += (10.2 + 4.8 * (names.length - 1)) * f;
    out.push(line([x0, y], [x1, y], RULE));
    // What the sheet may not be used for stands over its title, where it is read first.
    const under = [...wrapText(status.note, NAME * f, x1 - x0 - 2 * pad, false, textWidth).map((s) => [s, false]), ...status.gaps.flatMap((g) => wrapText(g, NAME * f, x1 - x0 - 2 * pad, true, textWidth).map((s) => [s, true]))];
    out.push(words(status.label, (x0 + x1) / 2, y + (3 + 3 * under.length) * f, 5.2, { bold: true, align: "center" }));
    [...under].reverse().forEach(([s, bold], i) => out.push(words(s, (x0 + x1) / 2, y + (1.6 + 3 * i) * f, NAME, { bold, align: "center" })));
    y += (9.2 + 3 * under.length) * f;
    out.push(line([x0, y], [x1, y], RULE));
    if (revisions.length) {
      const at = [x0, x0 + 10 * f, x0 + 29 * f], shown = revisions.slice(-6), high = 4.1 * f, from = y;
      for (const [i, r] of [...shown].entries()) [r.rev, r.date, r.note].forEach((s, k) => out.push(fitted(s, at[k] + pad, y + high * i + 1.2 * f, (at[k + 1] ?? x1) - at[k] - 2 * pad, 2, { bold: k === 0 && i === shown.length - 1 })));
      ["REV", "DATE", "DESCRIPTION"].forEach((s, k) => out.push(words(s, at[k] + pad, y + high * shown.length + 1.2 * f, NAME, { bold: true })));
      for (let i = 1; i <= shown.length + 1; i++) out.push(line([x0, y + high * i], [x1, y + high * i]));
      y += high * (shown.length + 1);
      for (const x of at.slice(1)) out.push(line([x, from], [x, y]));
    }
    return { items: out, top: y };
  };

  // How high the title block reaches is the same on every page.
  const block = titleBlock(1, 1).top, stamp = width > 500 ? 24 * f : 0, reach = block + stamp, floor = reach + 4 * f, first = { x: x0, w: x1 - x0, top: head, floor };
  /** The pages after the first have the whole sheet for the bill: the column, then the room to its left. */
  const wide = Math.floor((x0 - EDGE - 4) / (x1 - x0 + 4)), more = [first, ...Array.from({ length: wide }, (_, i) => ({ x: x0 - (i + 1) * (x1 - x0 + 4), w: x1 - x0, top: head - 4, floor: foot + 6 }))];
  const banner = (box, on) => [
    fitted(`BILL OF MATERIALS${on ? ", CONTINUED" : ""}`, box.x + box.w / 2, box.top - 5.2 * f, box.w - 2 * pad, 3.6, { bold: true, align: "center" }), line([box.x, box.top - 7.4 * f], [box.x + box.w, box.top - 7.4 * f], RULE),
    ...(box === first ? [] : [line([box.x, box.top], [box.x + box.w, box.top], RULE)]),
  ];
  const slots = (function* () { yield { box: first, page: 0 }; for (let page = 1; ; page++) for (const box of more) yield { box, page }; })();
  let items, slot, y;
  const open = () => {
    slot = slots.next().value;
    const on = slot.page > 0;
    while (pages.length <= slot.page) pages.push([]);
    items = pages[slot.page];
    items.push(...banner(slot.box, on));
    y = slot.box.top - 7.4 * f;
  };
  const room = (h) => y - h >= slot.box.floor;
  open();
  for (const s of bill.sections) {
    const cells = [s.head, ...s.rows, ...(s.total ? [s.total] : [])], last = s.head.length - 1, grow = Math.max(0, s.align.indexOf("grow"));
    const need = s.head.map((_, c) => Math.max(...cells.map((r, i) => textWidth(s.total && i === cells.length - 1 && c === 0 ? "" : r[c] ?? "", (i === 0 ? NAME : TEXT) * f, i === 0 || (!!s.total && i === cells.length - 1)))) + 2 * pad);
    // The description takes what the other columns leave, and turns onto another line where that is too little.
    const spare = first.w - need.reduce((a, b) => a + b, 0), wide = need.map((w, c) => (c === grow ? Math.max(14 * f, w + spare) : w)), k = Math.min(1, first.w / wide.reduce((a, b) => a + b, 0)), at = wide.map((_, c) => wide.slice(0, c).reduce((a, b) => a + b, 0) * k);
    const put = (row, h, bold, high) => row.forEach((v, c) => {
      if (!v) return;
      const right = s.align[c] === "right", x = slot.box.x + at[c], w = wide[c] * k, over = bold && c === 0 && row.slice(1, last).every((q) => !q);
      (c === grow && !over ? wrapText(v, h * f, w - 2 * pad, bold, textWidth) : [v]).forEach((t, i) => items.push(fitted(t, right ? x + w - pad : x + pad, y - (i + 1) * high + 1.25 * f, (over ? at[last] * k : w) - 2 * pad + 0.01, h, { bold, align: right ? "right" : "left" })));
    });
    const lines = (row) => Math.max(1, wrapText(row[grow] ?? "", TEXT * f, wide[grow] * k - 2 * pad, false, textWidth).length);
    let from = 0;
    const headed = (again) => {
      const title = `${s.title}${again ? ", CONTINUED" : ""}`;
      items.push(fitted(title, slot.box.x + pad, y - 3.3 * f, slot.box.w - 2 * pad, 2.1, { bold: true })); y -= 4.6 * f;
      items.push(line([slot.box.x, y], [slot.box.x + slot.box.w, y]));
      from = y;
      put(s.head, NAME, true, 3.8 * f); y -= 3.8 * f;
      items.push(line([slot.box.x, y], [slot.box.x + slot.box.w, y], RULE));
    };
    const closed = () => { for (const a of at.slice(1)) items.push(line([slot.box.x + a, from], [slot.box.x + a, y])); };
    const high = ROW * f;
    if (!room(4.6 * f + 3.8 * f + high * lines(s.rows[0] ?? []))) open();
    headed(false);
    for (const [i, row] of s.rows.entries()) {
      const h = high * lines(row), keep = i === s.rows.length - 1 && s.total ? high : 0;
      if (!room(h + keep)) { closed(); open(); headed(true); }
      put(row, TEXT, false, high); y -= h;
      items.push(line([slot.box.x, y], [slot.box.x + slot.box.w, y]));
    }
    closed();
    if (s.total) { put(s.total, TEXT, true, high); y -= high; items.push(line([slot.box.x, y], [slot.box.x + slot.box.w, y], RULE)); }
    y -= 1.2 * f;
    for (const n of (s.notes ?? []).flatMap((q) => wrapText(q, NAME * f, first.w - 2 * pad, false, textWidth))) { if (!room(3 * f)) open(); items.push(words(n, slot.box.x + pad, y - 2.2 * f, NAME)); y -= 3 * f; }
    y -= 1.6 * f;
  }
  const frame = [[EDGE, EDGE], [x0, EDGE], [x0, head], [EDGE, head]];
  return pages.map((bill, i) => [
    ...(i ? [{ k: "path", pts: frame, w: HEAVY, closed: true }] : []),
    { k: "path", pts: [[x0, foot], [x1, foot], [x1, head], [x0, head]], w: HEAVY, closed: true },
    ...titleBlock(i + 1, pages.length).items, ...bill,
    // On large paper there is room kept for the stamps of whoever reviews or releases the drawing. It is left empty here.
    ...(stamp ? [line([x0, reach], [x1, reach], RULE), words("REVIEW AND SHOP STAMPS", x0 + pad, reach - 3 * f, NAME, { bold: true })] : []),
  ]);
}
