// Marches light rays through the clouds.
@group(0) @binding(1) var sGrid: sampler;
@group(0) @binding(2) var sRep: sampler;
@group(0) @binding(3) var lin: sampler;
@group(0) @binding(4) var shapeT: texture_3d<f32>;   // distance to the surface, wispiness, rain, thickness
@group(0) @binding(5) var auxT: texture_3d<f32>;
@group(0) @binding(6) var lightT: texture_3d<f32>;
@group(0) @binding(7) var noiseT: texture_3d<f32>;
@group(0) @binding(8) var skipT: texture_3d<f32>;
@group(0) @binding(9) var farT: texture_3d<f32>;     // the same three for the pattern beyond the simulated air
@group(0) @binding(10) var farL: texture_3d<f32>;
@group(0) @binding(11) var transT: texture_2d<f32>;
@group(0) @binding(12) var multiT: texture_2d<f32>;
@group(0) @binding(13) var shadowT: texture_2d<f32>;
@group(0) @binding(14) var<storage, read> amb: array<vec4f, 4>;
@group(0) @binding(15) var outC: texture_storage_2d<rgba16float, write>;
@group(0) @binding(16) var outD: texture_storage_2d<rgba16float, write>;
@group(0) @binding(17) var<uniform> cursor: vec4f;
@group(0) @binding(18) var<storage, read_write> pick: array<vec4f, 4>;
@group(0) @binding(19) var farS: texture_3d<f32>;
//#include atmo_lib

const HORIZON = 62000.0;                             // clouds are drawn this far out (m)
const BLOCK = 8.0 * CELL;

// Where a point is in the simulated air and in the far pattern, and how much of each it gets.
struct Place { uvw: vec3f, far: vec3f, keep: f32, w: f32 };
fn placeOf(p: vec3f) -> Place {
  var q = Place(gridUVW(p), vec3f(0.0), 1.0, nearness(p));
  if (q.w < 1.0) {
    let a = airOf(p).xz; let pat = patternAt(a, textureSampleLevel(noiseT, sRep, vec3f(a.x, 7000.0, a.y) / PATCH, 3.0));
    q.far = vec3f(pat.x, q.uvw.y, pat.y); q.keep = pat.z;
  }
  return q;
}
fn surface(q: Place) -> vec4f {
  var s = vec4f(-6.0, 0.0, 0.0, 0.0);
  if (q.w > 0.0) { s = textureSampleLevel(shapeT, sGrid, q.uvw, 0.0); }
  if (q.w < 1.0) { var f = textureSampleLevel(farT, sGrid, q.far, 0.0); f.x -= (1.0 - q.keep) * 7.0; s = mix(f, s, q.w); }
  s.x -= smoothstep(0.93, 0.99, q.uvw.y) * 6.0;      // nothing pokes through the top of the block
  return s;
}
fn lightAt(p: vec3f, w: f32) -> vec3f {
  if (w >= 1.0) { return textureSampleLevel(lightT, sGrid, gridUVW(p), 0.0).xyz; }
  let q = placeOf(p); var l = vec3f(0.0);
  if (q.w > 0.0) { l += q.w * textureSampleLevel(lightT, sGrid, q.uvw, 0.0).xyz; }
  if (q.w < 1.0) { l += (1.0 - q.w) * textureSampleLevel(farL, sGrid, q.far, 0.0).xyz; }
  return l;
}

struct Med { ext: f32, gap: f32, nook: f32, rain: f32, deep: f32 };
// Cloud at a point: the simulated water, carved by detail that travels with the flow.
// px is the size of a pixel there, in metres. gap is how far away the surface is.
fn medium(p: vec3f, q0: Place, px: f32, detail: i32) -> Med {
  let s = surface(q0); var m = Med(0.0, s.x * 100.0, 1.0, s.z, 0.0);
  if (m.gap < -110.0 || q0.uvw.y < 0.0 || q0.uvw.y > 1.0) { return m; }
  var a = vec4f(0.0); if (q0.w > 0.0) { a = textureSampleLevel(auxT, sGrid, q0.uvw, 0.0) * q0.w; }
  var q = airOf(p) - a.xyz; q.y -= F.sim.w * 0.55;    // heads of cloud keep boiling upwards
  let n1 = textureSampleLevel(noiseT, sRep, q / 3200.0, log2(max(px / 25.0, 1.0)));
  // Swirl the lookup a little, so that puffs are never perfect balls.
  q += (n1.rba - vec3f(0.68, 0.74, 0.44)) * vec3f(150.0, 70.0, 150.0);
  let n2 = textureSampleLevel(noiseT, sRep, q.yzx / 800.0 + 0.31, log2(max(px / 6.2, 1.0)));
  let big = clamp(s.w / 3.6, 0.28, 1.0);             // small clouds have small puffs
  // 0 billowy, 1 wispy. Small scraps are always drying out, so they are ragged rather than round.
  let k = sat(max(s.y, 0.8 * fall(0.35, 1.3, s.w)));
  // Cauliflower: heads 640 m across carry heads half that size, and so on down to a few metres, each
  // about a third as deep as it is wide. bite is how many metres they carve off the smooth surface.
  let b1 = (1.0 - n1.g) * 440.0 * big; let b2 = (1.0 - n2.g) * 150.0 * mix(big, 1.0, 0.5); let b3 = (1.0 - n2.b) * 84.0;
  // Boiling parts are crisp and knobbly, tired parts are smoother.
  let crisp = mix(0.45, 1.25, smoothstep(0.30, 0.62, n1.a));
  var b4 = 17.0; var w = n1.a * 0.42 + n2.a * 0.58;
  if (detail > 1 && px < 14.0) {
    let n3 = textureSampleLevel(noiseT, sRep, q.zxy / 190.0 + 0.57, log2(max(px / 1.5, 1.0)));
    b4 = (1.0 - n3.g) * 46.0 + (1.0 - n3.b) * 19.0; w = w * 0.72 + n3.a * 0.28;
  }
  let puff = b1 + b2 + (b3 + b4) * crisp - 118.0 * big - 70.0;
  let fray = (0.52 - w) * 560.0 * mix(big, 1.0, 0.4);
  // The bulk is knobbly. The outermost rind frays, more so in sheltered hollows.
  let rind = 0.18 * fall(-30.0, 80.0, m.gap);
  let carve = mix(puff, fray, max(k, rind));
  let d = m.gap - max(carve, -100.0);
  m.gap = d; m.deep = d;
  m.nook = sat(1.15 - (b1 * 0.55 + b2 + b3 * 1.2) / (190.0 * mix(big, 1.0, 0.35)));
  if (d <= 0.0) { return m; }
  let soft = mix(15.0, 60.0 + 170.0 * big, k) + px * 1.5;
  // Rising air condenses more water the higher it gets above the cloud base, so bases are thin and
  // grey while tops are dense and crisp.
  let load = mix(0.16, 1.0, sat((p.y - F.opts.w + 90.0) / 520.0));
  m.ext = F.look.x * smoothstep(0.0, soft, d) * mix(0.42, 1.0, sat(d / 220.0)) * load * mix(1.0, 0.15, sqrt(k));
  return m;
}

fn hg(mu: f32, g: f32) -> f32 { return (1.0 - g * g) / (4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * mu, 1e-4), 1.5)); }
fn droplet(mu: f32, k: f32) -> f32 {                 // Jendersie & d'Eon (2023)
  let g = F.phase.y * k; let a = F.phase.z;
  let draine = hg(mu, g) * (1.0 + a * mu * mu) / (1.0 + a * (1.0 + 2.0 * g * g) / 3.0);
  return mix(hg(mu, min(F.phase.x, 0.985) * k), draine, F.phase.w);
}
// Sunlight inside cloud at optical depth tau. The direct beam fades fast. Light that has bounced a
// few times still points roughly forwards and gets further. Light that has bounced many times
// glows in every direction and fades like 1 / (1 + 3/4 (1 - g) tau), which is what two-stream
// theory predicts and why thick clouds look lit from within.
fn sunlight(tau: f32, ph: vec3f, thin: f32) -> f32 {
  return ph.x * exp(-tau) + thin * (0.70 * ph.y * exp(-0.32 * tau) + 0.46 * ph.z * exp(-0.11 * tau)
       + 0.075 * exp(-0.30 * tau) + 0.058 * exp(-0.07 * tau) + 0.055 / (1.0 + 0.12 * tau));
}
fn keyReach(p: vec3f) -> f32 {                       // share of key light that gets past the clouds
  if (F.key.y < 0.02) { return 1.0; }
  if (p.y > Y0 && p.y < Y0 + BOXL.y) { return exp(-0.35 * lightAt(p, nearness(p)).x); }
  if (p.y >= Y0) { return 1.0; }
  let q = p - F.key.xyz * (p.y / max(F.key.y, 0.05));
  let uv = (q.xz - F.cam.xz) / 38400.0 + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return 1.0; }
  return textureSampleLevel(shadowT, lin, uv, 0.0).x;
}
fn dither(px: vec2u, frame: f32) -> f32 {
  let p = vec2f(px) + 5.588238 * (frame % 64.0);
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}
// Follow the ray over the curve of the Earth.
fn along(ro: vec3f, rd: vec3f, t: f32) -> vec3f { var p = ro + rd * t; p.y += t * t * (1.0 - rd.y * rd.y) / 12.72e6; return p; }
fn slab(ro: vec3f, rd: vec3f) -> vec2f {             // where the ray enters and leaves the cloud layer
  let dy = select(rd.y, select(-1e-5, 1e-5, rd.y >= 0.0), abs(rd.y) < 1e-5);
  let a = (Y0 - ro.y) / dy; let b = (Y0 + BOXL.y - ro.y) / dy;
  return vec2f(max(min(a, b), 0.0), min(max(a, b), HORIZON));
}
fn clearStep(p: vec3f, q: Place) -> f32 {            // how far it is safe to jump through clear air
  var s = 1e6;
  if (q.w > 0.0) {
    let n = vec3f(textureDimensions(skipT));
    s = (textureLoad(skipT, vec3i(vec3f(fract(q.uvw.x), sat(q.uvw.y) * 0.9999, fract(q.uvw.z)) * n), 0).x - 1.0) * BLOCK;
    let e = abs(p.xz - F.cam.xz); s = min(s, max(NEAR0 * BOXL.x * 0.5 - max(e.x, e.y), 0.0) + 200.0);
  }
  if (q.w < 1.0) {
    let n = vec3f(textureDimensions(farS));
    s = min(s, (textureLoad(farS, vec3i(vec3f(fract(q.far.x), sat(q.uvw.y) * 0.9999, fract(q.far.z)) * n), 0).x - 1.0) * BLOCK * 0.75);
  }
  return s;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(vec2f(id.xy) >= F.low.xy)) { return; }
  let uv = (vec2f(id.xy) + F.low.zw) / F.low.xy;
  let rd = viewDir(uv); let ro = F.cam.xyz;
  let jit = dither(id.xy, F.fwd.w);
  let mu = dot(rd, F.key.xyz);
  let ph = vec3f(droplet(mu, 1.0), droplet(mu, 0.55), droplet(mu, 0.28));
  let cone = 2.0 * F.up.w / F.res.w;                 // width of a pixel per metre of distance
  let detail = i32(F.opts.x); let taps = i32(F.opts.y);

  var T = 1.0; var C = vec3f(0.0); var tw = 0.0; var ts = 0.0;
  let hit = slab(ro, rd);
  let camR = RG + ro.y * 0.001;
  // Cloudy skies bounce light between clouds, which washes the blue out of the shade.
  let grey = mix(0.62, 0.20, F.pFwd.w); let W = vec3f(0.2126, 0.7152, 0.0722);
  let up = mix(amb[0].rgb, vec3f(dot(amb[0].rgb, W)), grey);
  let dn = mix(amb[1].rgb, vec3f(dot(amb[1].rgb, W)), grey) * F.pFwd.w;
  // Sunlight is checked at a few points towards the sun, further and further apart.
  let at = array<f32, 5>(9.0, 28.0, 66.0, 145.0, 300.0); let wide = array<f32, 5>(19.0, 26.0, 55.0, 110.0, 190.0);
  let reach = select(select(110.0, 210.0, taps > 3), 400.0, taps > 4);

  if (hit.y > hit.x) {
    var t = hit.x + jit * clamp(hit.x * 0.004, 4.0, 90.0);
    for (var i = 0; i < i32(F.look.w); i++) {
      if (t > hit.y || T < 0.008) { break; }
      let p = along(ro, rd, t); let q = placeOf(p);
      let jump = clearStep(p, q);
      if (jump > 0.0) { t += max(jump, 60.0); continue; }
      let px = t * cone;
      let base = clamp(px * 2.6, 7.0, 80.0) * F.opts.z;
      let m = medium(p, q, px, detail);
      var rain = 0.0;
      if (m.rain > 0.02) {                           // rain hangs in shafts, ice crystals in thin, leaning veils
        let a = airOf(p); let icy = F.high.y * smoothstep(2400.0, 3400.0, p.y);
        let f = textureSampleLevel(noiseT, sRep, vec3f(a.x + a.y * 0.35 * icy, a.y * 0.16, a.z) / mix(2600.0, 1500.0, icy), log2(max(px / 14.0, 1.0)));
        rain = m.rain * mix(0.0016, 0.0009, icy) * mix(0.35, 1.0, 1.0 - icy) * smoothstep(0.30 * icy, 0.80, f.a * 0.7 + f.r * 0.3) * 1.7;
      }
      if (m.ext <= 0.0 && rain < 1e-5) { t += max(base, -m.gap * 0.62) * (0.9 + 0.2 * jit); continue; }
      let dt = max(base * mix(1.0, 2.4, 1.0 - T), select(0.0, 50.0, m.ext <= 0.0));
      let ext = m.ext + rain;

      var tau = 0.0;
      if (T > 0.10) {
        for (var k = 0; k < taps; k++) {
          let pl = p + F.key.xyz * at[k] * (0.85 + 0.3 * jit);
          tau += medium(pl, placeOf(pl), px + at[k] * 0.22, select(0, detail, k < 2)).ext * wide[k];
        }
      } else { tau = ext * reach * 0.6; }
      let lh = lightAt(p, q.w);
      tau += lightAt(p + F.key.xyz * reach, q.w).x * select(1.0, exp(-0.02 * px), px > 20.0);
      // Near a surface facing you, light has had no room to bounce back yet, so edges look darker.
      let thin = 1.0 - 0.55 * exp(-(ext * 26.0 + m.deep * 0.012));
      let sunT = trans(RG + p.y * 0.001, F.key.y);
      var S = F.key.w * sunT * sunlight(tau, ph, thin) * mix(0.66, 1.0, m.nook);
      S += (up * lh.y + dn * lh.z * 0.85) * 0.62 * mix(0.42, 1.05, m.nook);
      if (F.flash.w > 0.0) {
        let fd = distance(p, F.flash.xyz);
        S += vec3f(0.72, 0.80, 1.0) * F.flash.w * exp(-fd / 850.0) / (1.0 + fd * fd / 160000.0);
      }
      let st = exp(-ext * dt); let w = T * (1.0 - st);
      C += S * w; ts += t * w; tw += w; T *= st;
      t += dt;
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
    let ground = select(1e6, ro.y / max(-rd.y, 1e-4), rd.y < 0.0);
    let far = min(min(select(depth, 22000.0, T > 0.6), ground), select(1e6, max(6000.0 - ro.y, 300.0) / max(rd.y, 0.05), rd.y > 0.0));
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
  let hit = slab(ro, rd); var found = -1.0; var T = 1.0; var t = hit.x;
  for (var i = 0; i < 400; i++) {
    if (t > min(hit.y, 9000.0)) { break; }
    let p = along(ro, rd, t); let q = placeOf(p); let jump = clearStep(p, q);
    if (jump > 0.0) { t += max(jump, 40.0); continue; }
    let m = medium(p, q, 10.0, 1); let dt = max(24.0, -m.gap * 0.6);
    T *= exp(-m.ext * dt);
    if (T < 0.45) { found = t; break; }
    t += dt;
  }
  pick[0] = vec4f(found, 1.0 - T, F.fwd.w, 0.0);
  pick[1] = amb[0]; pick[2] = amb[2]; pick[3] = amb[3];
}
