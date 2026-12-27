import { paperTextWidth, pointInOutline, segmentSpansInOutline, type PlanGraphic, type Vec2 } from "@permitzip/bim-kernel";

/** The arrow of a mark on a roomy slope, mm, and how far ahead of its text it starts. */
const ARROW_MM = 1200;
const TEXT_GAP_MM = 380;
const HEAD_MM = 220;
const HEAD_HALF_MM = 130;
/** The shortest a cramped arrow is drawn: twice its head. */
const SHORTEST_ARROW_MM = 2 * HEAD_MM;
/** Clear space round a mark that had to give way, mm on paper. */
const CLEAR_PAPER_MM = 1;
/** Places tried across a slope, each way. */
const GRID = 9;

export interface SlopeMark {
  readonly text: string;
  /** Text height on paper, mm. */
  readonly heightMm: number;
  /** Where the text goes when it is clear there: the middle of its baseline. */
  readonly at: Vec2;
  /** The way the slope rises. */
  readonly directionDeg: number;
  /** The arrow asked for; a cramped slope takes a shorter one. Absent: 1200 mm. */
  readonly arrowMm?: number;
  /** What to keep when nothing fits: the text and arrow as asked, or the text alone. */
  readonly cramped: "as asked" | "text only";
}

interface Placed {
  readonly text: Vec2;
  readonly tail: Vec2;
  readonly arrowMm: number;
}

/** The corners of a mark's text and of its arrow, grown by `gap`. */
interface Shapes {
  readonly text: readonly Vec2[];
  readonly arrow: readonly Vec2[];
}

/** Whether two convex shapes overlap: one's edge runs through the other, or one holds the other. */
function overlap(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  return b.some((p, i) => pointInOutline(p, a) || segmentSpansInOutline(a, p, b[(i + 1) % b.length] ?? p).length > 0) || a.some((p) => pointInOutline(p, b));
}

/** Whether a shape lies on the slope, clear of its edges and of what covers it. */
function onSlope(shape: readonly Vec2[], outline: readonly Vec2[], covered: readonly (readonly Vec2[])[]): boolean {
  const crossed = outline.some((p, i) => segmentSpansInOutline(shape, p, outline[(i + 1) % outline.length] ?? p).length > 0);
  return !crossed && shape.every((p) => pointInOutline(p, outline)) && !covered.some((ring) => overlap(shape, ring));
}

/**
 * A roof slope's mark on a plan: its pitch, and an arrow pointing up the slope. The mark sits on the slope it
 * describes, clear of the slope's edges (eaves, ridge, hips and valleys), of what is `covered` (openings, and roofs
 * above it), and of itself.
 *
 * A mark that is clear where it was asked for stays there. One that isn't gives way as little as it can: first the
 * arrow moves or shortens with the text where it is, then the whole mark moves to the nearest place it fits.
 */
export function slopeMark(mark: SlopeMark, outline: readonly Vec2[], covered: readonly (readonly Vec2[])[], scale: number): PlanGraphic[] {
  const angle = (mark.directionDeg * Math.PI) / 180;
  const up = { x: Math.cos(angle), y: Math.sin(angle) };
  const across = { x: -up.y, y: up.x };
  const along = (p: Vec2, mm: number, side = 0): Vec2 => ({ x: p.x + up.x * mm + across.x * side, y: p.y + up.y * mm + across.y * side });
  const halfText = (paperTextWidth(mark.text, mark.heightMm) * scale) / 2;
  const tall = mark.heightMm * scale;
  const arrowMm = mark.arrowMm ?? ARROW_MM;
  const clear = CLEAR_PAPER_MM * scale;

  const textBox = (t: Vec2, gap: number): Vec2[] => [
    { x: t.x - halfText - gap, y: t.y - gap },
    { x: t.x + halfText + gap, y: t.y - gap },
    { x: t.x + halfText + gap, y: t.y + tall + gap },
    { x: t.x - halfText - gap, y: t.y + tall + gap },
  ];
  const shapes = (p: Placed, gap: number): Shapes => {
    const half = HEAD_HALF_MM + gap;
    return {
      text: textBox(p.text, gap),
      arrow: gap === 0
        ? [p.tail, along(p.tail, p.arrowMm - HEAD_MM, -half), along(p.tail, p.arrowMm), along(p.tail, p.arrowMm - HEAD_MM, half)]
        : [along(p.tail, -gap, -half), along(p.tail, p.arrowMm + gap, -half), along(p.tail, p.arrowMm + gap, half), along(p.tail, -gap, half)],
    };
  };
  const fits = (p: Placed, gap: number): boolean => {
    const s = shapes(p, gap);
    return onSlope(s.text, outline, covered) && onSlope(s.arrow, outline, covered) && !overlap(textBox(p.text, 0), s.arrow);
  };
  const draw = (p: Placed): PlanGraphic[] => {
    const tip = along(p.tail, p.arrowMm);
    return [
      { form: "line", a: p.tail, b: tip, pen: "thin" },
      { form: "line", a: along(tip, -HEAD_MM, HEAD_HALF_MM), b: tip, pen: "thin" },
      { form: "line", a: along(tip, -HEAD_MM, -HEAD_HALF_MM), b: tip, pen: "thin" },
      words(p.text),
    ];
  };
  const words = (at: Vec2): PlanGraphic => ({ form: "text", at, text: mark.text, heightMm: mark.heightMm, rotationDeg: 0, anchor: "middle" });

  const asked: Placed = { text: mark.at, tail: along(mark.at, TEXT_GAP_MM), arrowMm };
  if (fits(asked, 0)) return draw(asked);

  const lengths = [1, 0.75, 0.5].map((part) => part * arrowMm).filter((mm) => mm === arrowMm || mm >= SHORTEST_ARROW_MM);
  /** The arrow ahead of the text, then beside it, with the text at `at`. */
  const layouts = (at: Vec2, mm: number): Placed[] => {
    // Far enough ahead that the arrow starts past the text, whichever way it points.
    const ahead = Math.max(TEXT_GAP_MM, halfText * Math.abs(up.x) + tall * Math.max(0, up.y) + 2 * clear);
    const middle = { x: at.x, y: at.y + tall / 2 };
    const beside = halfText * Math.abs(across.x) + (tall / 2) * Math.abs(across.y) + HEAD_HALF_MM + 1.01 * clear;
    return [{ text: at, tail: along(at, ahead), arrowMm: mm }, ...[beside, -beside].map((side) => ({ text: at, tail: along(middle, -mm / 2, side), arrowMm: mm }))];
  };

  for (const mm of lengths) for (const p of layouts(mark.at, mm)) if (fits(p, clear)) return draw(p);
  if (mark.cramped === "text only" && onSlope(textBox(mark.at, 0), outline, covered)) return [words(mark.at)];

  const xs = outline.map((p) => p.x), ys = outline.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const step = (from: number, to: number, i: number) => from + ((to - from) * (i + 1)) / (GRID + 1);
  const places = Array.from({ length: GRID * GRID }, (_, i) => ({ x: step(x0, x1, i % GRID), y: step(y0, y1, Math.floor(i / GRID)) }))
    .sort((a, b) => Math.hypot(a.x - mark.at.x, a.y - mark.at.y) - Math.hypot(b.x - mark.at.x, b.y - mark.at.y));
  const middleOf = (from: readonly Vec2[], axis: "x" | "y") => (Math.min(...from.map((p) => p[axis])) + Math.max(...from.map((p) => p[axis]))) / 2;
  for (const mm of lengths) for (const p of layouts(mark.at, mm)) {
    const s = shapes(p, clear);
    const all = [...s.text, ...s.arrow];
    const middle = { x: middleOf(all, "x"), y: middleOf(all, "y") };
    for (const to of places) {
      const move = (q: Vec2): Vec2 => ({ x: q.x + to.x - middle.x, y: q.y + to.y - middle.y });
      const moved = { ...p, text: move(p.text), tail: move(p.tail) };
      if (fits(moved, clear)) return draw(moved);
    }
  }
  return mark.cramped === "text only" ? [words(mark.at)] : draw(asked);
}
