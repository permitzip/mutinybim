// SPDX-License-Identifier: Apache-2.0
// OpenFOAM Foundation 14 User Guide §5.1, polyMesh. Remove non-air
// cells before assembling owner/neighbour faces. Numbering is the compact
// subsequence of x-fastest grid indices used by probes and released fields.
import { activeCellIds } from "../../packages/bim-pack-mechanical/src/airflow/room-mesh.ts";
import { domainCounts, domainSpans, roomExchangeGrid } from "../../packages/bim-pack-thermal/src/airflow/room-exchange-grid.ts";
import { patches, faceAxis } from "./room-faces.mjs";
import { compilePorts } from "./terminal-ports.mjs";

function plateEdges(terminals,fit) {
  const edges = [[],[],[]];
  if (fit) for (const t of terminals ?? []) {
    if (t.patch !== "zMax") throw Error("Fit only model ceiling plates.");
    for (const d of [0,1]) edges[d].push(t.fromM[d],t.toM[d]);
  }
  return edges;
}

export function domainCore(domain,maxCellM,terminals,fit) {
  return domainCounts(domain.cutsM,maxCellM,plateEdges(terminals,fit));
}

// Keep every compulsory plane. Reserve wall layers out of each end cell,
// independent of its neighbours. Interior corners use the requested core spacing.
function gradedAxis(spans,layers) {
  const widths = spans.flatMap(({length,cells})=>Array(cells).fill(length/cells));
  if (!layers) return widths;
  const ratio = layers===4 ? 2 : 1.6;
  function wall(i) {
    const t = Math.min(0.12,widths[i]/2);
    widths[i] -= t;
    return Array.from({length:layers},(_,k)=>t*ratio**k*(ratio-1)/(ratio**layers-1));
  }
  const left = wall(0), right = wall(widths.length-1);
  return [...left,...widths,...right.reverse()];
}

function list(name,kind,values) {
  return "FoamFile { version 2.0; format ascii; class "+kind+"; object "+name+"; }\n"+
    values.length+"\n(\n"+values.join("\n")+"\n)\n";
}

const sides = [[0,4,7,3],[1,2,6,5],[0,1,5,4],[3,7,6,2],[0,3,2,1],[4,5,6,7]];
const offsets = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];

function meshWriter(edges,names) {
  const points = [], lookup = new Map(), internal = [];
  const boundary = new Map(names.map(name=>[name,[]]));
  function add(cell,side,own,other) {
    const vertices = sides[side].map(v=>{
      const ijk = cell.map((i,d)=>i+offsets[v][d]);
      const key = ijk.join(",");
      if (!lookup.has(key)) {
        lookup.set(key,points.length);
        points.push("("+ijk.map((i,d)=>edges[d][i]).join(" ")+")");
      }
      return lookup.get(key);
    });
    const face = {text:"4("+vertices.join(" ")+")",own,other};
    if (typeof other==="number") internal.push(face);
    else boundary.get(other).push(face);
  }
  function finish() {
    const descriptors = [], neighbours = internal.map(f=>f.other);
    for (const [name,group] of boundary) {
      if (!group.length) continue;
      const type = name.startsWith("port") ? "patch" : "wall";
      descriptors.push(name+" { type "+type+"; nFaces "+group.length+"; startFace "+internal.length+"; }");
      for (const face of group) internal.push(face);
    }
    return {points:list("points","vectorField",points),faces:list("faces","faceList",internal.map(f=>f.text)),
      owner:list("owner","labelList",internal.map(f=>f.own)),neighbour:list("neighbour","labelList",neighbours),
      boundary:list("boundary","polyBoundaryMesh",descriptors)};
  }
  return {add,finish};
}

export function domainGrid(domain,dimensionsM,maxCellM,layers,terminals,fit,mapping,write=false) {
  const core = domainCore(domain,maxCellM,terminals,fit);
  const budget = roomExchangeGrid(dimensionsM,core,layers);
  if ("refused" in budget) throw Error(budget.refused);
  const {counts,cells} = budget;
  const widths = domainSpans(domain.cutsM,maxCellM,plateEdges(terminals,fit)).map(axis=>gradedAxis(axis,layers));
  const edges = widths.map((axis,d)=>{
    const xs = [0];
    for (const w of axis) xs.push(xs.at(-1)+w);
    if (Math.abs(xs.at(-1)-dimensionsM[d])>1e-7) throw Error("Check the domain extents.");
    return xs;
  });
  const ports = compilePorts(terminals,dimensionsM,widths);
  const activeCells = activeCellIds(domain,widths);
  const full = domain.obstructions.length ? activeCellIds({...domain,obstructions:[]},widths) : activeCells;
  if (activeCells.length<2) throw Error("No connected air volume.");
  const labels = new Int32Array(cells).fill(-2); // -2 outside, -1 insulated solid
  for (const i of full) labels[i] = -1;
  activeCells.forEach((i,j)=>{ labels[i] = j; });
  const names = Object.keys(mapping.faces);
  const areas = Object.fromEntries(names.map(k=>[k,mapping.faces[k].areaM2]));
  const gross = Object.fromEntries(names.map(k=>[k,0]));
  const solidAreas = {...gross}, portAreas = ports.map(()=>0);
  const writer = write && meshWriter(edges,[...names,"obstacle",...ports.map(p=>p.name)]);
  const [nx,ny] = counts, strides = [1,nx,nx*ny];
  const volumes = [], centres = [];
  let obstacleArea = 0;
  for (const id of full) {
    const owner = labels[id];
    const cell = [id%nx,Math.floor(id/nx)%ny,Math.floor(id/(nx*ny))];
    const size = cell.map((i,d)=>widths[d][i]);
    const centre = cell.map((i,d)=>edges[d][i]+size[d]/2);
    const volume = size[0]*size[1]*size[2];
    if (owner>=0) {
      volumes.push(volume);
      centres.push(centre[2]);
    }
    for (const [side,patch] of patches.entries()) {
      const axis = faceAxis(side), sign = side%2 ? 1 : -1;
      const next = cell[axis]+sign;
      const neighbour = next<0 || next===counts[axis] ? -2 : labels[id+sign*strides[axis]];
      if (neighbour>=0) {
        // Faces with increasing neighbour IDs, once per adjacent pair.
        if (writer && owner>=0 && owner<neighbour) writer.add(cell,side,owner,neighbour);
        continue;
      }
      const area = volume/size[axis];
      if (neighbour===-1) {
        if (owner>=0) {
          obstacleArea += area;
          if (writer) writer.add(cell,side,owner,"obstacle");
        }
        continue;
      }
      const face = [...centre];
      face[axis] += sign*size[axis]/2;
      const wall = mapping.locate(face,side);
      if (!Object.hasOwn(gross,wall)) throw Error("Unmatched envelope face.");
      gross[wall] += area;
      if (owner<0) continue;
      const port = ports.findIndex(p=>p.patch===patch && face.every((v,d)=>v>p.lo[d] && v<p.hi[d]));
      if (port<0) solidAreas[wall] += area;
      else portAreas[port] += area;
      if (writer) writer.add(cell,side,owner,port<0 ? wall : ports[port].name);
    }
  }
  if (ports.some((p,i)=>Math.abs(portAreas[i]-p.areaM2)>1e-7*p.areaM2)) {
    throw Error("A terminal is outside the room or covered by an obstruction.");
  }
  if (names.some(k=>!(solidAreas[k]>0 && Math.abs(gross[k]-areas[k])<=1e-7*areas[k]))) {
    throw Error("Check covered surfaces and align every wall edge with the mesh.");
  }
  if (obstacleArea) solidAreas.obstacle = obstacleArea;
  return {widths,counts,ports,activeCells,volumes,centres,areas,solidAreas,
    airVolumeM3:volumes.reduce((a,b)=>a+b,0),...(writer && {files:writer.finish()})};
}
