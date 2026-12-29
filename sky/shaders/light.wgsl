// How much cloud lies between every point and the sun, the open sky and the ground.
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var field: texture_3d<f32>;
@group(0) @binding(3) var out: texture_storage_3d<rgba16float, write>;
@group(0) @binding(4) var<uniform> P: vec4f;       // first slice, slice stride, far field?, unused
@group(0) @binding(5) var skip0: texture_storage_3d<rgba16float, write>;
@group(0) @binding(6) var skipT: texture_3d<f32>;
@group(0) @binding(7) var shadowO: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var lin: sampler;

@group(0) @binding(9) var auxT: texture_3d<f32>;

// ---- distance to the cloud's surface
// The water in the air is soft and smeared. Turning it into a true distance (hundreds of metres,
// positive inside) lets fine detail be carved at its real size. Done one axis at a time, looking
// five cells each way. The same sweep finds how thick the cloud is nearby.
const EDGE = 0.30;
@group(0) @binding(10) var passT: texture_3d<f32>;
fn around(i: vec3i, axis: i32, k: i32) -> vec3i {
  let n = vec3i(vec3u(NX, NY, NZ)); var j = i; j[axis] += k;
  return vec3i((j.x + n.x) % n.x, clamp(j.y, 0, n.y - 1), (j.z + n.z) % n.z);
}
// Where along this axis the water first drops below the edge, to a fraction of a cell, squared.
// Without the fraction, distant clouds show the grid as fine horizontal steps.
fn crossing(k: i32, inside: f32, outside: f32) -> f32 {
  let d = f32(k - 1) + sat((inside - EDGE) / max(inside - outside, 1e-4)); return d * d;
}
@compute @workgroup_size(8, 8, 4)
fn depthX(@builtin(global_invocation_id) id: vec3u) {
  let i = vec3i(id); let c = textureLoad(field, i, 0).z / QREF;
  var m = select(36.0, 0.0, c < EDGE); var thick = textureLoad(passT, i, 0).x;      // thickness: from the frame before
  for (var s = -1; s <= 1; s += 2) {
    var last = c; var open = c >= EDGE;
    for (var k = 1; k <= 5; k++) {
      let j = around(i, 0, s * k); thick = max(thick, textureLoad(passT, j, 0).x);
      if (open) { let q = textureLoad(field, j, 0).z / QREF; if (q < EDGE) { m = min(m, crossing(k, last, q)); open = false; } last = q; }
    }
  }
  textureStore(out, id, vec4f(m, thick, c, 0.0));
}
fn sweep(i: vec3i, axis: i32) -> vec4f {
  let me = textureLoad(passT, i, 0); var m = me.x; var thick = me.y;
  for (var s = -1; s <= 1; s += 2) {
    var last = me.z;
    for (var k = 1; k <= 5; k++) {
      let q = textureLoad(passT, around(i, axis, s * k), 0); thick = max(thick, q.y);
      if (q.z < EDGE) { if (last >= EDGE) { m = min(m, crossing(k, last, q.z)); } }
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
  let i = vec3i(id);
  let r = sweep(i, 2); let m = r.x; let thick = r.y;
  var g = vec3f(0.0);
  for (var k = 0; k < 3; k++) {
    g[k] = min(textureLoad(field, around(i, k, 1), 0).z, 1.6 * QREF) - min(textureLoad(field, around(i, k, -1), 0).z, 1.6 * QREF);
  }
  let s = textureLoad(field, id, 0);
  let c = min(s.z / QREF, 1.6);
  // Within a cell or so of the surface the slope of the water says exactly where it is.
  let near = clamp((c - EDGE) / max(length(g) / (2.0 * CELL * QREF), 1.0 / 700.0), -400.0, 130.0);
  let deep = sqrt(m);
  var d = select(mix(max(near, 0.0), deep * CELL, smoothstep(0.4, 1.4, deep)), near, c < EDGE);
  if (c < 0.02) { d = -400.0; }
  textureStore(out, id, vec4f(d * 0.01, textureLoad(auxT, id, 0).w, s.w, thick));
}

fn wet(uvw: vec3f) -> f32 {                         // average extinction of the coarse field
  let s = textureSampleLevel(field, samp, uvw, 0.0);
  if (P.z > 0.5) { return F.look.x * smoothstep(0.30, 0.95, s.z / QREF); }
  return F.look.x * (smoothstep(-0.1, 1.9, s.x) + 0.02 * s.z);
}
@compute @workgroup_size(8, 8, 4)
fn main(@builtin(global_invocation_id) id0: vec3u) {
  let id = vec3u(id0.xy, id0.z * u32(P.y) + u32(P.x));
  if (id.z >= NZ) { return; }
  let uvw = (vec3f(id) + 0.5) / DIM;
  var L = F.key.xyz;
  if (P.z > 0.5) { L = vec3f(L.x * 0.8387 + L.z * 0.5446, L.y, -L.x * 0.5446 + L.z * 0.8387); }
  var tau = 0.0; var t = 30.0; var dx = 60.0;
  for (var i = 0; i < 18; i++) {
    let q = uvw + L * (t + dx * 0.5) / BOXL;
    if (q.y > 1.0 || q.y < 0.0 || tau > 60.0) { break; }
    tau += wet(q) * dx; t += dx; dx *= 1.17;
  }
  // Sky visibility: straight up and four tilted directions.
  var up = 0.0;
  let c = array<vec3f, 5>(vec3f(0.0, 1.0, 0.0), vec3f(0.72, 0.69, 0.0), vec3f(-0.72, 0.69, 0.0), vec3f(0.0, 0.69, 0.72), vec3f(0.0, 0.69, -0.72));
  for (var k = 0; k < 5; k++) {
    var o = 0.0; t = 50.0; dx = 130.0;
    for (var i = 0; i < 4; i++) { o += wet(uvw + c[k] * (t + dx * 0.5) / BOXL) * dx; t += dx; dx *= 1.9; }
    up += exp(-o * 0.16) * 0.2;
  }
  var dn = 0.0; t = 50.0; dx = 110.0;
  for (var i = 0; i < 4; i++) { dn += wet(uvw - vec3f(0.0, (t + dx * 0.5) / BOXL.y, 0.0)) * dx; t += dx; dx *= 1.8; }
  textureStore(out, id, vec4f(tau, up, exp(-dn * 0.16), 0.0));
}

// Largest cloud value in each 4x4x4 block, then in its neighbourhood, for skipping clear air.
@compute @workgroup_size(4, 4, 4)
fn blocks(@builtin(global_invocation_id) id: vec3u) {
  var m = 0.0;
  for (var k = 0u; k < 64u; k++) {
    let s = textureLoad(field, id * 4u + vec3u(k & 3u, (k >> 2u) & 3u, (k >> 4u) & 3u), 0);
    m = max(m, select(max(s.z, s.w * 0.6), s.x, P.z > 0.5));
  }
  textureStore(skip0, id, vec4f(m, 0.0, 0.0, 0.0));
}
@compute @workgroup_size(4, 4, 4)
fn spread(@builtin(global_invocation_id) id: vec3u) {
  let n = vec3i(textureDimensions(skipT)); var m = 0.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    var j = vec3i(id) + vec3i(x, y, z);
    j = vec3i((j.x + n.x) % n.x, clamp(j.y, 0, n.y - 1), (j.z + n.z) % n.z);
    m = max(m, textureLoad(skipT, j, 0).x);
  } } }
  textureStore(skip0, id, vec4f(m, 0.0, 0.0, 0.0));
}

// Shadow the clouds cast on the air beneath them, stored on the plane of the cloud floor.
@compute @workgroup_size(8, 8)
fn shadow(@builtin(global_invocation_id) id: vec3u) {
  let n = vec2f(textureDimensions(shadowO));
  let uv = (vec2f(id.xy) + 0.5) / n;
  let p = vec3f(mix(-15000.0, 15000.0, uv.x), BOX0.y, mix(-8000.0, 20000.0, uv.y));
  var L = F.key.xyz; L.y = max(L.y, 0.04);
  let len = min(BOXL.y / L.y, 26000.0); let dx = len / 40.0;
  var tau = 0.0;
  for (var i = 0.5; i < 40.0; i += 1.0) {
    let q = p + L * i * dx;
    let e = edgeFade(q);
    if (e > 0.0) { tau += wet(gridUVW(q)) * dx * e; }
  }
  textureStore(shadowO, id.xy, vec4f(exp(-tau * 0.35), 0.0, 0.0, 0.0));
}
