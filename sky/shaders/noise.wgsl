// A tiling 128^3 noise volume, baked once.
// R: rolling low-frequency shape. G: cauliflower billows. B: fine billows. A: wind-torn wisps.
@group(0) @binding(1) var out: texture_storage_3d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> slab: vec4u;     // first slice of this job

fn wrapi(p: vec3i, n: i32) -> vec3i { return ((p % n) + n) % n; }

fn gradient(c: vec3i, f: vec3f, n: i32, salt: i32) -> f32 {
  let g = rnd3(wrapi(c, n) + salt) * 2.0 - 1.0;
  return dot(normalize(g + 1e-5), f);
}
fn perlin(p0: vec3f, n: i32, salt: i32) -> f32 {
  let p = p0 * f32(n); let i = vec3i(floor(p)); let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  var r: array<f32, 8>;
  for (var k = 0; k < 8; k++) {
    let o = vec3i(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    r[k] = gradient(i + o, f - vec3f(o), n, salt);
  }
  let a = mix(vec4f(r[0], r[2], r[4], r[6]), vec4f(r[1], r[3], r[5], r[7]), u.x);
  let b = mix(a.xz, a.yw, u.y);
  return mix(b.x, b.y, u.z) * 1.4;
}
// Inverted cell distance: round bumps that meet in sharp creases.
fn puffs(p0: vec3f, n: i32, salt: i32) -> f32 {
  let p = p0 * f32(n); let i = vec3i(floor(p)); let f = fract(p);
  var d = 9.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let o = vec3i(x, y, z);
    let q = vec3f(o) + rnd3(wrapi(i + o, n) + salt) - f;
    d = min(d, dot(q, q));
  } } }
  return sat(1.0 - sqrt(d));
}

// Round domes that meet in sharp creases, like the heads of a cauliflower.
fn domes(p0: vec3f, n: i32, salt: i32) -> f32 {
  let c = 1.0 - puffs(p0, n, salt); return sat(1.08 - 1.12 * c * c);
}

@compute @workgroup_size(8, 8, 4)
fn main(@builtin(global_invocation_id) id0: vec3u) {
  let id = id0 + vec3u(0u, 0u, slab.x);
  let p = (vec3f(id) + 0.5) / 128.0;

  var pf = 0.0; var amp = 0.5;
  for (var o = 0; o < 4; o++) { pf += amp * perlin(p, 3 << u32(o), 11 + o); amp *= 0.5; }
  let w0 = puffs(p, 4, 101) * 0.6 + puffs(p, 8, 102) * 0.28 + puffs(p, 16, 103) * 0.12;
  let shape = sat(remap(sat(pf + 0.5), 0.0, 1.0, w0 * 0.75, 1.0));

  let bill = domes(p, 5, 201) * 0.52 + domes(p, 10, 202) * 0.30 + domes(p, 20, 203) * 0.18;
  let fine = domes(p, 9, 301) * 0.48 + domes(p, 18, 302) * 0.32 + domes(p, 32, 303) * 0.20;

  // Wisps: ridged noise read through a swirling warp.
  let w = vec3f(perlin(p, 4, 401), perlin(p, 4, 402), perlin(p, 4, 403)) * 0.085;
  var ridge = 0.0; amp = 0.52;
  for (var o = 0; o < 4; o++) {
    let r = 1.0 - abs(perlin(fract(p + w), 4 << u32(o), 410 + o)) * 1.7;
    ridge += amp * sat(r) * sat(r); amp *= 0.5;
  }
  textureStore(out, id, vec4f(shape, bill, fine, sat(ridge)));
}
