// Marches light rays through the clouds.
@group(0) @binding(1) var sGrid: sampler;
@group(0) @binding(2) var sRep: sampler;
@group(0) @binding(3) var lin: sampler;
@group(0) @binding(4) var shapeT: texture_3d<f32>;   // distance, wispiness, rain, water
@group(0) @binding(5) var auxT: texture_3d<f32>;
@group(0) @binding(6) var lightT: texture_3d<f32>;
@group(0) @binding(7) var noiseT: texture_3d<f32>;
@group(0) @binding(8) var skipT: texture_3d<f32>;
@group(0) @binding(9) var farT: texture_3d<f32>;
@group(0) @binding(10) var farL: texture_3d<f32>;
@group(0) @binding(11) var transT: texture_2d<f32>;
@group(0) @binding(12) var multiT: texture_2d<f32>;
@group(0) @binding(13) var shadowT: texture_2d<f32>;
@group(0) @binding(14) var<storage, read> amb: array<vec4f, 4>;
@group(0) @binding(15) var outC: texture_storage_2d<rgba16float, write>;
@group(0) @binding(16) var outD: texture_storage_2d<rgba16float, write>;
@group(0) @binding(17) var<uniform> cursor: vec4f;
@group(0) @binding(18) var<storage, read_write> pick: array<vec4f, 4>;
//#include atmo_lib

struct Med { ext: f32, prof: f32, relief: f32, rain: f32 };

// Cloud at a point: the simulated water, carved by detail that travels with the flow.
// prof runs from 0 at the outermost possible edge to 1 deep inside.
fn medium(p: vec3f, lod: f32, full: bool) -> Med {
  var m = Med(0.0, 0.0, 0.0, 0.0);
  let uvw = gridUVW(p);
  let s = textureSampleLevel(shapeT, sGrid, uvw, 0.0);
  let fade = edgeFade(p);
  m.rain = s.z * fade;
  let d = s.x * 100.0 - (1.0 - fade) * 520.0;        // metres inside the smooth surface
  if (d < -80.0) { return m; }
  m.prof = sat((d + 80.0) / 420.0);
  let a = textureSampleLevel(auxT, sGrid, uvw, 0.0);
  let q = p - vec3f(F.drift.x, 0.0, F.drift.y) - a.xyz;
  let n1 = textureSampleLevel(noiseT, sRep, q / 3200.0, lod);
  // Cauliflower: puffs 640 m across carry puffs half that size, and so on down to 40 m, each about
  // a third as deep as it is wide. bite is how many metres that carves off the smooth surface.
  var bite = (0.60 - n1.g) * 700.0; var wisp = n1.a;
  if (full) {
    let n2 = textureSampleLevel(noiseT, sRep, q.yzx / 800.0 + 0.31, lod + 0.3);
    bite += (0.60 - n2.g) * 190.0 + (0.60 - n2.b) * 70.0;
    wisp = n1.a * 0.45 + n2.a * 0.55;
  } else { bite += 35.0; wisp = wisp * 0.8 + 0.07; }
  let big = clamp(s.w / 3.2, 0.25, 1.0);             // small clouds have small puffs
  let b = sat(0.86 - bite / 330.0); let w = sat((wisp - 0.18) * 2.5);
  // The bulk is knobbly; the thin outer rind frays, more so in sheltered hollows.
  let k = max(sat(s.y), 0.30 * fall(-40.0, 70.0, d));
  let carve = max(mix(bite - 60.0, (1.0 - w) * 440.0 - 110.0, k) * big, -78.0);
  let e = smoothstep(0.0, mix(28.0, 210.0, k), d - carve);
  m.relief = b;
  m.ext = F.look.x * e * mix(0.40, 1.0, sat((d - carve) / 240.0)) * mix(1.0, 0.07, sqrt(k));
  return m;
}
fn hg(mu: f32, g: f32) -> f32 { return (1.0 - g * g) / (4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * mu, 1e-4), 1.5)); }
fn droplet(mu: f32, k: f32) -> f32 {                 // Jendersie & d'Eon (2023)
  let g = F.phase.y * k; let a = F.phase.z;
  let draine = hg(mu, g) * (1.0 + a * mu * mu) / (1.0 + a * (1.0 + 2.0 * g * g) / 3.0);
  return mix(hg(mu, min(F.phase.x, 0.985) * k), draine, F.phase.w);
}
// Sunlight inside cloud at optical depth tau: the direct beam, a few forward bounces, and
// the diffuse glow of light that has bounced many times. Two-stream theory says that glow
// fades like 1 / (1 + 3/4 (1 - g) tau), not exponentially, which is why clouds look lit from within.
fn sunlight(tau: f32, ph: array<f32, 3>, thin: f32) -> f32 {
  return ph[0] * exp(-tau) + thin * (0.75 * ph[1] * exp(-0.30 * tau) + 0.45 * ph[2] * exp(-0.09 * tau) + 0.165 / (1.0 + 0.085 * tau));
}
fn shadowPlane(p: vec3f) -> f32 {
  let L = F.key.xyz; let q = p - L * ((p.y - BOX0.y) / max(L.y, 0.04));
  let uv = vec2f((q.x + 15000.0) / 30000.0, (q.z + 8000.0) / 28000.0);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return 1.0; }
  return textureSampleLevel(shadowT, lin, uv, 0.0).x;
}
fn keyReach(p: vec3f) -> f32 {                       // share of key light that gets past the clouds
  if (F.key.y < 0.02) { return 1.0; }
  let q = (p - BOX0) / BOXL;
  if (all(q > vec3f(0.0)) && all(q < vec3f(1.0))) { return exp(-0.35 * textureSampleLevel(lightT, sGrid, gridUVW(p), 0.0).x); }
  if (p.y >= BOX0.y) { let h = boxHit(p, F.key.xyz); if (h.y <= h.x) { return 1.0; } }
  return shadowPlane(p);
}
fn dither(px: vec2u, frame: f32) -> f32 {
  let p = vec2f(px) + 5.588238 * (frame % 64.0);
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(vec2f(id.xy) >= F.low.xy)) { return; }
  let uv = (vec2f(id.xy) + F.low.zw) / F.low.xy;
  let rd = viewDir(uv); let ro = F.cam.xyz;
  let jit = dither(id.xy, F.fwd.w);
  let mu = dot(rd, F.key.xyz);
  var ph = array<f32, 3>(droplet(mu, 1.0), droplet(mu, 0.55), droplet(mu, 0.28));

  var T = 1.0; var C = vec3f(0.0); var tw = 0.0; var ts = 0.0;
  let hit = boxHit(ro, rd);
  let skipDim = vec3i(textureDimensions(skipT));
  // Cloudy skies bounce light between clouds, which washes the blue out of the shade.
  let grey = mix(0.62, 0.22, F.pFwd.w); let W = vec3f(0.2126, 0.7152, 0.0722);
  let up = mix(amb[0].rgb, vec3f(dot(amb[0].rgb, W)), grey);
  let dn = mix(amb[1].rgb, vec3f(dot(amb[1].rgb, W)), grey) * F.pFwd.w;
  let camR = RG + ro.y * 0.001;

  if (hit.y > hit.x) {
    var t = hit.x + jit * 60.0;
    for (var i = 0; i < i32(F.look.w); i++) {
      if (t > hit.y || T < 0.01) { break; }
      let p = ro + rd * t;
      let g = fract(gridUVW(p));
      let sk = textureLoad(skipT, min(vec3i(g * vec3f(skipDim)), skipDim - 1), 0).x;
      if (sk < 0.02) { t += 270.0; continue; }
      let lod = max(0.0, log2(t / 9000.0));
      let m = medium(p, lod, true);
      let rain = m.rain * 0.0016;
      if (m.ext <= 0.0 && rain < 1e-5) { t += select(34.0, 75.0, m.prof <= 0.0) * (0.85 + 0.3 * jit); continue; }
      let dt = 24.0 * mix(1.0, 2.6, 1.0 - T) * mix(1.0, 2.5, f32(m.ext <= 0.0));
      let ext = m.ext + rain;

      let lv = textureSampleLevel(lightT, sGrid, gridUVW(p + F.key.xyz * 110.0), 0.0);
      let lh = textureSampleLevel(lightT, sGrid, gridUVW(p), 0.0);
      var tau = lv.x;
      if (T > 0.12 && F.look.z > 0.0) {
        let a = medium(p + F.key.xyz * 14.0, lod, true).ext;
        let b = medium(p + F.key.xyz * 45.0, lod + 0.5, F.look.z > 1.5).ext;
        tau += a * 30.0 + b * 60.0;
      } else { tau += ext * 40.0; }
      let thin = 1.0 - 0.62 * exp(-(ext * 55.0 + m.prof * 1.8));
      let sunT = trans(RG + p.y * 0.001, F.key.y);
      var S = F.key.w * sunT * sunlight(tau, ph, thin) * mix(0.86, 1.03, m.relief);
      let nook = mix(0.55, 1.08, smoothstep(0.05, 0.85, m.relief));
      S += (up * lh.y + dn * lh.z * 0.85) * 0.66 * nook;
      if (F.flash.w > 0.0) {
        let fd = distance(p, F.flash.xyz);
        S += vec3f(0.72, 0.80, 1.0) * F.flash.w * exp(-fd / 850.0) / (1.0 + fd * fd / 160000.0);
      }
      let st = exp(-ext * dt); let w = T * (1.0 - st);
      C += S * w; ts += t * w; tw += w; T *= st;
      t += dt;
    }
  }

  // Distant fields of cloud marching off to the horizon, beyond the simulated block.
  if (T > 0.02 && F.env.z > 0.0 && rd.y > 0.004 && rd.y < 0.55) {
    let t1 = min(80000.0, 5400.0 / rd.y); var t = max(9500.0, 800.0 / rd.y);
    t += jit * 0.012 * t;
    for (var i = 0; i < 90; i++) {
      if (T < 0.02 || t > t1) { break; }
      let fine = 90.0 + 0.0052 * t;
      var p = ro + rd * t; p.y += t * t / (2.0 * 6.36e6);
      let q = vec3f(p.x * 0.8387 + p.z * 0.5446 - F.misc.z, p.y - BOX0.y, -p.x * 0.5446 + p.z * 0.8387 - F.misc.w);
      // Slide each strip of the repeating pattern sideways so it never lines up in rows.
      let row = q.z / BOXL.z; let cut = fract(row);
      let slide = rnd3(vec3i(i32(floor(row)), 5, 9)).x * BOXL.x;
      // Look up a slightly different spot each frame. Averaged over frames this rounds off the
      // 80 m steps of the grid, which would otherwise show as fine lines in distant clouds.
      let at = (vec3f(q.x + slide, q.yz) + (fract(vec3f(3.71, 7.37, 11.93) * jit + f32(i) * 0.618) - 0.5) * CELL * 1.6) / BOXL;
      let inside = all(abs(p.xz - vec2f(0.0, BOX0.z + BOXL.z * 0.5)) < vec2f(BOXL.x * 0.45, BOXL.z * 0.40));
      let c = textureSampleLevel(farT, sGrid, at, 0.0).zy;
      if (c.x < 0.03 || q.y > BOXL.y || inside) { t += fine * 2.6; continue; }
      let gate = smoothstep(1.0 - F.env.z, 1.25 - F.env.z, textureSampleLevel(noiseT, sRep, vec3f(q.x, 9000.0, q.z) / 70400.0, 0.0).r + 0.32)
               * smoothstep(0.0, 0.08, cut) * fall(0.92, 1.0, cut) * (1.0 - edgeFade(vec3f(p.x, 2000.0, p.z))) * smoothstep(9500.0, 11000.0, t);
      let nn = textureSampleLevel(noiseT, sRep, q / 3200.0, clamp(log2(t / 9000.0) + 0.3, 0.0, 4.0));
      let rel = sat((mix(nn.g, nn.a, c.y) - 0.30) * 2.4);
      let d = sat(c.x / QREF) - (1.0 - gate) * 1.1 - (1.0 - rel) * 0.62;
      let ext = 0.020 * smoothstep(0.0, 0.25, d);
      if (ext <= 0.0) { t += fine; continue; }
      let l = textureSampleLevel(farL, sGrid, at, 0.0);
      let sunT = trans(RG + p.y * 0.001, F.key.y);
      let S = F.key.w * sunT * sunlight(l.x + ext * 70.0, ph, 0.9) + (up * l.y + dn * l.z * 0.85) * 0.66 * mix(0.65, 1.05, rel);
      let st = exp(-ext * fine); let w = T * (1.0 - st);
      C += S * w; ts += t * w; tw += w; T *= st; t += fine;
    }
  }

  // Air between the eye and the cloud, and shafts of shade where clouds block the sun.
  let depth = select(40000.0, ts / max(tw, 1e-5), tw > 1e-4);
  let o = vec3f(0.0, camR, 0.0);
  if (tw > 1e-4) {
    var Ta = vec3f(1.0);
    let haze = scatter(o, rd, depth * 0.001, 6.0, &Ta);
    C = C * Ta + haze * (1.0 - T);
  }
  if (F.key.y > 0.02) {
    let far = min(select(depth, 22000.0, T > 0.6), 4500.0 / max(rd.y, 0.05));
    let n = 10.0; let dt = far / n; let km = dt * 0.001;
    let pr = rayleighPhase(mu); let pm = miePhase(mu);
    var Tv = vec3f(1.0); var loss = vec3f(0.0);
    for (var i = 0.0; i < n; i += 1.0) {
      let p = ro + rd * ((i + jit) * dt); let h = max(p.y * 0.001, 0.0);
      let a = airAt(h);
      loss += Tv * (a.ray * pr + a.mie * pm) * trans(RG + h, F.key.y) * (1.0 - keyReach(p)) * km;
      Tv *= exp(-a.ext * km);
    }
    C -= loss * F.key.w * 0.9;
  }
  textureStore(outC, id.xy, vec4f(C, T));
  textureStore(outD, id.xy, vec4f(depth, tw, 0.0, 0.0));
}

// What is under the cursor: distance to the first cloud, for placing the brush.
@compute @workgroup_size(1)
fn probe() {
  let rd = viewDir(cursor.xy); let ro = F.cam.xyz;
  let hit = boxHit(ro, rd); var found = -1.0; var T = 1.0;
  if (hit.y > hit.x) {
    var t = hit.x;
    for (var i = 0; i < 220; i++) {
      if (t > hit.y) { break; }
      let m = medium(ro + rd * t, 0.0, true);
      T *= exp(-m.ext * 32.0);
      if (T < 0.45) { found = t; break; }
      t += 32.0;
    }
  }
  pick[0] = vec4f(found, 1.0 - T, F.fwd.w, 0.0);
  pick[1] = amb[0]; pick[2] = amb[2]; pick[3] = amb[3];
}
