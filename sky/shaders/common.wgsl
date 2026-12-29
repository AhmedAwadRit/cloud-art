// Shared by every shader. Grid constants (NX, NY, NZ, CELL, Y0) are prepended by gpu.js.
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
  high: vec4f,       // cirrus amount, supercooled layer?, star rotation, latitude (rad)
  flash: vec4f,      // lightning position, strength
  misc: vec4f,       // compass facing (rad), history valid, unused
  pcam: vec4f,       // last frame's position (m), wind at the sea (m/s)
  air: vec4f,        // camera within the drifting air: now (x,z), at the last weather step (x,z)
  opts: vec4f,       // detail level, light samples, step length, cloud base (m)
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

// The clouds live in air that drifts with the wind. The simulated block is 19.2 km across, wraps
// round at its sides and always has the viewer at its centre: as you fly, or as the wind blows,
// air left behind is recycled as new air ahead.
fn airOf(p: vec3f) -> vec3f { return p - vec3f(F.drift.x, 0.0, F.drift.y); }
fn gridUVW(p: vec3f) -> vec3f { return (airOf(p) - vec3f(0.0, Y0, 0.0)) / BOXL; }
fn tileOf(c: vec2f, viewer: vec2f) -> vec2f { return round((viewer - c) / BOXL.xz); }
fn cellAir(id: vec3u) -> vec3f {                     // where a cell is, in metres of drifting air
  let c = (vec3f(id) + 0.5) * CELL; let k = tileOf(c.xz, F.air.xy) * BOXL.xz;
  return vec3f(c.x + k.x, Y0 + c.y, c.z + k.y);
}
// 1 in the simulated air around the viewer, 0 in the distance, where the pattern takes over.
const NEAR0 = 0.84; const NEAR1 = 0.96;
fn nearness(p: vec3f) -> f32 {
  let q = abs(p.xz - F.cam.xz) / (BOXL.xz * 0.5); return fall(NEAR0, NEAR1, max(q.x, q.y));
}
// The pattern of clouds repeats every 19.2 km. Bending it, and thinning it in places, hides that.
// n is a blurred noise lookup at air / PATCH: any finer and it would squeeze clouds out of shape. Returns the place in the pattern (x, z) and how much is kept.
const PATCH = 76800.0;
fn patternAt(air: vec2f, n: vec4f) -> vec3f {
  let keep = mix(smoothstep(0.67, 0.75, n.g), 1.0, smoothstep(0.7, 1.0, F.env.z));
  return vec3f((air + (n.ra - vec2f(0.68, 0.44)) * 7000.0) / BOXL.xz, keep);
}
fn viewDir(uv: vec2f) -> vec3f {
  let n = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  return normalize(F.fwd.xyz + F.right.xyz * n.x * F.right.w + F.up.xyz * n.y * F.up.w);
}
