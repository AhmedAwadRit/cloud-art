// Puts the picture together: sky, sun, moon, stars, high cloud, the sea, then the clouds.
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var sRep: sampler;
@group(0) @binding(3) var skyT: texture_2d<f32>;
@group(0) @binding(4) var transT: texture_2d<f32>;
@group(0) @binding(5) var multiT: texture_2d<f32>;
@group(0) @binding(6) var cloudT: texture_2d<f32>;
@group(0) @binding(7) var noiseT: texture_3d<f32>;
@group(0) @binding(8) var<storage, read> amb: array<vec4f, 4>;
@group(0) @binding(9) var shadowT: texture_2d<f32>;
//#include atmo_lib

struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return V(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y));
}
fn dome(dir: vec3f) -> vec3f {
  let lat = asin(clamp(dir.y, -1.0, 1.0)); let az = atan2(dir.x, dir.z);
  let v = 0.5 + 0.5 * sign(lat) * sqrt(abs(lat) / (PI * 0.5));
  return textureSampleLevel(skyT, sRep, vec2f(az / (2.0 * PI) + 0.5 / 256.0, (v * 143.0 + 0.5) / 144.0), 0.0).rgb;
}
fn starField(d0: vec3f) -> vec3f {
  // Turn from the view into the fixed frame of the stars.
  let cf = cos(F.misc.x); let sf = sin(F.misc.x);
  let e = d0.x * cf + d0.z * sf; let n = -d0.x * sf + d0.z * cf;
  let cl = cos(F.high.w); let sl = sin(F.high.w);
  let v = vec3f(e, d0.y * cl - n * sl, d0.y * sl + n * cl);
  let ca = cos(F.high.z); let sa = sin(F.high.z);
  let d = vec3f(v.x * ca - v.y * sa, v.x * sa + v.y * ca, v.z);
  var L = vec3f(0.0);
  for (var k = 0; k < 2; k++) {
    let scale = select(150.0, 62.0, k == 0);
    let p = d * scale; let c = vec3i(floor(p));
    for (var j = 0; j < 8; j++) {
      let o = c + vec3i(j & 1, (j >> 1) & 1, (j >> 2) & 1) * vec3i(sign(fract(p) - 0.5));
      let h = rnd3(o + k * 77); let g = rnd3(o + 991 + k);
      if (g.x > 0.16) { continue; }
      let s = normalize((vec3f(o) + 0.2 + 0.6 * h));
      let a = distance(s, d) / 0.00072;
      let mag = pow(g.y, select(9.0, 6.0, k == 0)) * select(0.35, 1.0, k == 0);
      let tint = mix(vec3f(1.0, 0.78, 0.58), vec3f(0.72, 0.84, 1.0), smoothstep(0.1, 0.8, g.z));
      L += tint * mag * exp(-a * a * 0.9);
    }
  }
  let band = dot(d, normalize(vec3f(0.46, -0.72, 0.52)));
  let dust = textureSampleLevel(noiseT, sRep, d * 0.55, 0.0);
  let fine = textureSampleLevel(noiseT, sRep, d * 2.1, 0.0);
  let way = exp(-band * band * 26.0) * (0.35 + 0.9 * dust.r) * (0.55 + 0.6 * fine.r) * smoothstep(0.02, 0.10, abs(band + (dust.g - 0.45) * 0.24) + 0.03);
  return L * 1.1 + vec3f(0.80, 0.86, 1.0) * way * 0.018;
}
struct High { L: vec3f, a: f32 };
fn highCloud(dir: vec3f) -> High {
  var o = High(vec3f(0.0), 0.0);
  if (dir.y < 0.012) { return o; }
  let r0 = RG + F.cam.y * 0.001; let mu = dot(dir, F.key.xyz);
  let fade = smoothstep(0.012, 0.09, dir.y);
  // Cirrus: ice crystals combed by the jet stream near 9 km.
  if (F.high.x > 0.001) {
    let d = raySphere(r0, dir.y, RG + 9.0); let P = dir * d;
    let q = vec2f(P.x + F.sim.w * 0.016, P.z + F.sim.w * 0.004);
    let s = dot(q, vec2f(0.94, 0.34)); let c = dot(q, vec2f(-0.34, 0.94));
    let big = textureSampleLevel(noiseT, sRep, vec3f(s / 118.0, c / 84.0, 0.17), 0.0).r;
    let w1 = (textureSampleLevel(noiseT, sRep, vec3f(s / 74.0, c / 61.0, 0.61), 0.0).rg - 0.4) * 11.0;
    let lod = clamp(log2(d / 26.0), 0.0, 3.0);
    let f1 = textureSampleLevel(noiseT, sRep, vec3f(s / 57.0, (c + w1.x) / 23.0, 0.33), lod).a;
    let f2 = textureSampleLevel(noiseT, sRep, vec3f((s + w1.y) / 21.0, (c + w1.x) / 9.5, 0.79), lod).a;
    let f3 = textureSampleLevel(noiseT, sRep, vec3f((s + w1.y) / 6.1, (c + w1.x) / 3.9, 0.52), lod).a;
    let fib = smoothstep(0.10, 0.78, f1 * 0.52 + f2 * 0.33 + f3 * 0.15);
    let cover = smoothstep(1.02 - 0.86 * F.high.x, 1.36 - 0.74 * F.high.x, big + 0.24);
    let tau = cover * (0.10 * cover + fib * fib * 1.25) * (0.12 + 0.88 * F.high.x) * fade;
    let a = 1.0 - exp(-tau / clamp(dir.y * 1.3, 0.25, 1.0));
    let ang = acos(clamp(mu, -1.0, 1.0)) * 57.2958;
    let ice = 0.62 * (0.75 / (4.0 * PI)) * 1.0 + 0.55 * (1.0 - 0.5625) / (4.0 * PI * pow(1.5625 - 1.5 * mu, 1.5));
    let halo = vec3f(1.0, 0.82, 0.66) * exp(-pow((ang - 21.8) / 0.55, 2.0)) + vec3f(0.75, 0.9, 1.0) * exp(-pow(max(ang - 22.4, 0.0) / 2.4, 2.0)) * step(22.0, ang) * 0.6;
    let sunT = trans(RG + 9.0, F.key.y);
    let L = F.key.w * sunT * (ice * 2.6 + halo * 0.10 * smoothstep(0.35, 0.9, F.high.x)) + amb[0].rgb * 0.62;
    o.L = L * a; o.a = a;
  }
  // Air in front of the high cloud.
  let T = trans(r0, dir.y) / max(trans(RG + 9.0, dir.y), vec3f(1e-4));
  o.L *= clamp(T, vec3f(0.0), vec3f(1.0));
  return o;
}
// ---- the sea
// Waves big enough to see are drawn one by one. The rest become roughness, using the slopes that
// Cox and Munk (1954) measured from photographs of sun glitter: the stronger the wind, the rougher.
fn waves(P: vec2f, px: f32) -> vec3f {               // slope x, slope z, roughness left over
  let U = F.pcam.w; let mss = 0.003 + 0.00512 * U; let t = F.cam.w;
  let size = array<f32, 5>(610.0, 173.0, 47.0, 13.0, 3.7); let part = array<f32, 5>(0.10, 0.16, 0.22, 0.26, 0.26);
  let w = normalize(F.wind.xy + vec2f(0.01, 0.003));
  var s = vec2f(0.0); var left = 0.0;
  for (var i = 0; i < 5; i++) {
    let L = size[i]; let seen = fall(L * 0.05, L * 0.22, px); left += part[i] * mss * (1.0 - seen * 0.85);
    if (seen <= 0.0) { continue; }
    let speed = sqrt(9.81 * L * 0.16 / 6.2832);      // deep-water waves: longer ones travel faster
    // Crests lie across the wind, so squeeze the pattern along it.
    // Each size runs at its own small angle, and slides through the noise, so nothing repeats.
    let turn = array<f32, 5>(0.42, -0.31, 0.17, -0.55, 0.08)[i]; let e = vec2f(w.x * cos(turn) - w.y * sin(turn), w.x * sin(turn) + w.y * cos(turn));
    let q = P - w * speed * t; let r = vec2f(dot(q, e) * 1.7, dot(q, vec2f(-e.y, e.x)));
    let n = textureSampleLevel(noiseT, sRep, vec3f(r.x / L, t * 0.018 * sqrt(60.0 / L) + dot(P, vec2f(0.37, 0.61)) / (L * 9.0), r.y / L), clamp(log2(px * 128.0 / L), 0.0, 5.0));
    s += (n.ra - vec2f(0.68, 0.44)) * sqrt(part[i] * mss) * 6.5 * seen;
  }
  return vec3f(w * s.x + vec2f(-w.y, w.x) * s.y, left);
}
fn sea(dir: vec3f, km: f32, o: vec3f) -> vec3f {
  let P3 = F.cam.xyz + dir * km * 1000.0; let P = P3.xz;
  let px = km * 1000.0 * 2.0 * F.up.w / F.res.y / max(-dir.y, 0.02);
  let wv = waves(P, px); let N = normalize(vec3f(-wv.x, 1.0, -wv.y)); let rough = max(wv.z, 0.0006);
  let sig = sqrt(rough); let cv = max(dot(-dir, N), 0.02);
  // Average reflectance of a rough sea (Bruneton, Neyret and Holzschuch, 2010).
  let fr = 0.02 + 0.98 * pow(1.0 - cv, 5.0 * exp(-2.69 * sig)) / (1.0 + 22.7 * pow(sig, 1.5));
  let suv = (P - F.cam.xz) / 38400.0 + 0.5; let e = max(abs(suv.x - 0.5), abs(suv.y - 0.5)) * 2.0;
  let sh = mix(textureSampleLevel(shadowT, lin, suv, 0.0).x, mix(1.0, 0.6, F.env.z), smoothstep(0.85, 1.0, e));
  var R = reflect(dir, N); R.y = abs(R.y) + sig * 0.35; R = normalize(R);
  let sunE = F.key.w * trans(RG + 0.001, F.key.y);
  // Clouds overhead stand between the sea and the blue sky it mirrors.
  let veil = mix(0.72, 1.0, sh); let grey = dot(amb[0].rgb, vec3f(0.33)) * vec3f(1.0);
  var L = mix(grey, dome(R), veil) * fr;
  let deep = vec3f(0.0045, 0.0175, 0.0270);
  L += deep * (1.0 - fr) * (sunE * max(F.key.y, 0.0) * sh + amb[0].rgb * PI * 0.8);
  if (F.key.y > -0.01) {
    let H = normalize(F.key.xyz - dir);
    let slope = vec2f(-H.x, -H.z) / max(H.y, 0.05) - wv.xy; let q = dot(slope, slope) / (2.0 * rough);
    let fh = 0.02 + 0.98 * pow(1.0 - max(dot(H, -dir), 0.0), 5.0);
    let glint = fh * exp(-q) / (2.0 * PI * rough) / (4.0 * max(-dir.y, 0.035) * pow(max(H.y, 0.2), 4.0));
    L += sunE * min(glint, 60.0) * sh * smoothstep(-0.005, 0.02, F.key.y);
  }
  // Whitecaps appear once the wind is strong enough (Monahan, 1980).
  let cap = 3.84e-6 * pow(F.pcam.w, 3.41);
  if (cap > 0.0008) {
    let f = textureSampleLevel(noiseT, sRep, vec3f(P.x / 90.0, F.cam.w * 0.03, P.y / 90.0), clamp(log2(px * 1.4), 0.0, 5.0));
    let foam = mix(smoothstep(0.80 - cap * 2.0, 0.90 - cap * 2.0, f.b) * 0.6, cap, smoothstep(4.0, 30.0, px));
    L = mix(L, 0.5 / PI * (sunE * max(F.key.y, 0.0) * sh + amb[0].rgb * PI), foam);
  }
  var T = vec3f(1.0); let air_ = scatter(o, dir, km, 7.0, &T);
  return L * T + air_;
}

@fragment fn fs(v: V) -> @location(0) vec4f {
  let dir = viewDir(v.uv);
  let r0 = RG + F.cam.y * 0.001; let o = vec3f(0.0, r0, 0.0);
  let Tv = trans(r0, dir.y);
  var L = dome(dir);

  if (F.sun.y < 0.03 && dir.y > -0.01) {
    L += starField(dir) * Tv * 0.0130 * (1.0 - smoothstep(-0.17, 0.02, F.sun.y));
  }
  // Moon
  let md = distance(dir, F.moon.xyz) / 0.0062;
  if (md < 1.0 && F.moon.y > -0.05) {
    let ux = normalize(cross(F.moon.xyz, vec3f(0.0, 1.0, 0.0))); let uy = cross(ux, F.moon.xyz);
    let m = vec2f(dot(dir, ux), dot(dir, uy)) / 0.0062;
    let sea = textureSampleLevel(noiseT, sRep, vec3f(m * 0.21 + 0.4, 0.62), 0.0).r;
    let pit = textureSampleLevel(noiseT, sRep, vec3f(m * 0.7, 0.2), 0.0).g;
    let face = mix(1.0, 0.52, smoothstep(0.36, 0.60, sea)) * (0.86 + 0.24 * pit);
    L += Tv * vec3f(1.0, 0.96, 0.89) * face * 0.10 * fall(0.95, 1.0, md) * mix(1.0, 0.6, step(0.0, F.sun.y));
  }
  // Sun, darker towards its edge
  let sd = distance(dir, F.sun.xyz) / 0.00466;
  if (sd < 1.15) {
    let c = sqrt(max(0.0, 1.0 - min(sd, 1.0) * min(sd, 1.0)));
    L += min(Tv * F.sun.w * 14700.0 * (1.0 - vec3f(0.42, 0.55, 0.70) * (1.0 - c)) * fall(0.97, 1.08, sd), vec3f(30000.0));
  }
  let h = highCloud(dir);
  // Two thirds of the air lies below the ice cloud, so most of the sky's own light is in front of it.
  L = L * (1.0 - h.a) + h.L + dome(dir) * h.a * 0.66;

  let dh = select(-1.0, raySphere(r0, dir.y, RG), hitsGround(r0, dir.y));
  if (dh > 0.0) { L = sea(dir, dh, o); }

  let cl = textureSampleLevel(cloudT, lin, v.uv, 0.0);
  L = max(L * cl.a + cl.rgb, vec3f(0.0));

  return vec4f(min(L, vec3f(32000.0)), 1.0);
}
