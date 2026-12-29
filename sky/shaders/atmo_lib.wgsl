// Lookups shared by everything that needs light through air. Expects transT, multiT, lin.
fn trans(r: f32, mu: f32) -> vec3f {
  let n = vec2f(256.0, 64.0);
  let t = textureSampleLevel(transT, lin, (transUV(r, mu) * (n - 1.0) + 0.5) / n, 0.0).rgb;
  // Soften the horizon by the width of the sun's disc.
  let mh = -sqrt(max(0.0, 1.0 - (RG / r) * (RG / r)));
  return t * smoothstep(-0.0047, 0.0047, mu - mh);
}
fn multi(r: f32, mu: f32) -> vec3f {
  let uv = vec2f(mu * 0.5 + 0.5, sat((r - RG) / (RT - RG)));
  return textureSampleLevel(multiT, lin, (uv * 31.0 + 0.5) / 32.0, 0.0).rgb;
}
// Light scattered into a view ray of length tMax (km). Returns radiance; T out via pointer.
fn scatter(o: vec3f, dir: vec3f, tMax: f32, steps: f32, T: ptr<function, vec3f>) -> vec3f {
  let ps = dot(dir, F.sun.xyz); let pm = dot(dir, F.moon.xyz);
  let phS = vec2f(rayleighPhase(ps), miePhase(ps)); let phM = vec2f(rayleighPhase(pm), miePhase(pm));
  var L = vec3f(0.0); var t0 = 0.0;
  for (var i = 1.0; i <= steps; i += 1.0) {
    let q = i / steps; let t1 = tMax * q * q; let dx = t1 - t0; let t = 0.5 * (t0 + t1); t0 = t1;
    let p = o + dir * t; let r = length(p); let a = airAt(max(r - RG, 0.0));
    let ms = dot(p, F.sun.xyz) / r; let mm = dot(p, F.moon.xyz) / r;
    let S = F.sun.w * (trans(r, ms) * (a.ray * phS.x + a.mie * phS.y) + multi(r, ms) * (a.ray + a.mie))
          + F.moon.w * (trans(r, mm) * (a.ray * phM.x + a.mie * phM.y) + multi(r, mm) * (a.ray + a.mie));
    let st = exp(-a.ext * dx);
    L += *T * S * (1.0 - st) / max(a.ext, vec3f(1e-7));
    *T *= st;
  }
  return L;
}
