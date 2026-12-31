// SPDX-License-Identifier: Apache-2.0
import {
  planOutlineProblem, pointInPolygon, samePlanBoundary, signedPolygonArea, triangulateProfileLoops,
  type ModelState, type Vec2,
} from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { z } from "zod";
import type { MechanicalPackRead } from "../agent-tools";
import type { RoomMeshSpec } from "./room-mesh";
import { extractRoomShell, type Point3M, type RoomShell, type RoomShellSurface } from "./room-shell";

const request = z.strictObject({
  spaceId: z.string().min(1), maxCellM: z.number().positive(), maxCells: z.int().min(8).max(2_000_000),
});

export type RoomVolumeMeshResult = { readonly refused: string } | {
  readonly status: "review";
  readonly spaceId: string;
  readonly revision: number;
  readonly originM: readonly number[];
  readonly volumeM3: number;
  readonly cells: number;
  readonly blocks: number;
  readonly patches: readonly {
    readonly name: string;
    readonly surfaceId: string;
    readonly sourceElementId?: string;
    readonly closedOpeningIds: readonly string[];
  }[];
  readonly blockMeshDict: string;
  readonly review: readonly string[];
};

type Quad = readonly [Vec2, Vec2, Vec2, Vec2];
const toleranceM = 1e-8;
const length = (a: Vec2, b: Vec2) => Math.hypot(b.x - a.x, b.y - a.y);
const plan = ([x,y]: Point3M): Vec2 => ({ x,y });
const mm = ({x,y}: Vec2): Vec2 => ({ x: convert(x,"m","mm"), y: convert(y,"m","mm") });

function corner(ring: readonly Vec2[], i: number) {
  const point = ring[i % ring.length];
  if (!point) throw Error("Review the room perimeter.");
  return point;
}

// The flux check alone cannot detect a wall shifted in its own plane.
// Check that full-height wall segments partition every edge without gaps or overlaps.
function prism(shell: RoomShell) {
  const floors = shell.surfaces.filter(s => s.category.startsWith("floor_"));
  const lids = shell.surfaces.filter(s => s.category === "ceiling" || s.category === "roof");
  const walls = shell.surfaces.filter(s => s.category === "exterior_wall" || s.category === "interior_wall");
  const floor = floors[0], lid = lids[0];
  const height = shell.verticalBounds.heightM;
  if (!floor || !lid || floors.length !== 1 || lids.length !== 1 || walls.length + 2 !== shell.surfaces.length ||
      !floor.verticesM.every(p => Math.abs(p[2]) < toleranceM) ||
      !lid.verticesM.every(p => Math.abs(p[2] - height) < toleranceM) ||
      !samePlanBoundary(floor.verticesM.map(plan).map(mm), lid.verticesM.map(plan).map(mm), convert(toleranceM,"m","mm"))) {
    throw Error("Choose one flat floor and matching flat ceiling with vertical solid walls.");
  }
  const outline = lid.verticesM.map(plan);
  const issue = planOutlineProblem(outline.map(mm));
  if (issue) throw Error("Repair the space outline. " + issue);
  if (walls.length > 200 || signedPolygonArea(outline) <= 0) throw Error("Use up to 200 wall segments around the room.");
  const unused = new Set(walls);
  const sides = outline.flatMap((start,i) => {
    const end = corner(outline,i+1);
    const span = length(start,end);
    const project = (p: Vec2) => {
      if (length(p,start) < toleranceM) return 0;
      if (length(p,end) < toleranceM) return 1;
      const t = ((p.x-start.x)*(end.x-start.x)+(p.y-start.y)*(end.y-start.y))/(span*span);
      if (t<0 || t>1) return undefined;
      const q = { x:start.x+t*(end.x-start.x), y:start.y+t*(end.y-start.y) };
      return length(p,q)<toleranceM ? t : undefined;
    };
    const segments = [...unused].flatMap(wall => {
      const [p,q] = wall.verticesM.filter(v => Math.abs(v[2]) < toleranceM).map(plan);
      if (!p || !q || wall.verticesM.length !== 4 || ![p,q].every(x =>
        wall.verticesM.some(v => Math.abs(v[2]-height)<toleranceM && length(x,plan(v))<toleranceM))) return [];
      const u = project(p), v = project(q);
      if (u === undefined || v === undefined) return [];
      return [{ a:u<v ? p : q, b:u<v ? q : p, wall, from:Math.min(u,v) }];
    }).sort((a,b) => a.from-b.from);
    let previous = start;
    for (const {a,b,wall} of segments) {
      if (length(previous,a)>toleranceM) throw Error("Resolve gaps or overlaps along the perimeter.");
      previous = b;
      unused.delete(wall);
    }
    if (length(previous,end)>toleranceM) throw Error("Match each wall to the full height of one perimeter edge.");
    return segments;
  });
  const ring = sides.map(side => side.a);
  if (unused.size || planOutlineProblem(ring.map(mm))) throw Error("Check the wall and floor outlines.");
  return { floor, lid, sides, ring, height };
}

// Every orthogonal notch is a grid line. Cell counts along adjacent blocks
// agree because coincident edges have the same endpoints and length.
function rectilinear(ring: readonly Vec2[]): Quad[] {
  const cuts = (key: keyof Vec2) => [...new Set(ring.map(p => p[key]))].sort((a,b) => a-b);
  const xs = cuts("x"), ys = cuts("y");
  const out: Quad[] = [];
  for (const [i,x] of xs.entries()) for (const [j,y] of ys.entries()) {
    const r = xs[i+1], t = ys[j+1];
    if (r === undefined || t === undefined || !pointInPolygon({x:(r+x)/2, y:(t+y)/2},ring,0)) continue;
    out.push([{x,y},{x:r,y},{x:r,y:t},{x,y:t}]);
    if (out.length > 600) throw Error("Simplify the outline to at most 600 mesh blocks.");
  }
  return out;
}

// The kernel may choose a fan starting at the first vertex. Try a bounded
// selection of starting corners and maximize the smallest triangle angle.
// Avoid poor cells at acute corners without changing the room boundary.
function bestTriangles(ring: readonly Vec2[]) {
  const profile = ring.map((p,id) => ({ ...p, id }));
  let best: number[] | undefined;
  let bestScore = 0;
  const attempts = Math.min(8,ring.length);
  for (let k=0; k<attempts; k++) {
    const start = Math.floor(k*ring.length/attempts);
    const ids = triangulateProfileLoops([...profile.slice(start),...profile.slice(0,start)], []);
    if (!ids) continue;
    let score = 1;
    for (let i=0; i<ids.length; i+=3) {
      const tri = ids.slice(i,i+3).map(id => corner(ring,id));
      const lengths = tri.map((p,j) => length(p,corner(tri,j+1))).sort((a,b) => b-a);
      const [first,second] = lengths;
      if (!first || !second) throw Error("Check the room edge lengths.");
      score = Math.min(score,2*signedPolygonArea(tri)/(first*second));
    }
    if (score > bestScore) { best = ids; bestScore = score; }
  }
  return best;
}

// Split each consistently wound ear at its edge midpoints and centroid.
// The identical midpoint on both sides of a diagonal avoids hanging nodes.
function oblique(ring: readonly Vec2[]): Quad[] {
  const triangles = bestTriangles(ring);
  if (!triangles) throw Error("Simplify the outline so the floor can be triangulated.");
  const result: Quad[] = [];
  const midpoint = (a: Vec2,b: Vec2) => ({ x:(a.x+b.x)/2, y:(a.y+b.y)/2 });
  for (let i = 0; i < triangles.length; i += 3) {
    const tri = triangles.slice(i,i+3).map(id => corner(ring,id));
    const [a,b,c] = tri;
    if (!a || !b || !c || signedPolygonArea(tri) <= 0) throw Error("Check the winding of the room edges.");
    const center = { x:(a.x+b.x+c.x)/3, y:(a.y+b.y+c.y)/3 };
    tri.forEach((p,k) => result.push([p, midpoint(p,corner(tri,k+1)), center, midpoint(p,corner(tri,k+2))]));
  }
  return result;
}

function boundary(name: string,surface: RoomShellSurface) {
  const { id:surfaceId, sourceElementId, subSurfaces } = surface;
  return { name, surfaceId, ...(sourceElementId && { sourceElementId }),
    closedOpeningIds: subSurfaces.map(s => s.elementId), faces: [] as number[][] };
}

/** OpenFOAM Foundation v14 User Guide §5.4. Right-handed blocks with
 * conformal shared faces. Only generated patch names enter the dictionary. */
function build(shell: RoomShell, spec: RoomMeshSpec, revision: number, warnings: string[]): RoomVolumeMeshResult {
  const { floor, lid, sides, ring, height } = prism(shell);
  const orthogonal = sides.every(({a,b}) => a.x === b.x || a.y === b.y);
  const quads = orthogonal ? rectilinear(ring) : oblique(ring);
  const volumeM3 = quads.reduce((sum,q) => sum + signedPolygonArea(q) * height, 0);
  if (!(volumeM3 > 0 && Math.abs(volumeM3 - shell.volumeM3) <= 1e-8 * shell.volumeM3)) {
    throw Error("Check the room volume and perimeter. The mesh does not cover the shell.");
  }
  const bottom = boundary("floor",floor), top = boundary("lid",lid);
  const perimeter = sides.map(({a,b,wall},i) => ({a,b,patch:boundary("side"+i,wall)}));
  const patches = [bottom, top, ...perimeter.map(p => p.patch)];
  const points = new Map<string,number>();
  const vertices: string[] = [], blocks: string[] = [];
  function vertex(p: Vec2) {
    const key = p.x+" "+p.y;
    const existing = points.get(key);
    if (existing !== undefined) return existing;
    const id = vertices.length;
    points.set(key,id);
    vertices.push("("+key+" 0)", "("+key+" "+height+")");
    return id;
  }
  const edges = new Map<string,{ a:Vec2; b:Vec2; face:number[] }>();
  const count = (span: number) => Math.max(1,Math.ceil(span/spec.maxCellM));
  // Uniform in-plane divisions make all oblique interfaces conformal even
  // when opposite sides of a quadrilateral have unequal lengths.
  const divisions = count(Math.max(...quads.flatMap(q => q.map((p,k) => length(p,corner(q,k+1))))));
  const nz = Math.max(2,count(height));
  let cells = 0;
  for (const q of quads) {
    const nx = orthogonal ? count(length(q[0],q[1])) : divisions;
    const ny = orthogonal ? count(length(q[1],q[2])) : divisions;
    cells += nx * ny * nz;
    if (cells > spec.maxCells) throw Error("Increase cell width or review the mesh budget.");
    const low = q.map(vertex), high = low.map(id => id+1);
    bottom.faces.push([...low].reverse());
    top.faces.push(high);
    blocks.push("hex (" + [...low,...high].join(" ") + ") (" + [nx,ny,nz].join(" ") + ") simpleGrading (1 1 1)");
    q.forEach((a,k) => {
      const b = corner(q,k+1);
      const u = vertex(a), v = vertex(b);
      if (length(a,b) < toleranceM || edges.has(u+":"+v)) throw Error("Remove collapsed or duplicate perimeter edges.");
      if (!edges.delete(v+":"+u)) edges.set(u+":"+v, { a,b,face:[u,v,v+1,u+1] });
    });
  }
  for (const {a,b,patch} of perimeter) {
    const span = length(a,b);
    let total = 0;
    for (const [key,edge] of edges) {
      const {a:p,b:q} = edge;
      if (Math.abs(length(a,p)+length(p,q)+length(q,b)-span) > toleranceM) continue;
      patch.faces.push(edge.face);
      total += length(p,q);
      edges.delete(key);
    }
    if (Math.abs(total-span) > toleranceM) throw Error("Check that all wall faces match the floor outline.");
  }
  if (edges.size) throw Error("The mesh has unmatched faces. Simplify the outline.");
  const blockMeshDict = [
    "FoamFile { version 2.0; format ascii; class dictionary; object blockMeshDict; }",
    "scale 1;", "vertices (", ...vertices, ");", "blocks (", ...blocks, ");", "boundary (",
    ...patches.map(p => p.name+" { type wall; faces ("+p.faces.map(f => "("+f.join(" ")+")").join(" ")+"); }"),
    ");", "",
  ].join("\n");
  return { status:"review", spaceId:spec.spaceId, revision, originM:shell.originM, volumeM3, cells, blocks:blocks.length,
    patches:patches.map(({faces: _faces,...p}) => p), blockMeshDict,
    review:["Verify the room outline, project origin, volume and closed openings. Interior contents are excluded.",
      "Check blockMesh and checkMesh quality before assigning airflow boundaries. The coupled room solver requires a rectangular mesh.",
      ...(!orthogonal ? ["Inspect oblique cell angles and skewness before choosing a refinement."] : []),
      ...warnings] };
}

export function roomVolumeMesh(model: ModelState, input: unknown): RoomVolumeMeshResult {
  const parsed = request.safeParse(input);
  if (!parsed.success) return { refused:"Supply a space ID, positive cell width in metres and a budget of 8 to 2 million cells." };
  try {
    const { shell, usable, issues } = extractRoomShell(model,parsed.data.spaceId);
    if (!usable || !shell || !shell.watertight || shell.excludedVoidAreaM2 || shell.verticalBounds.isAmbiguousDefault ||
        issues.some(issue => issue.code === "invalid_level") ||
        shell.surfaces.some(s => s.subSurfaces.some(f => f.role === "open") || s.roofedOpenings?.length)) {
      return { refused:"Select a sealed space with a known level, height and no voids. " + issues.map(i => i.message).join(" ") };
    }
    return build(shell,parsed.data,model.revision,issues.map(i => i.message));
  } catch (error) {
    return { refused:error instanceof Error ? error.message : "Check the room geometry." };
  }
}

export const roomVolumeMeshRead: MechanicalPackRead = {
  id:"mechanical.room-volume-mesh", label:"Review a volume mesh for an irregular room",
  run(model,input,scope) {
    if (!scope?.complete) return { refused:"Use reads.all on the complete model." };
    return roomVolumeMesh(model,input);
  },
};
