// SPDX-License-Identifier: Apache-2.0
import * as THREE from "three";
import { kernelToScene, MM, type Vec3Tuple } from "./coords";
import type { ViewerPalette } from "./viewer-colors";
import { particleFragment, particleVertex } from "./flow-particle-shaders";

/** A reviewed, immutable, rectilinear field. Distances are model metres.
 * Velocities are cell-centred, X fastest, then Y, Z. Times are solver seconds. */
export interface FlowParticleSeries {
  readonly originM: readonly number[];
  readonly widths: readonly (readonly number[])[];
  readonly frames: readonly {
    readonly endS: number;
    readonly velocitiesMps: readonly (readonly number[])[];
  }[];
}

function triple(v: readonly number[]): v is Vec3Tuple {
  return v.length === 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

/** XYZ velocities fill RGB. Store the three graded centre axes and frame
 * clock in the otherwise unused alpha channel. One upload per series. */
export function packParticleField({ originM, widths, frames }: FlowParticleSeries) {
  const [x, y, z] = widths;
  const start = frames[0]?.endS;
  if (!triple(originM) || widths.length !== 3 || !x || !y || !z || !x.length || !y.length || !z.length ||
      frames.length < 2 || frames.length > 256 || start === undefined || !Number.isFinite(start)) return null;
  const cells = x.length * y.length * z.length;
  const total = frames.length * cells;
  if (cells > 50_000 || total > 500_000) return null;
  const count = Math.max(total, x.length + y.length + z.length + frames.length);
  const columns = Math.ceil(Math.sqrt(count)), rows = Math.ceil(count / columns);
  const data = new Float32Array(4 * columns * rows);
  const spans: number[] = [];
  let index = 3;
  for (const axis of widths) {
    let extent = 0, previous = 0;
    for (const pitch of axis) {
      const centre = Math.fround(extent + pitch / 2);
      if (!(pitch > 0 && Number.isFinite(centre) && centre > previous)) return null;
      data[index] = previous = centre;
      index += 4;
      extent += pitch;
    }
    spans.push(extent);
  }
  if (!triple(spans) || !spans.every(n => Number.isFinite(Math.fround(n)))) return null;
  let offset = 0, peak = 0, elapsed = -1;
  for (const frame of frames) {
    const seconds = Math.fround(frame.endS - start);
    if (!(Number.isFinite(seconds) && seconds > elapsed) || frame.velocitiesMps.length !== cells) return null;
    data[index] = elapsed = seconds;
    index += 4;
    for (const v of frame.velocitiesMps) {
      if (!triple(v)) return null;
      peak = Math.max(peak, Math.hypot(...v));
      data[offset] = v[0];
      data[offset + 1] = v[1];
      data[offset + 2] = v[2];
      offset += 4;
    }
  }
  if (!Number.isFinite(Math.fround(peak))) return null;
  const [a, b, c] = originM;
  const origin = new THREE.Vector3(...kernelToScene(a / MM, b / MM, c / MM));
  const size = new THREE.Vector3(...spans);
  const shape = new THREE.Vector4(x.length, y.length, z.length, frames.length);
  return { data, columns, rows, origin, size, shape, peak, start };
}

type Packed = NonNullable<ReturnType<typeof packParticleField>>;

/** Draw only in the live analysis pass. Scrubbing has the same result
 * regardless of the frame rate or the path taken through the timeline. */
export class FlowParticles {
  readonly scene = new THREE.Scene();
  readonly bounds: THREE.Box3;
  private readonly texture: THREE.DataTexture;
  private readonly time = { value: 0 };
  private readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;

  static create(series: FlowParticleSeries, palette: Pick<ViewerPalette, "axes">, software = false) {
    const packed = packParticleField(series);
    return packed ? new FlowParticles(series, packed, palette, software) : null;
  }

  private constructor(readonly series: FlowParticleSeries, packed: Packed, palette: Pick<ViewerPalette, "axes">, software: boolean) {
    const { data, columns, rows, shape, origin, size, peak } = packed;
    this.texture = new THREE.DataTexture(data, columns, rows, THREE.RGBAFormat, THREE.FloatType);
    this.texture.needsUpdate = true;
    const diameter = { value: 46 };
    const material = new THREE.ShaderMaterial({
      vertexShader: particleVertex, fragmentShader: particleFragment,
      uniforms: {
        field: { value: this.texture }, shape: { value: shape }, span: { value: size },
        slow: { value: palette.axes[2] }, medium: { value: palette.axes[1] }, fast: { value: palette.axes[0] },
        peak: { value: peak }, seconds: this.time, diameter,
      },
      transparent: true, depthWrite: false, toneMapped: false, clipping: true,
    });
    // A stable low-discrepancy distribution in the volume. The vertex
    // shader advances it. Never rebuild particle buffers as time changes.
    const geometry = new THREE.BufferGeometry();
    const seeds = new Float32Array(3 * (software ? 640 : 1536));
    for (let i = 1; i <= seeds.length / 3; i++) {
      seeds.set([(i * Math.sqrt(2)) % 1, (i * Math.sqrt(3)) % 1, (i * Math.sqrt(5)) % 1], 3 * (i - 1));
    }
    geometry.setAttribute("position", new THREE.BufferAttribute(seeds, 3));
    const points = this.points = new THREE.Points(geometry, material);
    points.onBeforeRender = renderer => { diameter.value = 46 * renderer.getPixelRatio(); };
    points.position.copy(origin);
    points.rotation.x = -Math.PI / 2;
    geometry.boundingBox = new THREE.Box3(new THREE.Vector3(), size);
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
    points.updateMatrixWorld();
    this.bounds = geometry.boundingBox.clone().applyMatrix4(points.matrixWorld);
    this.scene.add(points);
  }

  seek(seconds: number): boolean {
    const first = this.series.frames[0], last = this.series.frames.at(-1);
    this.points.visible = !!first && !!last && seconds >= first.endS && seconds <= last.endS;
    if (this.points.visible && first) this.time.value = seconds - first.endS;
    return this.points.visible;
  }

  dispose() {
    this.texture.dispose();
    this.points.geometry.dispose();
    this.points.material.dispose();
    this.scene.clear();
  }
}
