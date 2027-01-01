import { z } from "zod";
import {
  CONDUIT_TYPES, CONNECTOR_MOUNT_ONLY, CONNECTOR_RUN_MATERIAL, partTypeDefinitionSchema, partTypeIssues,
  type PartConnector, type PartModel2, type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { CONDUIT_TRADE_SIZES, conduitEnvelope, conduitProduct, conduitSizeIssue } from "./products";

const mm = z.number().positive().finite();
const reference = z.string().trim().min(1).max(300);
const common = {
  maker: z.string().trim().min(1).max(80),
  catalog: z.string().trim().min(1).max(80),
  /** Drawing/file with revision and page, or a product URL. The supplier of the record owns verification. */
  source: reference,
  conduitType: z.enum(CONDUIT_TYPES),
  tradeInches: z.number().positive(),
  outsideDiameterMm: mm,
  internalAreaMm2: z.number().positive().finite(),
};
const hub = z.strictObject({
  face: z.enum(["top", "bottom", "left", "right", "back"]),
  /** Centre offsets from face centre. Top/bottom use x,z. Left/right use y,z. Back uses x,y. */
  offsetMm: z.tuple([z.number(), z.number()]),
  projectionMm: mm,
  diameterMm: mm,
});

export const COUPLING_STYLES = ["set_screw", "compression", "threaded", "solvent_weld"] as const;
export const CONNECTOR_STYLES = ["set_screw", "compression", "threaded", "insulated_throat"] as const;

export const racewayProductSchema = z.union([
  z.strictObject({
    ...common, kind: z.enum(["LB", "LL", "LR", "T", "C"]),
    widthMm: mm, lengthMm: mm, depthMm: mm,
    hubs: z.array(hub).min(2).max(3),
    /** A separate reference for the access designation. Never inferred from a cover or a family name. */
    pullPointSource: reference.optional(),
  }),
  z.strictObject({
    ...common, kind: z.literal("sweep"), angleDeg: z.number().positive().max(90),
    radiusMm: mm, inletStraightMm: z.number().nonnegative(), outletStraightMm: z.number().nonnegative(),
  }),
  z.strictObject({
    ...common, kind: z.literal("coupling"),
    lengthMm: mm, outerDiameterMm: mm, insertionDepthMm: mm,
    couplingStyle: z.enum(COUPLING_STYLES).optional(),
  }),
  z.strictObject({
    ...common, kind: z.literal("connector"),
    bodyLengthMm: mm, bodyDiameterMm: mm, threadLengthMm: mm, threadDiameterMm: mm, insertionDepthMm: mm,
    connectorStyle: z.enum(CONNECTOR_STYLES).optional(),
  }),
]);

export type RacewayProduct = z.infer<typeof racewayProductSchema>;
type Body = Extract<RacewayProduct, { kind: "LB" | "LL" | "LR" | "T" | "C" }>;
type Sweep = Extract<RacewayProduct, { kind: "sweep" }>;
type Coupling = Extract<RacewayProduct, { kind: "coupling" }>;
type Connector = Extract<RacewayProduct, { kind: "connector" }>;
type Point = [number, number, number];
type Shape = Pick<PartTypeDefinition, "geometry" | "symbol" | "connectors" | "model">;

function port(p: RacewayProduct, id: string, position: Point, direction: Point): PartConnector {
  return {
    id, label: id + " hub", position, direction, domain: "electrical", systemKind: "power",
    role: "passthrough", flowDirection: "bidirectional", shape: "round", diameter: p.tradeInches * 25.4,
    values: {
      [CONNECTOR_RUN_MATERIAL]: p.conduitType, "electrical.raceway_product": p.kind,
      ...(p.kind === "sweep" ? { "electrical.sweep_angle_deg": p.angleDeg }
        : p.kind === "coupling" ? (p.couplingStyle ? { "electrical.coupling_style": p.couplingStyle } : {})
        : p.kind === "connector" ? (p.connectorStyle ? { "electrical.connector_style": p.connectorStyle } : {})
        : p.pullPointSource ? { "electrical.pull_point_source": p.pullPointSource } : {}),
    },
  };
}

// Cover facing the reader (+z), straight hub above (+y). Placement rotates the entire definition.
function body(p: Body): Shape {
  const faces = p.hubs.map((h) => h.face);
  const side = p.kind === "T" && faces.includes("left") ? "left" : "right";
  const required = { LB: ["top", "back"], LL: ["top", "left"], LR: ["top", "right"], C: ["top", "bottom"], T: ["top", "bottom", side] }[p.kind];
  if (faces.length !== required.length || !required.every((f) => faces.some((face) => face === f))) {
    throw new Error(p.kind + " requires hubs on " + required.join(", "));
  }
  const { widthMm: w, lengthMm: l, depthMm: d } = p;
  const geometry: Shape["geometry"] = [{ kind: "box", center: [0, 0, 0], size: [w, l, d] }];
  const symbol: Shape["symbol"] = [{ kind: "rect", center: [0, 0], size: [w, l] }];
  const connectors = p.hubs.map(({ face, offsetMm: [a, b], projectionMm: extent, diameterMm }) => {
    const axis = face === "back" ? "z" : face === "top" || face === "bottom" ? "y" : "x";
    const sign = face === "back" || face === "bottom" || face === "left" ? -1 : 1;
    const radius = diameterMm / 2;
    if (diameterMm < p.outsideDiameterMm || Math.abs(a) + radius > (axis === "x" ? l : w) / 2 ||
        Math.abs(b) + radius > (axis === "z" ? l : d) / 2) throw new Error(face + " hub does not fit its raceway or enclosure face");
    const at = (t: number): Point => axis === "x" ? [sign * (w / 2 + t), a, b]
      : axis === "y" ? [a, sign * (l / 2 + t), b] : [a, b, -(d / 2 + t)];
    const center = at(extent / 2);
    geometry.push({ kind: "cylinder", center, axis, radius, height: extent });
    if (axis === "z") symbol.push({ kind: "circle", center: [a, b], radius });
    else symbol.push({ kind: "rect", center: [center[0], center[1]], size: axis === "x" ? [extent, diameterMm] : [diameterMm, extent] });
    return port(p, face, at(extent), axis === "x" ? [sign, 0, 0] : axis === "y" ? [0, sign, 0] : [0, 0, -1]);
  });
  return { geometry, symbol, connectors };
}

/** A circular bore carried around the supplied centreline. Straight ends are independent of bend radius. */
function sweep(p: Sweep): Shape {
  const { inletStraightMm: a, outletStraightMm: b, radiusMm: r } = p;
  if (r <= p.outsideDiameterMm / 2) throw new Error("Sweep radius must clear the bore and outside wall");
  const radians = p.angleDeg * Math.PI / 180;
  const dx = Math.cos(radians), dy = Math.sin(radians);
  const x = a + r * dy, y = r * (1 - dx);
  const end: Point = [x + b * dx, y + b * dy, 0];
  const path: PartModel2["sketches"][number] = {
    id: "path", name: "Sweep centreline", plane: "base", constraints: [],
    points: [{ id: "start", u: a, v: 0 }, { id: "centre", u: a, v: r }, { id: "finish", u: x, v: y }],
    entities: [{ kind: "arc", id: "bend", center: "centre", start: "start", end: "finish" }],
  };
  if (a > 0) {
    path.points.push({ id: "inlet", u: 0, v: 0 });
    path.entities.unshift({ kind: "line", id: "in", a: "inlet", b: "start" });
  }
  if (b > 0) {
    path.points.push({ id: "outlet", u: end[0], v: end[1] });
    path.entities.push({ kind: "line", id: "out", a: "finish", b: "outlet" });
  }
  const model: PartModel2 = {
    schema: 2, id: "raceway_sweep", referencePlanes: [], types: [], planDisplay: "model", symbols: [],
    sketches: [path, {
      id: "section", name: "Raceway section", plane: "center_lr", constraints: [],
      points: [{ id: "origin", u: 0, v: 0 }],
      entities: [
        { kind: "circle", id: "outside", center: "origin", radius: p.outsideDiameterMm / 2 },
        { kind: "circle", id: "bore", center: "origin", radius: Math.sqrt(p.internalAreaMm2 / Math.PI) },
      ],
    }],
    profiles: [{ id: "wall", name: "Raceway wall", sketch: "section", outer: { edges: ["outside"] }, holes: [{ edges: ["bore"] }] }],
    features: [{ id: "sweep", kind: "sweep", name: "Manufactured sweep", operation: "join", profile: "wall", path: { sketch: "path", edges: path.entities.map((e) => e.id) } }],
  };
  return { geometry: [], symbol: [], model, connectors: [port(p, "inlet", [0, 0, 0], [-1, 0, 0]), port(p, "outlet", end, [dx, dy, 0])] };
}

/** Inline straight-through coupling along local X, centred at the insertion point. */
function coupling(p: Coupling): Shape {
  if (p.outerDiameterMm < p.outsideDiameterMm) {
    throw new Error("Coupling outer diameter must contain the raceway outside diameter");
  }
  if (2 * p.insertionDepthMm >= p.lengthMm) {
    throw new Error("Coupling insertion depth on both ends must leave a center stop inside the coupling length");
  }
  const half = p.lengthMm / 2;
  return {
    geometry: [{ kind: "cylinder", center: [0, 0, 0], axis: "x", radius: p.outerDiameterMm / 2, height: p.lengthMm }],
    symbol: [{ kind: "rect", center: [0, 0], size: [p.lengthMm, p.outerDiameterMm] }],
    connectors: [port(p, "inlet", [-half, 0, 0], [-1, 0, 0]), port(p, "outlet", [half, 0, 0], [1, 0, 0])],
  };
}

/** Box/enclosure raceway connector along local X, with shoulder stop at [0, 0, 0], raceway hub at -X and threaded knockout hub at +X. */
function connector(p: Connector): Shape {
  if (p.bodyDiameterMm < p.outsideDiameterMm) {
    throw new Error("Connector body diameter must contain the raceway outside diameter");
  }
  if (p.insertionDepthMm >= p.bodyLengthMm) {
    throw new Error("Connector raceway insertion depth must be shorter than the connector body length");
  }
  if (p.internalAreaMm2 >= Math.PI * (p.threadDiameterMm / 2) ** 2) {
    throw new Error("Connector internal area must fit inside the threaded hub diameter");
  }
  const enclosurePort: PartConnector = {
    id: "enclosure",
    label: "enclosure knockout hub",
    position: [p.threadLengthMm, 0, 0],
    direction: [1, 0, 0],
    domain: "electrical",
    systemKind: "power",
    role: "passthrough",
    flowDirection: "bidirectional",
    shape: "round",
    diameter: p.tradeInches * 25.4,
    values: {
      "electrical.raceway_product": "connector",
      [CONNECTOR_MOUNT_ONLY]: true,
      "electrical.port_kind": "enclosure_knockout",
      "electrical.thread_diameter_mm": p.threadDiameterMm,
      ...(p.connectorStyle ? { "electrical.connector_style": p.connectorStyle } : {}),
    },
  };
  return {
    geometry: [
      { kind: "cylinder", center: [-p.bodyLengthMm / 2, 0, 0], axis: "x", radius: p.bodyDiameterMm / 2, height: p.bodyLengthMm },
      { kind: "cylinder", center: [p.threadLengthMm / 2, 0, 0], axis: "x", radius: p.threadDiameterMm / 2, height: p.threadLengthMm },
    ],
    symbol: [
      { kind: "rect", center: [-p.bodyLengthMm / 2, 0], size: [p.bodyLengthMm, p.bodyDiameterMm] },
      { kind: "rect", center: [p.threadLengthMm / 2, 0], size: [p.threadLengthMm, p.threadDiameterMm] },
    ],
    connectors: [port(p, "raceway", [-p.bodyLengthMm, 0, 0], [-1, 0, 0]), enclosurePort],
  };
}

/** Compile one documented product into the normal part library format. This does not certify a listing or a pull path. */
export function racewayProductDefinition(record: RacewayProduct): PartTypeDefinition {
  return compileProduct(racewayProductSchema.parse(record));
}

/** The script boundary receives untyped records. Use the same schema and geometry as native callers. */
export function readRacewayProduct(input: unknown): PartTypeDefinition | { refused: string } {
  const parsed = racewayProductSchema.safeParse(input);
  if (!parsed.success) return { refused: "Check the drawing fields for a conduit body, sweep, coupling or connector, including source, hub dimensions and straight lengths." };
  try {
    return compileProduct(parsed.data);
  } catch (error) {
    return { refused: error instanceof Error ? error.message : "Check the raceway dimensions against the drawing." };
  }
}

function compileProduct(p: RacewayProduct): PartTypeDefinition {
  const trade = CONDUIT_TRADE_SIZES.find((s) => s.inches === p.tradeInches);
  if (!trade || conduitProduct(p.conduitType)?.isCable) throw new Error("Choose a supported raceway and exact nominal trade size");
  const size = { shape: "conduit", tradeSizeMm: trade.inches * 25.4, conduitType: p.conduitType } as const;
  const issue = conduitSizeIssue(size);
  if (issue) throw new Error(issue);
  // A conservative clearance bound cannot establish physical fit.
  const envelope = conduitEnvelope(size);
  if (envelope?.basis === "standard") {
    const { diameterMm } = envelope;
    if (p.kind === "coupling") {
      if (p.outerDiameterMm < diameterMm) {
        throw new Error(`Coupling outer diameter is smaller than the standard outside diameter for ${trade.label} ${p.conduitType.toUpperCase()}. Check the coupling and trade size against the drawing.`);
      }
    } else if (p.kind === "connector") {
      if (p.bodyDiameterMm < diameterMm) {
        throw new Error(`Connector body diameter is smaller than the standard outside diameter for ${trade.label} ${p.conduitType.toUpperCase()}. Check the connector and trade size against the drawing.`);
      }
    } else if (p.kind !== "sweep") {
      const small = p.hubs.find((hub) => hub.diameterMm < diameterMm);
      if (small) throw new Error(`The ${small.face} hub is smaller than the standard outside diameter for ${trade.label} ${p.conduitType.toUpperCase()}. Check the hub and trade size against the drawing.`);
    }
  }
  if (p.internalAreaMm2 >= Math.PI * (p.outsideDiameterMm / 2) ** 2) throw new Error("Internal area must fit inside the outside diameter");
  const typeParams: PartTypeDefinition["typeParams"] = [];
  const typeValues: PartTypeDefinition["typeValues"] = {};
  function quantity(name: string, label: string, value: number, kind: "length" | "angle" | "number" = "length") {
    typeParams.push({ name, label, kind, min: value, max: value, ...(kind === "number" ? { unit: "mm2" } : {}) });
    typeValues[name] = value;
  }
  quantity("trade_size", "Nominal trade size", size.tradeSizeMm);
  quantity("outside_diameter", "Raceway outside diameter", p.outsideDiameterMm);
  quantity("internal_area", "Raceway internal area", p.internalAreaMm2, "number");
  let familyName: string;
  let description: string;
  let shape: Shape;
  if (p.kind === "sweep") {
    quantity("angle", "Sweep angle", p.angleDeg, "angle");
    quantity("radius", "Centreline radius", p.radiusMm);
    quantity("inlet_straight", "Inlet straight", p.inletStraightMm);
    quantity("outlet_straight", "Outlet straight", p.outletStraightMm);
    familyName = "Manufactured raceway sweep";
    description = "Circular sweep with straight ends";
    shape = sweep(p);
  } else if (p.kind === "coupling") {
    quantity("length", "Coupling length", p.lengthMm);
    quantity("outer_diameter", "Coupling outer diameter", p.outerDiameterMm);
    quantity("insertion_depth", "Socket insertion depth", p.insertionDepthMm);
    familyName = "Raceway coupling";
    description = p.couplingStyle ? `Inline raceway coupling (${p.couplingStyle.replace(/_/g, " ")})` : "Inline raceway coupling";
    shape = coupling(p);
  } else if (p.kind === "connector") {
    quantity("body_length", "Connector body length", p.bodyLengthMm);
    quantity("body_diameter", "Connector body diameter", p.bodyDiameterMm);
    quantity("thread_length", "Threaded hub length", p.threadLengthMm);
    quantity("thread_diameter", "Threaded hub diameter", p.threadDiameterMm);
    quantity("insertion_depth", "Socket insertion depth", p.insertionDepthMm);
    familyName = "Raceway connector";
    description = p.connectorStyle ? `Enclosure raceway connector (${p.connectorStyle.replace(/_/g, " ")})` : "Enclosure raceway connector";
    shape = connector(p);
  } else {
    quantity("width", "Body width", p.widthMm);
    quantity("length", "Body length", p.lengthMm);
    quantity("depth", "Body depth", p.depthMm);
    familyName = "Conduit body " + p.kind;
    description = "Cover access on local +Z";
    shape = body(p);
  }
  const definition = partTypeDefinitionSchema.parse({
    familyName,
    typeName: [p.maker, p.catalog, p.conduitType.toUpperCase(), trade.label].join(" "),
    description,
    category: "electrical_device", typeParams, typeValues, instanceParams: [], tagFields: ["type_name"],
    source: { kind: "cut_sheet", fileName: p.source }, ...shape,
  });
  const problems = partTypeIssues(definition);
  if (problems.length) throw new Error(problems.map((i) => i.message).join(". "));
  return definition;
}
