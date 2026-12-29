// Today's pattern of clouds: where the wider weather wants them. Written a few
// slices per frame, so clouds in it grow and fade over their own life cycles.
struct Seed {
  a: vec4f,   // kind, amount, base (m), top (m)
  b: vec4f,   // size (m), height / width, seed, life phase
  c: vec4f,   // first slice, wispiness, layer thickness (m), second layer amount
};
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var noiseT: texture_3d<f32>;
@group(0) @binding(3) var out: texture_storage_3d<rgba16float, write>;
@group(0) @binding(4) var<uniform> S: Seed;

fn wrap2(c: vec2i, n: vec2i) -> vec2i { return ((c % n) + n) % n; }

// Heaped clouds: each is a pile of puffs, wide at the base and narrowing upwards.
fn heaps(p: vec3f, cellSize: f32, amount: f32, salt0: i32) -> vec2f {
  let n = vec2i(round(BOXL.xz / cellSize));
  let c = vec2i(floor(p.xz / cellSize));
  let base = S.a.z; let salt = salt0 + i32(S.b.z * 97.0);        // a new seed is a new arrangement
  var best = 0.0; var second = 0.0;
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let cc = c + vec2i(i, j); let id = wrap2(cc, n);
    let h = rnd3(vec3i(id, salt)); let g = rnd3(vec3i(id, salt + 57));
    if (h.x > amount) { continue; }
    let life = fract(S.b.w * (0.7 + 0.6 * g.z) + g.x);
    let size = S.b.x * (0.45 + 0.85 * g.y * g.y + 0.2 * h.x) * (0.45 + 0.62 * sin(PI * life));
    let ctr = (vec2f(cc) + 0.2 + 0.6 * h.yz) * cellSize;
    let away = p.xz - ctr;
    if (dot(away, away) > size * size * 3.2) { continue; }
    let tall = size * S.b.y * (0.6 + 0.8 * g.x);
    // A heap is a wide flat foot with several turrets boiling up from it: columns that narrow at
    // the waist, swell again at the head, and are studded with smaller puffs.
    let foot = (p - vec3f(ctr.x, base + size * 0.22, ctr.y)) / vec3f(size * 0.80, size * 0.56, size * 0.74);
    let slab = 1.0 - length(foot);
    if (slab > best) { second = best; best = slab; }
    for (var k = 0; k < 5; k++) {
      let u = rnd3(vec3i(id * 31 + k, salt + 9)); let w = rnd3(vec3i(id * 17 - k, salt + 23));
      let side = f32(k > 0);
      let off = side * (0.20 + 0.42 * sqrt(u.z)) * size;
      let tr = size * mix(0.46, 0.24 + 0.22 * w.x, side);
      let ht = max(tall * mix(1.0, 0.30 + 0.62 * w.y, side) * (1.0 - 0.35 * off / size) - tr * 0.6, tr * 0.2);
      let at = ctr + vec2f(cos(u.y * 6.2832), sin(u.y * 6.2832)) * off;
      let lean = (u.xz - 0.5) * ht * 0.4;
      let hc = sat((p.y - base - tr * 0.6) / ht);
      let r = tr * (1.12 - 0.42 * hc + 0.34 * smoothstep(0.60, 1.0, hc));
      let f = 1.0 - length(p - vec3f(at.x + lean.x * hc, base + tr * 0.6 + hc * ht, at.y + lean.y * hc)) / r;
      if (f > best) { second = best; best = f; } else { second = max(second, f); }
      for (var m = 0; m < 4; m++) {
        let v = rnd3(vec3i(id * 13 + k * 7 + m, salt + 71 + m));
        let hk = 0.30 + 0.72 * v.x; let ang = v.y * 6.2832; let pr = tr * (0.34 + 0.34 * v.z);
        let c = vec3f(at.x + lean.x * hk + cos(ang) * tr * 0.72, base + tr * 0.6 + hk * ht, at.y + lean.y * hk + sin(ang) * tr * 0.72);
        let fk = 1.0 - length(p - c) / pr;
        if (fk > best) { second = best; best = fk; } else { second = max(second, fk); }
      }
    }
  } }
  return vec2f(best + 0.35 * max(second, 0.0), best);
}
// Rolls and cells of a layer cloud: convection turning over in a thin sheet.
fn sheet(p: vec3f, scale: f32, amount: f32) -> vec2f {
  let q = vec3f(p.x, S.b.z * 733.0 + S.b.w * 900.0, p.z);
  let big = textureSampleLevel(noiseT, samp, q / 6400.0, 0.0);
  let bend = (vec3f(big.r, 0.0, big.g) - 0.42) * 900.0;
  let cell = textureSampleLevel(noiseT, samp, (q + bend).zyx / scale + 0.37, 0.0).g;
  let sm = textureSampleLevel(noiseT, samp, (q + bend) / (scale * 0.5) + 0.71, 0.0).g;
  let f = (cell - 0.46) * 2.1 + (sm - 0.46) * 0.8 + (big.r - 0.36) * 1.5 + (amount - 0.5) * 1.5;
  return vec2f(f, cell * 0.7 + sm * 0.3);
}

@compute @workgroup_size(8, 8, 4)
fn main(@builtin(global_invocation_id) id0: vec3u) {
  let id = id0 + vec3u(0u, 0u, u32(S.c.x));
  if (id.z >= NZ) { return; }
  let g = (vec3f(id) + 0.5) * CELL;
  let y = BOX0.y + g.y;
  let kind = i32(S.a.x);
  // Wobble the lookup so no puff is a perfect ball.
  let n1 = textureSampleLevel(noiseT, samp, g / 3200.0 + S.b.z * 0.13, 0.0);
  let n2 = textureSampleLevel(noiseT, samp, g.zyx / 1600.0 + S.b.z * 0.29, 0.0);
  let warp = (vec3f(n1.r, n2.r, n1.g) - vec3f(0.35, 0.35, 0.45)) * 420.0;
  let p = vec3f(g.x, y, g.z) + warp;
  let base = S.a.z + (n1.r - 0.35) * 90.0;
  var q = 0.0; var wisp = S.c.y; var far = 0.0;      // far: the part that may repeat to the horizon

  if (kind == 1 || kind == 3) {                          // heaps, towers, storm
    let f = heaps(p, 3200.0, S.a.y, 7);
    var c = f.x;
    if (kind == 1) { c = max(c, heaps(p + vec3f(900.0, 0.0, 1300.0), 1600.0, S.a.y * 0.55, 91).x * 0.8); }
    q = smoothstep(0.0, 0.42, c + (n2.g - 0.45) * 0.22 * sat(c * 5.0)) * mix(0.75, 1.5, sat((y - base) / 1800.0));
    q *= smoothstep(base - 50.0, base + 70.0, y);
    far = q;
    if (kind == 3) {                                     // the great tower and its anvil
      let mid = BOXL.xz * vec2f(0.40 + 0.16 * fract(S.b.z * 7.31), 0.56);
      let d = p.xz - mid; let h = sat((y - base) / (S.a.w - base));
      let r = length(d * vec2f(1.0, 1.15));
      let tower = 1.0 - r / mix(2900.0, 1900.0, smoothstep(0.0, 0.7, h)) + (n1.g - 0.45) * 0.9;
      let anvilR = length((d - vec2f(1500.0, 0.0)) * vec2f(0.72, 1.05));
      let anvil = (1.0 - anvilR / 4700.0 + (n1.a - 0.4) * 0.5) * smoothstep(0.76, 0.90, h) * fall(0.94, 1.0, h);
      let body = smoothstep(0.0, 0.45, tower) * smoothstep(0.0, 0.03, h) * fall(0.92, 1.0, h) * 1.7;
      let ice = smoothstep(0.0, 0.5, anvil) * 0.85;
      wisp = max(wisp, sat(ice * 1.2 - body) * 0.85);
      q = max(q, max(body, ice));
      let shelf = sheet(g, 3200.0, 0.55);                // ragged low deck around it
      let floor_ = base + (0.55 - shelf.y) * 420.0;      // sagging pouches underneath
      let deck = smoothstep(0.0, 0.5, shelf.x + 0.55 - pow(abs(y - base - 210.0) / 430.0, 2.0)) * smoothstep(floor_ - 50.0, floor_ + 90.0, y) * 0.95;
      q = max(q, deck); far = max(far, deck);
    }
  }
  if (kind == 2 || S.c.w > 0.0) {                        // layer cloud
    let amount = select(S.c.w, S.a.y, kind == 2);
    let f = sheet(g, S.b.x, amount);
    let thick = S.c.z * (0.35 + 0.9 * sat(f.x));
    let ly = select(S.a.w, S.a.z, kind == 2) + S.c.z * 0.55 * (0.5 - f.y);
    let h = (y - ly) / thick;
    let prof = smoothstep(-0.10, 0.22, h) * fall(0.40, 1.0, h);
    q = max(q, smoothstep(-0.02, 0.55, f.x) * prof * 1.15); far = max(far, q);
  }
  textureStore(out, id, vec4f(q, wisp, far, 0.0));
}
