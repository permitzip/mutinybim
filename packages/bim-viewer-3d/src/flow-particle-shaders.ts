// SPDX-License-Identifier: Apache-2.0
// One point per tracer. Integrate in model metres, before the viewer's axis conversion.
export const particleVertex = /* glsl */ `
#include <clipping_planes_pars_vertex>
uniform highp sampler2D field;
uniform ivec4 shape;
uniform vec3 span, slow, medium, fast;
uniform float seconds, peak, diameter;
varying vec3 paint;
varying vec2 heading;
varying float opacity;

vec4 sampleAt(int i) {
  int width = textureSize(field, 0).x;
  return texelFetch(field, ivec2(i % width, i / width), 0);
}

// Fractional index between the nearest pair of centres. Clamp outside
// the outer centres. Works for singleton axes and uneven frame clocks.
float slot(float p, int start, int size) {
  if (size == 1) return 0.;
  int lo = 0, hi = size - 1;
  for (int k = 0; k < 16 && hi - lo > 1; k++) {
    int m = (lo + hi) / 2;
    if (sampleAt(start + m).a <= p) lo = m;
    else hi = m;
  }
  float a = sampleAt(start + lo).a, b = sampleAt(start + hi).a;
  return float(lo) + clamp((p - a) / (b - a), 0., 1.);
}

vec3 rowAt(int i, int dx, float x) {
  return mix(sampleAt(i).rgb, sampleAt(i + dx).rgb, x);
}
vec3 planeAt(int i, ivec3 d, vec3 w) {
  return mix(rowAt(i, d.x, w.x), rowAt(i + d.y, d.x, w.x), w.y);
}
vec3 volumeAt(int i, ivec3 d, vec3 w) {
  return mix(planeAt(i, d, w), planeAt(i + d.z, d, w), w.z);
}
vec3 velocity(vec3 p, float t) {
  int xy = shape.x + shape.y;
  vec4 u = vec4(slot(p.x, 0, shape.x), slot(p.y, shape.x, shape.y),
                slot(p.z, xy, shape.z), slot(t, xy + shape.z, shape.w));
  ivec4 i = ivec4(u);
  ivec4 stepSize = ivec4(1, shape.x, shape.x * shape.y, shape.x * shape.y * shape.z);
  ivec4 d = (min(i + 1, shape - 1) - i) * stepSize;
  int j = i.x + stepSize.y * i.y + stepSize.z * i.z + stepSize.w * i.w;
  vec4 w = fract(u);
  return mix(volumeAt(j, d.xyz, w.xyz), volumeAt(j + d.w, d.xyz, w.xyz), w.w);
}
bool outside(vec3 p) {
  return any(lessThan(p, vec3(0.))) || any(greaterThan(p, span));
}

void main() {
  // Stagger births and fade on both ends of each short path. No flow
  // is assumed before the first solution. Never wrap an escaping point.
  float life = 2.4;
  float cycle = seconds / life + fract(float(gl_VertexID) * 0.618034);
  float phase = fract(cycle);
  vec3 p = fract(position + floor(cycle) * vec3(.75487767, .56984029, .438579)) * span;
  float age = min(seconds, phase * life);
  float h = age / 8.;
  float start = seconds - age;
  gl_Position = vec4(2., 2., 2., 1.);
  gl_PointSize = 1.;
  for (int i = 0; i < 8; i++) {
    float t = start + float(i) * h;
    vec3 halfway = p + 0.5 * h * velocity(p, t);
    if (outside(halfway)) return;
    p += h * velocity(halfway, t + 0.5 * h);
    if (outside(p)) return;
  }
  vec3 v = velocity(p, seconds);
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.);
  vec4 clip = projectionMatrix * mvPosition;
  vec4 delta = projectionMatrix * modelViewMatrix * vec4(v, 0.);
  // Project the tangent in pixels. A path straight towards the eye is a dot.
  vec2 tangent = delta.xy * clip.w - clip.xy * delta.w;
  tangent.x *= projectionMatrix[1][1] / projectionMatrix[0][0];
  float relative = sqrt(clamp(length(v) / max(peak, 1e-12), 0., 1.));
  heading = tangent / max(length(tangent), 1e-7) * relative;
  paint = relative < .5 ? mix(slow, medium, 2. * relative) : mix(medium, fast, 2. * relative - 1.);
  opacity = smoothstep(0., .1, phase) * (1. - smoothstep(.82, 1., phase));
  gl_Position = clip;
  gl_PointSize = diameter;
  #include <clipping_planes_vertex>
}`;

export const particleFragment = /* glsl */ `
#include <clipping_planes_pars_fragment>
varying vec3 paint;
varying vec2 heading;
varying float opacity;
void main() {
  #include <clipping_planes_fragment>
  vec2 q = vec2(gl_PointCoord.x - .5, .5 - gl_PointCoord.y);
  vec2 tail = -.44 * heading;
  float s = clamp(dot(q, tail) / max(dot(tail, tail), .00001), 0., 1.);
  float d = length(q - s * tail);
  float r = mix(.043, .008, s);
  float a = (1. - smoothstep(r - .015, r + .015, d)) * (1. - .65 * s) * opacity;
  if (a <= 0.) discard;
  gl_FragColor = vec4(paint, a);
  #include <colorspace_fragment>
}`;
