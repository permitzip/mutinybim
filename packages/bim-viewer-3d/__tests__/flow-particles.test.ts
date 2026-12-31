// SPDX-License-Identifier: Apache-2.0
import * as THREE from "three";
import { FlowParticles, packParticleField, type FlowParticleSeries } from "../src/flow-particles";

const palette = { axes: [new THREE.Color("red"), new THREE.Color("green"), new THREE.Color("blue")] } as const;
const series = {
  originM: [-4, 8, 1.2], widths: [[.5, 1.5], [2], [.25, .75]],
  frames: [3, 3.25, 7].map((endS, i) => ({
    endS,
    velocitiesMps: [[1, 0, i], [-1, 0, i], [0, 1, i], [0, -1, i]],
  })),
} as const;

it("packs signed X-fastest samples, uneven cell centres and elapsed solver times into one texture", () => {
  const packed = packParticleField(series);
  expect(packed?.shape.toArray()).toEqual([2, 1, 2, 3]);
  expect(packed?.size.toArray()).toEqual([2, 2, 1]);
  expect(packed?.peak).toBeCloseTo(Math.sqrt(5));
  expect(packed?.data.filter((_, i) => i % 4 === 3).slice(0, 8))
    .toEqual(new Float32Array([.25, 1.25, 1, .125, .625, 0, .25, 4]));
  expect(packed?.data.slice(4, 7)).toEqual(new Float32Array([-1, 0, 0]));
  expect(packed?.data.slice(44, 47)).toEqual(new Float32Array([0, -1, 2]));
});

it("supports a still, singleton field without losing its time axis", () => {
  const single = packParticleField({
    ...series, widths: [[1], [2], [.25]],
    frames: [2, 3].map(endS => ({ endS, velocitiesMps: [[0, 0, 0]] })),
  });
  expect(single?.peak).toBe(0);
  expect(single?.data[19]).toBe(1);
});

it("refuses incomplete, nonphysical, ambiguous or oversized volumes before uploading", () => {
  const invalid: FlowParticleSeries[] = [
    { ...series, originM: [0, 0, NaN] },
    { ...series, widths: [[1], [-1], [2]] },
    { ...series, widths: [[1, 0], [2], [1, 1]] },
    { ...series, widths: [[], [1], [1]] },
    { ...series, widths: [[1, 2], [1], [1, 1, 1]] },
    { ...series, widths: [Array(51_000).fill(1), [1], [1]] },
    { ...series, frames: series.frames.slice(0, 1) },
    { ...series, frames: [...series.frames].reverse() },
    { ...series, frames: series.frames.map(f => ({ ...f, endS: 0 })) },
    { ...series, frames: series.frames.map(f => ({ ...f, velocitiesMps: [...f.velocitiesMps.slice(1), [NaN, 1, 2]] })) },
    { ...series, frames: series.frames.map(f => ({ ...f, velocitiesMps: [...f.velocitiesMps.slice(1), [1, 2]] })) },
  ];
  for (const input of invalid) expect(FlowParticles.create(input, palette)).toBeNull();
});

it("uses model axes, seeks in solver time without reuploading and releases GPU resources", () => {
  const field = FlowParticles.create(series, palette);
  const points = field?.scene.children[0];
  if (!field || !(points instanceof THREE.Points) || !(points.material instanceof THREE.ShaderMaterial))
    throw Error("Missing particle draw.");
  const texture = points.material.uniforms.field?.value;
  if (!(texture instanceof THREE.DataTexture)) throw Error("Missing field texture.");
  const uploads = texture.version;
  expect(field.bounds.min.x).toBeCloseTo(-4);
  expect(field.bounds.min.y).toBeCloseTo(1.2);
  expect(field.bounds.min.z).toBeCloseTo(-10);
  expect(field.bounds.max.y).toBeCloseTo(2.2);
  expect(field.bounds.max.z).toBeCloseTo(-8);
  expect(field.seek(4.25)).toBe(true);
  expect(points.material.uniforms.seconds?.value).toBe(1.25);
  expect(field.seek(8)).toBe(false);
  expect(points.visible).toBe(false);
  expect(field.seek(3)).toBe(true);
  expect(points.material.uniforms.seconds?.value).toBe(0);
  expect(points.visible).toBe(true);
  expect(texture.version).toBe(uploads);
  const release = jest.fn();
  texture.addEventListener("dispose", release);
  points.geometry.addEventListener("dispose", release);
  points.material.addEventListener("dispose", release);
  field.dispose();
  expect(release).toHaveBeenCalledTimes(3);
  expect(field.scene.children).toHaveLength(0);
});
