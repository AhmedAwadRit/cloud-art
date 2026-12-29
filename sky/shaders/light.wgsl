// The cloud's surface, and how much cloud lies between every point and the sun, sky and ground.
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var field: texture_3d<f32>;
@group(0) @binding(3) var out: texture_storage_3d<rgba16float, write>;
@group(0) @binding(4) var<uniform> P: vec4f;       // first slice, slice stride, repeating pattern?, unused
@group(0) @binding(5) var skip0: texture_storage_3d<rgba16float, write>;
@group(0) @binding(6) var skipT: texture_3d<f32>;
@group(0) @binding(7) var shadowO: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var farT: texture_3d<f32>;
@group(0) @binding(9) var auxT: texture_3d<f32>;
@group(0) @binding(10) var passT: texture_3d<f32>;
@group(0) @binding(11) var noiseT: texture_3d<f32>;
@group(0) @binding(12) var sRep: sampler;

// ---- distance to the cloud's surface
// The water in the air is soft and smeared. Turning it into a true distance (positive inside,
// negative outside) lets fine detail be carved at its real size, and lets a ray through clear air
// take long steps safely. Done one axis at a time, looking five cells each way. The same sweep
// finds how thick the cloud is nearby.
const EDGE = 0.30;
fn wet3(i: vec3i) -> f32 { let s = textureLoad(field, i, 0); return select(s.z, s.x, P.z > 0.5) / QREF; }
fn around(i: vec3i, axis: i32, k: i32) -> vec3i {
  let n = vec3i(vec3u(NX, NY, NZ)); var j = i; j[axis] += k;
  return vec3i((j.x + n.x) % n.x, clamp(j.y, 0, n.y - 1), (j.z + n.z) % n.z);
}
// How far along this axis the surface lies, to a fraction of a cell, squared. Without the
// fraction, distant clouds show the grid as fine horizontal steps.
fn crossing(k: i32, a: f32, b: f32) -> f32 {
  let d = f32(k - 1) + sat((a - EDGE) / select(a - b, 1e-4, abs(a - b) < 1e-4)); return d * d;
}
@compute @workgroup_size(8, 8, 4)
fn depthX(@builtin(global_invocation_id) id: vec3u) {
  let i = vec3i(id); let c = wet3(i); let inside = c >= EDGE;
  var m = 36.0; var thick = textureLoad(passT, i, 0).x;      // thickness: from the frame before
  for (var s = -1; s <= 1; s += 2) {
    var last = c;
    for (var k = 1; k <= 5; k++) {
      let j = around(i, 0, s * k); thick = max(thick, textureLoad(passT, j, 0).x);
      let q = wet3(j); if ((q >= EDGE) != inside) { m = min(m, crossing(k, last, q)); break; } last = q;
    }
  }
  textureStore(out, id, vec4f(m, thick, c, 0.0));
}
fn sweep(i: vec3i, axis: i32) -> vec4f {
  let me = textureLoad(passT, i, 0); let inside = me.z >= EDGE; var m = me.x; var thick = me.y;
  for (var s = -1; s <= 1; s += 2) {
    var last = me.z; var open = true;
    for (var k = 1; k <= 5; k++) {
      let q = textureLoad(passT, around(i, axis, s * k), 0); thick = max(thick, q.y);
      if (!open) { continue; }
      if ((q.z >= EDGE) != inside) { m = min(m, crossing(k, last, q.z)); open = false; }
      else { m = min(m, q.x + f32(k * k)); }
      last = q.z;
    }
  }
  return vec4f(m, thick, me.z, 0.0);
}
@compute @workgroup_size(8, 8, 4)
fn depthY(@builtin(global_invocation_id) id: vec3u) { textureStore(out, id, sweep(vec3i(id), 1)); }
@compute @workgroup_size(8, 8, 4)
fn shape(@builtin(global_invocation_id) id: vec3u) {
  let i = vec3i(id); let r = sweep(i, 2);
  var g = vec3f(0.0);
  for (var k = 0; k < 3; k++) { g[k] = min(wet3(around(i, k, 1)), 1.6) - min(wet3(around(i, k, -1)), 1.6); }
  let c = min(wet3(i), 1.6);
  // Within a cell or so of the surface the slope of the water says exactly where it is.
  let near = (c - EDGE) / max(length(g) / (2.0 * CELL), 1.0 / 900.0);
  let deep = sqrt(r.x) * CELL * select(-1.0, 1.0, c >= EDGE);
  let d = mix(clamp(near, -1.2 * CELL, 1.2 * CELL), deep, select(smoothstep(0.4, 1.4, sqrt(r.x)), 1.0, c < 0.02));
  let far = P.z > 0.5;
  let s = textureLoad(field, id, 0);
  let wisp = select(textureLoad(auxT, id, 0).w, s.y, far);
  textureStore(out, id, vec4f(d * 0.01, wisp, select(s.w, 0.0, far), r.y));
}

// ---- light
fn wet(uvw: vec3f) -> f32 {                         // average extinction of the smooth cloud
  let s = textureSampleLevel(field, samp, uvw, 0.0);
  return F.look.x * (smoothstep(0.2, 2.2, s.x) + 0.02 * s.z);
}
@compute @workgroup_size(8, 8, 4)
fn main(@builtin(global_invocation_id) id0: vec3u) {
  let id = vec3u(id0.xy, id0.z * u32(P.y) + u32(P.x));
  if (id.z >= NZ) { return; }
  let uvw = (vec3f(id) + 0.5) / DIM;
  let L = F.key.xyz;
  var tau = 0.0; var t = 0.0; var dx = 60.0;
  for (var i = 0; i < 20; i++) {
    let q = uvw + L * (t + dx * 0.5) / BOXL;
    if (q.y > 1.0 || q.y < 0.0 || tau > 60.0) { break; }
    tau += wet(q) * dx; t += dx; dx *= 1.17;
  }
  // Sky visibility: straight up and four tilted directions.
  var up = 0.0;
  let c = array<vec3f, 5>(vec3f(0.0, 1.0, 0.0), vec3f(0.72, 0.69, 0.0), vec3f(-0.72, 0.69, 0.0), vec3f(0.0, 0.69, 0.72), vec3f(0.0, 0.69, -0.72));
  for (var k = 0; k < 5; k++) {
    var o = 0.0; t = 30.0; dx = 130.0;
    for (var i = 0; i < 4; i++) { o += wet(uvw + c[k] * (t + dx * 0.5) / BOXL) * dx; t += dx; dx *= 1.9; }
    up += exp(-o * 0.12) * 0.2;
  }
  var dn = 0.0; t = 30.0; dx = 110.0;
  for (var i = 0; i < 4; i++) { dn += wet(uvw - vec3f(0.0, (t + dx * 0.5) / BOXL.y, 0.0)) * dx; t += dx; dx *= 1.8; }
  textureStore(out, id, vec4f(tau, up, exp(-dn * 0.12), 0.0));
}

// ---- clear air
// Blocks of eight cells: 0 where there is any cloud or rain, otherwise how many blocks away it is.
@compute @workgroup_size(4, 4, 4)
fn blocks(@builtin(global_invocation_id) id: vec3u) {
  var hit = false; let lim = vec3u(NX, NY, NZ);
  for (var k = 0u; k < 64u; k++) {                  // every other cell: surfaces reach further than one cell
    let j = min(id * 8u + vec3u(k & 3u, (k >> 2u) & 3u, (k >> 4u) & 3u) * 2u, lim - 1u);
    let s = textureLoad(field, j, 0); hit = hit || s.x * 100.0 > -2.0 * CELL - 60.0 || s.z > 0.02;
  }
  textureStore(skip0, id, vec4f(select(6.0, 0.0, hit), 0.0, 0.0, 0.0));
}
@compute @workgroup_size(4, 4, 4)
fn spread(@builtin(global_invocation_id) id: vec3u) {
  let n = vec3i(textureDimensions(skipT)); var m = 6.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    var j = vec3i(id) + vec3i(x, y, z);
    j = vec3i((j.x + n.x) % n.x, clamp(j.y, 0, n.y - 1), (j.z + n.z) % n.z);
    m = min(m, textureLoad(skipT, j, 0).x + f32(any(vec3i(x, y, z) != vec3i(0))));
  } } }
  textureStore(skip0, id, vec4f(m, 0.0, 0.0, 0.0));
}

// Shadow the clouds cast on the sea and the air beneath them, for 19 km each way.
@compute @workgroup_size(8, 8)
fn shadow(@builtin(global_invocation_id) id: vec3u) {
  let n = vec2f(textureDimensions(shadowO));
  let uv = (vec2f(id.xy) + 0.5) / n;
  let p = vec3f(F.cam.x + (uv.x - 0.5) * 38400.0, 0.0, F.cam.z + (uv.y - 0.5) * 38400.0);
  var L = F.key.xyz; L.y = max(L.y, 0.05);
  let t0 = Y0 / L.y; let len = min(BOXL.y / L.y, 30000.0); let dx = len / 48.0;
  var tau = 0.0;
  for (var i = 0.5; i < 48.0; i += 1.0) {
    let q = p + L * (t0 + i * dx); let g = gridUVW(q); let w = nearness(q);
    if (w > 0.0) { tau += wet(g) * dx * w; }
    if (w < 1.0) {
      let a = airOf(q).xz; let pat = patternAt(a, textureSampleLevel(noiseT, sRep, vec3f(a.x, 7000.0, a.y) / PATCH, 3.0));
      let s = textureSampleLevel(farT, samp, vec3f(pat.x, g.y, pat.y), 0.0);
      tau += F.look.x * smoothstep(0.2, 2.2, s.x - (1.0 - pat.z) * 7.0) * dx * (1.0 - w);
    }
    if (tau > 30.0) { break; }
  }
  textureStore(shadowO, id.xy, vec4f(exp(-tau * 0.35), 0.0, 0.0, 0.0));
}
