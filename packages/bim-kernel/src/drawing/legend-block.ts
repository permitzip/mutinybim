import type { LegendTableSpec } from "../blocks/table-spec";
import type { RenderedBlock } from "../blocks/types";
import { activeCategoryRegistry, viewCategoryOfPartCategory } from "../categories/registry";
import { disciplineCovers } from "../disciplines/registry";
import type { DrawingItem } from "../documents";
import { PART_CATEGORY_CLASSES } from "../registry/builtin";
import { activeClassRegistry } from "../registry/index";
import { systemLineCode, systemStyle, type SystemStyle } from "../routing/system-graphics";
import type { MepSystem } from "../routing/types";
import { activeServiceRegistry, serviceById } from "../services/registry";
import { DEFAULT_SETTINGS, asRevision, type BimElement, type ElementId, type ModelState, type PartInstance, type Vec2 } from "../types";
import { arcPolyline, resolvePartPlan } from "./part-outline";
import type { Pen, Primitive } from "./sheet";

type PartTypeElement = Extract<BimElement, { kind: "part_type" }>;

/**
 * Live model-driven two-column Legend block (discipline-neutral).
 *
 * - Left column (`SYSTEM LINE LEGEND`): active routed systems matching the
 *   requested discipline (with >= 1 placed `run_segment`), drawn with each
 *   system's exact live line pattern, colour, weight, inline service code,
 *   and name — matching floor plans 1-to-1.
 * - Right column (`SYMBOL LEGEND`): placed part instances matching the
 *   requested discipline, deduplicated by `typeId`, drawn with each type's
 *   actual 2D plan `symbol` geometry (or plan outline fallback) scaled cleanly
 *   into its legend cell, plus type description and live instance count.
 */

export interface LegendSystemEntry {
  readonly systemId: ElementId;
  readonly name: string;
  readonly serviceLabel: string;
  readonly style: SystemStyle;
  readonly lineCode: string | undefined;
  readonly segmentCount: number;
}

export interface LegendPartEntry {
  readonly typeId: ElementId;
  readonly typeMark: string;
  readonly typeName: string;
  readonly family: string;
  readonly count: number;
  readonly samplePart: PartInstance;
  readonly partType: PartTypeElement;
}

export interface LegendSnapshotData {
  readonly systems: readonly LegendSystemEntry[];
  readonly parts: readonly LegendPartEntry[];
  readonly dependsOn: readonly ElementId[];
}

function matchesDiscipline(filter: string | undefined, candidate: string | undefined): boolean {
  if (!filter) return true;
  if (!candidate) return false;
  if (filter.toLowerCase() === candidate.toLowerCase()) return true;
  return disciplineCovers(filter, candidate);
}

function systemDiscipline(_elements: Readonly<Record<string, BimElement>>, sys: MepSystem, segmentDisciplines: ReadonlyMap<string, string>): string | undefined {
  const svcDisc = serviceById(sys.systemKind, activeServiceRegistry())?.discipline;
  if (svcDisc && svcDisc !== "general") return svcDisc;
  const own = sys.partition?.discipline;
  if (own && own !== "general") return own;
  return segmentDisciplines.get(sys.id) ?? svcDisc ?? own;
}

function partDiscipline(part: PartInstance, partType: PartTypeElement): string | undefined {
  if (part.classId) {
    const instClsDisc = activeClassRegistry().getClass(part.classId)?.discipline;
    if (instClsDisc && instClsDisc !== "general") return instClsDisc;
  }
  const own = part.partition?.discipline;
  if (own && own !== "general") return own;
  const clsId = PART_CATEGORY_CLASSES[partType.definition.category];
  if (clsId) {
    const clsDisc = activeClassRegistry().getClass(clsId)?.discipline;
    if (clsDisc && clsDisc !== "general") return clsDisc;
  }
  const viewCat = viewCategoryOfPartCategory(partType.definition.category);
  const catDisc = activeCategoryRegistry().get(viewCat)?.discipline;
  if (catDisc && catDisc !== "general") return catDisc;
  return own;
}

/** Collects live active routed systems and placed part types matching `spec`. */
export function collectLegendData(model: Pick<ModelState, "elements">, spec: LegendTableSpec): LegendSnapshotData {
  const elements = model.elements;
  const includeSystems = spec.includeSystems !== false;
  const includeParts = spec.includeParts !== false;
  const deps = new Set<ElementId>();

  const segCountBySystem = new Map<string, number>();
  const segDiscBySystem = new Map<string, string>();
  const segIdsBySystem = new Map<string, ElementId[]>();

  if (includeSystems) {
    for (const el of Object.values(elements)) {
      if (el.kind !== "run_segment") continue;
      segCountBySystem.set(el.systemId, (segCountBySystem.get(el.systemId) ?? 0) + 1);
      const list = segIdsBySystem.get(el.systemId) ?? [];
      list.push(el.id);
      segIdsBySystem.set(el.systemId, list);
      if (!segDiscBySystem.has(el.systemId) && el.partition?.discipline && el.partition.discipline !== "general") {
        segDiscBySystem.set(el.systemId, el.partition.discipline);
      }
    }
  }

  const systems: LegendSystemEntry[] = [];
  if (includeSystems) {
    const svcReg = activeServiceRegistry();
    for (const el of Object.values(elements)) {
      if (el.kind !== "mep_system") continue;
      const segCount = segCountBySystem.get(el.id) ?? 0;
      if (segCount < 1) continue;
      const disc = systemDiscipline(elements, el, segDiscBySystem);
      if (!matchesDiscipline(spec.discipline, disc)) continue;
      const style = systemStyle(el);
      const lineCode = systemLineCode(elements, el.id);
      const serviceLabel = serviceById(el.systemKind, svcReg)?.label ?? el.name;
      systems.push({
        systemId: el.id,
        name: el.name,
        serviceLabel,
        style,
        lineCode,
        segmentCount: segCount,
      });
      deps.add(el.id);
      for (const sid of segIdsBySystem.get(el.id) ?? []) deps.add(sid);
    }
    systems.sort((a, b) => a.name.localeCompare(b.name) || a.systemId.localeCompare(b.systemId));
  }

  const partsByType = new Map<ElementId, { partType: PartTypeElement; samplePart: PartInstance; count: number }>();
  if (includeParts) {
    for (const el of Object.values(elements)) {
      if (el.kind !== "part" || el.planned !== undefined) continue;
      const pt = elements[el.typeId];
      if (!pt || pt.kind !== "part_type") continue;
      const disc = partDiscipline(el, pt);
      if (!matchesDiscipline(spec.discipline, disc)) continue;
      const existing = partsByType.get(el.typeId);
      if (existing) {
        existing.count += 1;
      } else {
        partsByType.set(el.typeId, { partType: pt, samplePart: el, count: 1 });
      }
      deps.add(el.id);
      deps.add(pt.id);
    }
  }

  const parts: LegendPartEntry[] = Array.from(partsByType.values())
    .map(({ partType, samplePart, count }) => {
      const def = partType.definition as {
        readonly familyName?: string;
        readonly family?: string;
        readonly typeName?: string;
        readonly typeMark?: string;
        readonly typeValues?: Readonly<Record<string, unknown>>;
      };
      const family = (def.familyName ?? def.family ?? "").trim();
      const rawTypeMark =
        typeof def.typeMark === "string"
          ? def.typeMark
          : typeof def.typeValues?.type_mark === "string"
            ? def.typeValues.type_mark
            : "";
      const typeMark = rawTypeMark.trim();
      const rawTypeName = (def.typeName ?? "").trim();
      const typeName =
        family && rawTypeName && !rawTypeName.toLowerCase().includes(family.toLowerCase())
          ? `${family} — ${rawTypeName}`
          : rawTypeName || family || partType.id;
      return {
        typeId: partType.id,
        typeMark,
        typeName,
        family,
        count,
        samplePart,
        partType,
      };
    })
    .sort((a, b) => a.family.localeCompare(b.family) || a.typeMark.localeCompare(b.typeMark) || a.typeName.localeCompare(b.typeName) || a.typeId.localeCompare(b.typeId));

  return { systems, parts, dependsOn: [...deps].sort() };
}

/** Deterministic text summary of a live legend block (for issue hashing, freeze, and change-tracking). */
export function renderLegendTable(model: Pick<ModelState, "elements">, spec: LegendTableSpec): RenderedBlock {
  const data = collectLegendData(model, spec);
  const lines: string[] = [];
  if (spec.includeSystems !== false) {
    lines.push("SYSTEM LINE LEGEND");
    if (data.systems.length === 0) {
      lines.push("No active routed systems.");
    } else {
      for (const s of data.systems) {
        const code = s.lineCode ? `[${s.lineCode}] ` : "";
        const weight = s.style.weight ? `, ${s.style.weight}` : "";
        lines.push(`${code}${s.name} (${s.style.pattern}, ${s.style.colour}${weight})`);
      }
    }
  }
  if (spec.includeParts !== false) {
    lines.push("SYMBOL LEGEND");
    if (data.parts.length === 0) {
      lines.push("No placed symbols.");
    } else {
      for (const p of data.parts) {
        const markPrefix = p.typeMark ? `${p.typeMark} — ` : "";
        lines.push(`${markPrefix}${p.typeName} (Qty ${p.count})`);
      }
    }
  }
  return { text: lines.join("\n"), unresolved: [], dependsOn: data.dependsOn };
}

function wrapLegendText(text: string, widthMm: number, textSizeMm: number): string[] {
  const clean = text.trim();
  if (!clean) return [""];
  const charW = textSizeMm * 0.56;
  const maxChars = Math.max(6, Math.floor(widthMm / charW));
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur = `${cur} ${w}`;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 2);
}

/**
 * Projects a part type's real 2D plan `symbol` geometry (or plan outline fallback)
 * centered and proportionally fit inside a paper-mm legend cell.
 */
function renderPartSymbolInCell(
  model: ModelState,
  entry: LegendPartEntry,
  cellCenter: Vec2,
  cellW: number,
  cellH: number,
  prims: Primitive[],
  owner: { readonly noteId?: string },
): void {
  const normalizedPart: PartInstance = {
    ...entry.samplePart,
    position: { x: 0, y: 0 },
    rotationDeg: 0,
  };
  const resolved = resolvePartPlan(model, normalizedPart, null, "medium", 48, 1);
  if (!resolved) return;

  type LocalPrim =
    | { readonly kind: "line"; readonly a: Vec2; readonly b: Vec2; readonly pen: Pen }
    | { readonly kind: "circle"; readonly c: Vec2; readonly r: number; readonly pen: Pen; readonly fill?: "mask" | "solid" }
    | { readonly kind: "poly"; readonly pts: readonly Vec2[]; readonly closed: boolean; readonly pen: Pen; readonly fill?: "mask" | "solid" }
    | { readonly kind: "text"; readonly at: Vec2; readonly text: string; readonly anchor: "start" | "middle" | "end" };

  const local: LocalPrim[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (p: Vec2) => {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  };

  if (resolved.symbols.length > 0) {
    for (const s of resolved.symbols) {
      switch (s.kind) {
        case "rect": {
          const hx = s.size.x / 2;
          const hy = s.size.y / 2;
          const pts: Vec2[] = [
            { x: s.center.x - hx, y: s.center.y - hy },
            { x: s.center.x + hx, y: s.center.y - hy },
            { x: s.center.x + hx, y: s.center.y + hy },
            { x: s.center.x - hx, y: s.center.y + hy },
          ];
          pts.forEach(grow);
          local.push({ kind: "poly", pts, closed: true, pen: s.pen ?? "medium", ...(s.fill ? { fill: s.fill } : {}) });
          break;
        }
        case "circle": {
          grow({ x: s.center.x - s.radius, y: s.center.y - s.radius });
          grow({ x: s.center.x + s.radius, y: s.center.y + s.radius });
          local.push({ kind: "circle", c: s.center, r: s.radius, pen: s.pen ?? "medium", ...(s.fill ? { fill: s.fill } : {}) });
          break;
        }
        case "arc": {
          const pts = arcPolyline(s.center, s.radius, s.startDeg, s.sweepDeg);
          pts.forEach(grow);
          local.push({ kind: "poly", pts, closed: false, pen: s.pen ?? "medium" });
          break;
        }
        case "line": {
          grow(s.from);
          grow(s.to);
          local.push({ kind: "line", a: s.from, b: s.to, pen: s.pen ?? "thin" });
          break;
        }
        case "polyline": {
          s.points.forEach(grow);
          local.push({ kind: "poly", pts: s.points, closed: s.closed === true, pen: s.pen ?? "medium", ...(s.fill ? { fill: s.fill } : {}) });
          break;
        }
        case "text": {
          grow(s.at);
          local.push({ kind: "text", at: s.at, text: s.text, anchor: s.anchor ?? "middle" });
          break;
        }
      }
    }
  } else if (resolved.bodyOutline.length > 0) {
    for (const o of resolved.bodyOutline) {
      if (o.kind === "circle") {
        grow({ x: o.c.x - o.r, y: o.c.y - o.r });
        grow({ x: o.c.x + o.r, y: o.c.y + o.r });
        local.push({ kind: "circle", c: o.c, r: o.r, pen: "medium" });
      } else {
        grow(o.a);
        grow(o.b);
        local.push({ kind: "line", a: o.a, b: o.b, pen: "medium" });
      }
    }
  }

  if (local.length === 0 || !Number.isFinite(minX)) {
    // Minimal fallback outline when a type defines neither symbol nor body geometry
    const hw = Math.min(3.5, cellW * 0.28);
    const hh = Math.min(2.5, cellH * 0.28);
    prims.push({ kind: "rect", at: { x: cellCenter.x - hw, y: cellCenter.y - hh }, size: { x: hw * 2, y: hh * 2 }, pen: "thin", ...owner });
    return;
  }

  const spanX = Math.max(1e-3, maxX - minX);
  const spanY = Math.max(1e-3, maxY - minY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const availW = Math.max(4, cellW - 2.4);
  const availH = Math.max(4, cellH - 2.0);
  const scaleK = Math.min(availW / spanX, availH / spanY);
  const mapPt = (p: Vec2): Vec2 => ({
    x: Math.round((cellCenter.x + (p.x - cx) * scaleK) * 100) / 100,
    y: Math.round((cellCenter.y - (p.y - cy) * scaleK) * 100) / 100,
  });

  const ringPts = (c: Vec2, r: number): Vec2[] => {
    const out: Vec2[] = [];
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2;
      out.push({ x: c.x + r * Math.cos(ang), y: c.y + r * Math.sin(ang) });
    }
    return out;
  };

  // Pass 1: mask fills, then solid fills
  for (const passFill of ["mask", "solid"] as const) {
    const grey = passFill === "mask" ? 1 : 0;
    for (const lp of local) {
      if (lp.kind === "poly" && lp.closed && lp.fill === passFill && lp.pts.length >= 3) {
        prims.push({ kind: "fill", points: lp.pts.map(mapPt), grey, ...owner });
      } else if (lp.kind === "circle" && lp.fill === passFill) {
        const mc = mapPt(lp.c);
        const mr = Math.max(0.3, lp.r * scaleK);
        prims.push({ kind: "fill", points: ringPts(mc, mr), grey, ...owner });
      }
    }
  }

  // Pass 2: strokes and embedded symbol glyphs
  const legendPen = (p: Pen): Pen => (p === "heavy" || p === "wide" ? "medium" : p);
  for (const lp of local) {
    switch (lp.kind) {
      case "line":
        prims.push({ kind: "line", a: mapPt(lp.a), b: mapPt(lp.b), pen: legendPen(lp.pen), ...owner });
        break;
      case "circle": {
        const mc = mapPt(lp.c);
        const mr = Math.max(0.35, Math.round(lp.r * scaleK * 100) / 100);
        prims.push({ kind: "circle", at: mc, r: mr, pen: legendPen(lp.pen), ...owner });
        break;
      }
      case "poly": {
        const pts = lp.pts.map(mapPt);
        const pen = legendPen(lp.pen);
        for (let i = 0; i + 1 < pts.length; i++) {
          prims.push({ kind: "line", a: pts[i]!, b: pts[i + 1]!, pen, ...owner });
        }
        if (lp.closed && pts.length > 2) {
          prims.push({ kind: "line", a: pts[pts.length - 1]!, b: pts[0]!, pen, ...owner });
        }
        break;
      }
      case "text": {
        prims.push({
          kind: "text",
          at: mapPt(lp.at),
          text: lp.text,
          size: 1.5,
          anchor: lp.anchor,
          vAlign: "middle",
          bold: true,
          ...owner,
        });
        break;
      }
    }
  }
}

export interface LegendRenderOptions {
  /** Requested total legend width in paper mm (defaults to 340 mm for two columns, 175 mm for single column). */
  readonly widthMm?: number;
  /** Base body cap height in paper mm (default 1.9 mm). */
  readonly textSizeMm?: number;
  /** Right boundary of the sheet drawing area in paper mm. */
  readonly maxRightXMm?: number;
}

/**
 * Renders a live `LegendTableSpec` field block directly into crisp two-column
 * vector primitives (`SYSTEM LINE LEGEND` on the left, `SYMBOL LEGEND` on the
 * right) with exact live system line graphics and real 2D part plan symbols.
 */
export function renderLegendBlockPrimitives(
  model: Pick<ModelState, "elements"> & Partial<Pick<ModelState, "modelId" | "revision" | "connections" | "settings">>,
  item: DrawingItem,
  spec: LegendTableSpec,
  opts: LegendRenderOptions = {},
): { readonly primitives: Primitive[]; readonly widthMm: number; readonly heightMm: number } {
  const origin = item.points[0] ?? { x: 25, y: 25 };
  const showSystems = spec.includeSystems !== false;
  const showParts = spec.includeParts !== false;
  const twoCol = showSystems && showParts;
  const defaultWidth = twoCol ? 340 : 175;
  const requestedWidth = opts.widthMm ?? item.note?.box.width ?? defaultWidth;
  const maxAllowed = opts.maxRightXMm !== undefined ? Math.max(twoCol ? 200 : 100, opts.maxRightXMm - origin.x) : requestedWidth;
  const widthMm = Math.round(Math.min(requestedWidth, maxAllowed) * 100) / 100;

  const baseSize = Math.max(1.5, Math.min(2.5, opts.textSizeMm ?? item.textSize ?? 1.9));
  const titleText = (item.block?.title?.trim() || "LEGEND").toUpperCase();
  const data = collectLegendData(model, spec);
  const fullModel: ModelState = {
    modelId: model.modelId ?? "",
    revision: model.revision ?? asRevision(0),
    connections: model.connections ?? [],
    settings: model.settings ?? DEFAULT_SETTINGS,
    elements: model.elements,
  };

  const prims: Primitive[] = [];
  const owner = { noteId: item.id };
  const padX = 2.0;
  const padY = 1.4;

  const rectFill = (x0: number, y0: number, w: number, h: number, grey: number) => {
    prims.push({
      kind: "fill",
      points: [
        { x: x0, y: y0 },
        { x: x0 + w, y: y0 },
        { x: x0 + w, y: y0 + h },
        { x: x0, y: y0 + h },
      ],
      grey,
      ...owner,
    });
  };

  // White backing card (height updated at the end)
  const cardIdx = prims.length;
  prims.push({
    kind: "fill",
    points: [
      { x: origin.x, y: origin.y },
      { x: origin.x + widthMm, y: origin.y },
      { x: origin.x + widthMm, y: origin.y + 10 },
      { x: origin.x, y: origin.y + 10 },
    ],
    grey: 1,
    ...owner,
  });

  let curY = origin.y;

  // 1. Title Banner
  const titleSize = baseSize * 1.2;
  const titleH = titleSize + padY * 2.6;
  rectFill(origin.x, curY, widthMm, titleH, 0.9);
  prims.push({
    kind: "text",
    at: { x: origin.x + padX, y: curY + titleH / 2 },
    text: titleText,
    size: titleSize,
    anchor: "start",
    vAlign: "middle",
    bold: true,
    ...owner,
  });
  curY += titleH;
  prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "medium", ...owner });

  // 2. Column Headers
  const headerTopY = curY;
  const headerH = baseSize + padY * 2.4;
  const leftW = twoCol ? Math.round(widthMm * 0.44 * 100) / 100 : showSystems ? widthMm : 0;
  const rightW = twoCol ? Math.round((widthMm - leftW) * 100) / 100 : showParts ? widthMm : 0;
  const rightX = origin.x + leftW;

  rectFill(origin.x, curY, widthMm, headerH, 0.95);
  if (showSystems) {
    prims.push({
      kind: "text",
      at: { x: origin.x + padX, y: curY + headerH / 2 },
      text: "SYSTEM LINE LEGEND",
      size: baseSize,
      anchor: "start",
      vAlign: "middle",
      bold: true,
      ...owner,
    });
  }
  if (showParts) {
    prims.push({
      kind: "text",
      at: { x: rightX + padX, y: curY + headerH / 2 },
      text: "SYMBOL LEGEND",
      size: baseSize,
      anchor: "start",
      vAlign: "middle",
      bold: true,
      ...owner,
    });
    prims.push({
      kind: "text",
      at: { x: rightX + rightW - padX, y: curY + headerH / 2 },
      text: "QTY",
      size: baseSize * 0.9,
      anchor: "end",
      vAlign: "middle",
      bold: true,
      ...owner,
    });
  }
  curY += headerH;
  prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "medium", ...owner });

  const bodyTopY = curY;

  // 3. Left Column: Active Routed Systems
  let leftY = bodyTopY;
  if (showSystems) {
    const sysRowH = Math.max(8.5, baseSize * 4.4);
    const sampleX0 = origin.x + padX + 1;
    const sampleW = Math.min(36, Math.max(24, leftW * 0.28));
    const sampleX1 = sampleX0 + sampleW;
    const labelX = sampleX1 + 3.0;
    const labelW = Math.max(24, leftW - (labelX - origin.x) - padX);

    if (data.systems.length === 0) {
      prims.push({
        kind: "text",
        at: { x: origin.x + padX, y: leftY + sysRowH / 2 },
        text: "No active routed systems in model.",
        size: baseSize * 0.92,
        anchor: "start",
        vAlign: "middle",
        tone: "halftone",
        ...owner,
      });
      leftY += sysRowH;
    } else {
      data.systems.forEach((sys, idx) => {
        if (idx % 2 === 1) rectFill(origin.x, leftY, leftW, sysRowH, 0.985);
        const midY = leftY + sysRowH / 2;
        const pen: Pen = sys.style.weight ?? "medium";
        const dash = sys.style.dash ? [...sys.style.dash] : undefined;
        const color = sys.style.colour;

        if (sys.lineCode) {
          const codeSize = Math.max(1.5, baseSize * 0.88);
          const halfGap = Math.max(3.2, sys.lineCode.length * codeSize * 0.55 + 1.4);
          const midX = (sampleX0 + sampleX1) / 2;
          if (midX - halfGap > sampleX0 + 1) {
            prims.push({ kind: "line", a: { x: sampleX0, y: midY }, b: { x: midX - halfGap, y: midY }, pen, ...(dash ? { dash } : {}), color, ...owner });
          }
          if (sampleX1 > midX + halfGap + 1) {
            prims.push({ kind: "line", a: { x: midX + halfGap, y: midY }, b: { x: sampleX1, y: midY }, pen, ...(dash ? { dash } : {}), color, ...owner });
          }
          prims.push({
            kind: "text",
            at: { x: midX, y: midY },
            text: sys.lineCode,
            size: codeSize,
            anchor: "middle",
            vAlign: "middle",
            bold: true,
            mask: true,
            color,
            ...owner,
          });
        } else {
          prims.push({ kind: "line", a: { x: sampleX0, y: midY }, b: { x: sampleX1, y: midY }, pen, ...(dash ? { dash } : {}), color, ...owner });
        }

        const descLines = wrapLegendText(sys.name, labelW, baseSize);
        if (descLines.length === 1) {
          prims.push({
            kind: "text",
            at: { x: labelX, y: midY },
            text: descLines[0]!,
            size: baseSize,
            anchor: "start",
            vAlign: "middle",
            ...owner,
          });
        } else {
          const step = baseSize * 1.35;
          descLines.forEach((ln, li) => {
            prims.push({
              kind: "text",
              at: { x: labelX, y: midY + (li - (descLines.length - 1) / 2) * step },
              text: ln,
              size: baseSize * 0.94,
              anchor: "start",
              vAlign: "middle",
              ...owner,
            });
          });
        }

        leftY += sysRowH;
        prims.push({ kind: "line", a: { x: origin.x, y: leftY }, b: { x: origin.x + leftW, y: leftY }, pen: "thin", ...owner });
      });
    }
  }

  // 4. Right Column: Placed Part Types with ACTUAL 2D Plan Symbols
  let rightY = bodyTopY;
  if (showParts) {
    const partRowH = Math.max(10.5, baseSize * 5.2);
    const cellW = 16;
    const cellH = partRowH - 1.6;
    const qtyColW = 12;
    const descX = rightX + padX + cellW + 2.6;
    const descW = Math.max(28, rightW - (descX - rightX) - qtyColW - padX);

    if (data.parts.length === 0) {
      prims.push({
        kind: "text",
        at: { x: rightX + padX, y: rightY + partRowH / 2 },
        text: "No placed symbols in model.",
        size: baseSize * 0.92,
        anchor: "start",
        vAlign: "middle",
        tone: "halftone",
        ...owner,
      });
      rightY += partRowH;
    } else {
      data.parts.forEach((entry, idx) => {
        if (idx % 2 === 1) rectFill(rightX, rightY, rightW, partRowH, 0.985);
        const midY = rightY + partRowH / 2;
        const symCx = rightX + padX + cellW / 2;
        renderPartSymbolInCell(fullModel, entry, { x: symCx, y: midY }, cellW, cellH, prims, owner);

        const label = entry.typeMark && !entry.typeName.toUpperCase().startsWith(entry.typeMark.toUpperCase())
          ? `${entry.typeMark} — ${entry.typeName}`
          : entry.typeName;
        const descLines = wrapLegendText(label, descW, baseSize);
        if (descLines.length === 1) {
          prims.push({
            kind: "text",
            at: { x: descX, y: midY },
            text: descLines[0]!,
            size: baseSize,
            anchor: "start",
            vAlign: "middle",
            ...owner,
          });
        } else {
          const step = baseSize * 1.35;
          descLines.forEach((ln, li) => {
            prims.push({
              kind: "text",
              at: { x: descX, y: midY + (li - (descLines.length - 1) / 2) * step },
              text: ln,
              size: baseSize * 0.94,
              anchor: "start",
              vAlign: "middle",
              ...owner,
            });
          });
        }

        prims.push({
          kind: "text",
          at: { x: rightX + rightW - padX, y: midY },
          text: String(entry.count),
          size: baseSize * 0.95,
          anchor: "end",
          vAlign: "middle",
          bold: true,
          ...owner,
        });

        rightY += partRowH;
        prims.push({ kind: "line", a: { x: rightX, y: rightY }, b: { x: rightX + rightW, y: rightY }, pen: "thin", ...owner });
      });
    }
  }

  const bottomY = Math.max(leftY, rightY, bodyTopY + 10);
  if (twoCol) {
    prims.push({ kind: "line", a: { x: rightX, y: headerTopY }, b: { x: rightX, y: bottomY }, pen: "medium", ...owner });
  }

  const heightMm = Math.round((bottomY - origin.y) * 100) / 100;
  prims[cardIdx] = {
    kind: "fill",
    points: [
      { x: origin.x, y: origin.y },
      { x: origin.x + widthMm, y: origin.y },
      { x: origin.x + widthMm, y: origin.y + heightMm },
      { x: origin.x, y: origin.y + heightMm },
    ],
    grey: 1,
    ...owner,
  };
  prims.push({ kind: "rect", at: { x: origin.x, y: origin.y }, size: { x: widthMm, y: heightMm }, pen: "medium", ...owner });

  return { primitives: prims, widthMm, heightMm };
}
