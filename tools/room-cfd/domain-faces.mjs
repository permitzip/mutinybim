// SPDX-License-Identifier: Apache-2.0
// Match the opaque EnergyPlus shell by geometry, never by surface name or
// enumeration order. The zone uses world metres. Solver cells are local.
const near = (a,b) => Math.abs(a-b)<1e-7;
const same = (p,q) => p.every((x,d)=>near(x,q[d]));
const ring = points => points.map((p,i)=>[p,points[(i+1)%points.length]]);
const signed = points => ring(points).reduce((s,[p,q])=>s+p[0]*q[1]-p[1]*q[0],0)/2;
function check(ok) {
  if (!ok) throw Error("Match every room wall, floor and roof to the EnergyPlus footprint and outward winding.");
}
function simplify(points) {
  return points.filter((p,i)=>{
    const a = points[(i+points.length-1)%points.length], b = points[(i+1)%points.length];
    return ![0,1].some(d=>near(a[d],p[d]) && near(b[d],p[d]) && (a[1-d]-p[1-d])*(b[1-d]-p[1-d])<0);
  });
}
function centroid(points,area) {
  return [0,1].map(d=>ring(points).reduce((s,[p,q])=>
    s+(p[d]+q[d])*(p[0]*q[1]-p[1]*q[0]),0)/(6*area));
}
export function domainFaces(model,domain,dimensionsM) {
  const rows = Object.entries(model["BuildingSurface:Detailed"] ?? {});
  check(rows.length>=6 && rows.length<=258);
  const points = rows.map(([,f])=>f.vertices.map(v=>["x","y","z"].map(d=>v["vertex_"+d+"_coordinate"])));
  check(points.every(list=>list.length>=4 && list.length<=256 && list.every(p=>p.every(Number.isFinite))));
  const all = points.flat();
  const origin = dimensionsM.map((_,d)=>Math.min(...all.map(p=>p[d])));
  check(dimensionsM.every((s,d)=>near(s,Math.max(...all.map(p=>p[d]))-origin[d])));
  const h = dimensionsM[2];
  const footprint = domain.footprintM;
  const floor = simplify(footprint);
  const area = signed(floor);
  check(Math.abs(area)>1e-8);
  const sides = [];
  const faces = {};
  const walls = ring(area>0 ? footprint : [...footprint].reverse());
  const covered = walls.map(()=>[]);
  rows.forEach(([id],i)=>{
    const poly = points[i].map(p=>p.map((x,d)=>x-origin[d]));
    const key = "face"+i;
    const z = poly[0][2];
    if (poly.every(p=>near(p[2],z))) {
      const xy = simplify(poly.map(([x,y])=>[x,y]));
      const a = signed(xy);
      const top = a>0;
      const expected = (a*area>0 ? floor : [...floor].reverse());
      check(near(z,top?h:0) && xy.length===expected.length &&
        expected.some((_,k)=>xy.every((p,j)=>same(p,expected[(j+k)%expected.length]))));
      const normal = top ? 5 : 4;
      check(!sides.some(s=>s.normal===normal));
      sides.push({key,normal,plane:z});
      faces[key] = {id,areaM2:Math.abs(a),centreM:[...centroid(xy,a),z]};
      return;
    }
    check(poly.length===4);
    const edge = ring(poly).find(([p,q])=>near(p[2],0) && near(q[2],0));
    check(edge);
    const [a,b] = edge;
    const axis = near(a[0],b[0]) ? 0 : 1, u = 1-axis;
    const delta = b[u]-a[u];
    const normal = 2*axis+Number((axis===0?delta:-delta)>0);
    const plane = a[axis];
    const lo = Math.min(a[u],b[u]), hi = Math.max(a[u],b[u]);
    check(near(b[axis],plane) && hi-lo>1e-7);
    const j = poly.indexOf(a);
    check(same(poly[(j+2)%4],[b[0],b[1],h]) && same(poly[(j+3)%4],[a[0],a[1],h]));
    const k = walls.findIndex(([p,q])=>near(p[axis],plane) && near(q[axis],plane) &&
      (q[u]-p[u])*delta>0 && Math.min(p[u],q[u])<=lo+1e-7 && Math.max(p[u],q[u])>=hi-1e-7);
    check(k>=0);
    covered[k].push([lo,hi]);
    sides.push({key,normal,plane,u,lo,hi});
    faces[key] = {id,areaM2:(hi-lo)*h,centreM:[(a[0]+b[0])/2,(a[1]+b[1])/2,h/2]};
  });
  check(sides.some(s=>s.normal===4) && sides.some(s=>s.normal===5));
  walls.forEach(([p,q],i)=>{
    const u = near(p[0],q[0]) ? 1 : 0;
    let end = Math.min(p[u],q[u]);
    for (const [lo,hi] of covered[i].sort((a,b)=>a[0]-b[0])) {
      check(near(lo,end));
      end = hi;
    }
    check(near(end,Math.max(p[u],q[u])));
  });
  function locate(p,normal) {
    const matches = sides.filter(s=>s.normal===normal && near(p[Math.floor(normal/2)],s.plane) &&
      (s.u===undefined || (p[s.u]>s.lo && p[s.u]<s.hi)));
    check(matches.length<=1);
    return matches[0]?.key;
  }
  return {faces,locate};
}
