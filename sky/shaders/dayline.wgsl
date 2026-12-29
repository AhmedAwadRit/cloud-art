// The day strip: every column is this sky at another hour, computed by the same model.
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var transT: texture_2d<f32>;
@group(0) @binding(3) var multiT: texture_2d<f32>;
@group(0) @binding(4) var<uniform> D: array<vec4f, 97>;   // sun direction for each quarter hour
//#include atmo_lib
struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return V(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y));
}
@fragment fn fs(v: V) -> @location(0) vec4f {
  let x = v.uv.x * 96.0; let i = min(u32(x), 95u);
  let s = normalize(mix(D[i].xyz, D[i + 1u].xyz, fract(x)));
  let e = mix(0.02, 0.75, pow(1.0 - v.uv.y, 1.3)); let dir = vec3f(0.0, sin(e), cos(e));
  let r = RG + 0.2; let o = vec3f(0.0, r, 0.0); let d = raySphere(r, dir.y, RT);
  let ps = dot(dir, s); let a = rayleighPhase(ps); let b = min(miePhase(ps), 0.35);
  var T = vec3f(1.0); var L = vec3f(0.0); var t0 = 0.0;
  for (var k = 1.0; k <= 20.0; k += 1.0) {
    let t1 = d * k * k / 400.0; let dx = t1 - t0; let p = o + dir * 0.5 * (t0 + t1); t0 = t1;
    let ri = length(p); let q = airAt(max(ri - RG, 0.0)); let m = dot(p, s) / ri;
    let S = trans(ri, m) * (q.ray * a + q.mie * b) + multi(ri, m) * (q.ray + q.mie);
    let st = exp(-q.ext * dx); L += T * S * (1.0 - st) / max(q.ext, vec3f(1e-7)); T *= st;
  }
  L += vec3f(0.10, 0.16, 0.34) * 0.00035;
  let lum = max(dot(L, vec3f(0.2126, 0.7152, 0.0722)), 1e-6);
  // Compress the million-fold range between noon and midnight into something the eye accepts.
  let shown = 0.44 * pow(lum / 0.10, 0.36);
  var c = L * (shown / lum) * 0.92; c = c / (1.0 + c * 0.34);
  return vec4f(pow(clamp(c, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2)), 1.0);
}
