// Shared by every shader. Grid constants (NX, NY, NZ, CELL, BOX0) are prepended by gpu.js.
const PI = 3.14159265359;
const DIM = vec3f(f32(NX), f32(NY), f32(NZ));
const BOXL = DIM * CELL;
const QREF = 0.8;                 // g/kg of cloud water that counts as solid cloud

struct Frame {
  cam: vec4f,        // position (m), real time (s)
  right: vec4f,      // xyz, tan(half fov x)
  up: vec4f,         // xyz, tan(half fov y)
  fwd: vec4f,        // xyz, frame index
  pRight: vec4f, pUp: vec4f, pFwd: vec4f,   // last frame's camera
  res: vec4f,        // output w,h, cloud buffer w,h
  low: vec4f,        // ray buffer w,h, sub-pixel jitter x,y
  sun: vec4f,        // direction, irradiance above the atmosphere
  moon: vec4f,
  key: vec4f,        // the light that shades clouds (sun by day, moon by night)
  drift: vec4f,      // how far the grid has blown (x,z), change since last frame (x,z)
  sim: vec4f,        // dt (s), hold, turbulence, simulated time (s)
  wind: vec4f,       // wind (x,z) m/s, convection, rain
  env: vec4f,        // settle rate, nature rate, far cloud amount, haze
  phase: vec4f,      // droplet phase function: gHG, gD, alpha, wD
  look: vec4f,       // extinction per metre, exposure compensation, light steps, max steps
  high: vec4f,       // cirrus amount, unused, star rotation, latitude (rad)
  flash: vec4f,      // lightning position, strength
  misc: vec4f,       // compass facing (rad), history valid, dawn/dusk switch, moon lit
};
@group(0) @binding(0) var<uniform> F: Frame;

fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn remap(x: f32, a: f32, b: f32, c: f32, d: f32) -> f32 { return c + (x - a) * (d - c) / (b - a); }
fn fall(a: f32, b: f32, x: f32) -> f32 { return 1.0 - smoothstep(a, b, x); }

fn pcg3(v0: vec3u) -> vec3u {
  var v = v0 * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
fn rnd3(p: vec3i) -> vec3f { return vec3f(pcg3(bitcast<vec3u>(p))) * (1.0 / 4294967296.0); }

// World metres -> grid texture coordinates. The grid rides along with the wind.
fn gridUVW(p: vec3f) -> vec3f {
  return (p - BOX0 - vec3f(F.drift.x, 0.0, F.drift.y)) / BOXL;
}
// Clouds fade out at the walls of the simulated block of air.
fn edgeFade(p: vec3f) -> f32 {
  let q = (p - BOX0) / BOXL;
  let x = smoothstep(0.0, 0.05, q.x) * fall(0.95, 1.0, q.x);
  let z = smoothstep(0.0, 0.10, q.z) * fall(0.90, 1.0, q.z);
  return x * z * fall(0.96, 1.0, q.y) * step(0.0, q.y);
}
fn boxHit(o: vec3f, d: vec3f) -> vec2f {
  let inv = 1.0 / select(d, vec3f(1e-6), abs(d) < vec3f(1e-6));
  let a = (BOX0 - o) * inv; let b = (BOX0 + BOXL - o) * inv;
  let lo = min(a, b); let hi = max(a, b);
  return vec2f(max(max(lo.x, lo.y), max(lo.z, 0.0)), min(hi.x, min(hi.y, hi.z)));
}
fn viewDir(uv: vec2f) -> vec3f {
  let n = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  return normalize(F.fwd.xyz + F.right.xyz * n.x * F.right.w + F.up.xyz * n.y * F.up.w);
}
