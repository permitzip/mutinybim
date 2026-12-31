// SPDX-License-Identifier: Apache-2.0
import * as THREE from "three";

// A refined mesh has >=14 cells per axis and <=50k dense cells, hence
// <=255 on its longest axis. Upload the actual upper edges in metres as
// fractions of each span. A uniform display grid would erase narrow solids.
export function fluidEdges(widths: readonly (readonly number[])[]) {
  const edges = new Float32Array(256*4).fill(1);
  widths.forEach((axis,d) => {
    if (axis.length>256) throw Error("Check refined room grid dimensions.");
    const span = axis.reduce((s,w) => s+w,0);
    let edge = 0;
    axis.forEach((w,i) => {
      const index = 4*i+d;
      edges[index] = (edge += w)/span;
      if (!(Number(edges[index]) > (edges[index-4] ?? 0))) throw Error("Check room cell resolution.");
    });
  });
  const texture = new THREE.DataTexture(edges,256,1,THREE.RGBAFormat,THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

export const fluidLookup = /* glsl */ `
#ifdef FLUID_CELLS
uniform highp sampler2D edges;
int cellAt(float x, int axis) {
  int cell = 0;
  for (int stride=128; stride>0; stride/=2) {
    int nextCell = cell + stride;
    if (x >= texelFetch(edges, ivec2(nextCell-1,0),0)[axis]) cell = nextCell;
  }
  return cell;
}
#endif
`;

// Use cell-constant finite-volume samples and interpolate only in time.
// The blue channel marks fluid. A zero temperature byte can still be air.
export function writeFluid(out: Uint8Array, indices: readonly number[], a: readonly number[], b: readonly number[],
  low: number, high: number) {
  const encode = (t: number) => low===high ? 128 : Math.round(255*(t-low)/(high-low));
  indices.forEach((cell,i) => {
    out[cell*4] = encode(a[i] ?? low);
    out[cell*4+1] = encode(b[i] ?? low);
    out[cell*4+2] = 255;
  });
}
