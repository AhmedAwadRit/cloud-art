// Moist-air fluid simulation, one entry point per stage.
//   vel: u, v, w (m/s, relative to the wind) and "hand" (1 = shaped by hand, -1 = set free to grow)
//   scl: potential temperature excess (K), vapour, cloud water, rain (g/kg)
//   aux: how far the fine detail has been carried (m), wispiness (0 billowy .. 1 wispy)
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var velT: texture_3d<f32>;
@group(0) @binding(3) var sclT: texture_3d<f32>;
@group(0) @binding(4) var auxT: texture_3d<f32>;
@group(0) @binding(5) var velO: texture_storage_3d<rgba16float, write>;
@group(0) @binding(6) var sclO: texture_storage_3d<rgba16float, write>;
@group(0) @binding(7) var auxO: texture_storage_3d<rgba16float, write>;
@group(0) @binding(8) var<storage, read> air: array<vec4f>;        // theta0, exner, pressure, vapour
@group(0) @binding(9) var<uniform> H: Hand;
@group(0) @binding(10) var noiseT: texture_3d<f32>;
@group(0) @binding(11) var seedT: texture_3d<f32>;
@group(0) @binding(12) var movT: texture_3d<f32>;                  // velocity after advection
@group(0) @binding(13) var tmpT: texture_3d<f32>;                  // first advection estimate
@group(0) @binding(14) var rotT: texture_3d<f32>;                  // vorticity
@group(0) @binding(15) var<storage, read_write> pres: array<f32>;
@group(0) @binding(16) var<storage, read_write> divg: array<f32>;

struct Hand {
  a: vec4f,      // stroke start (m), radius
  b: vec4f,      // stroke end (m), tool
  axis: vec4f,   // view direction, stretch along it
  p: vec4f,      // strength, wispiness, cloud water, seed
  q: vec4f,      // squared hole growth, real dt, lumpiness, warmth
  o: vec4f,      // where the whole stroke began (m), how far to stretch detail along it
};

const CP = 1004.7; const LV = 2.5e6; const RV = 461.5; const G = 9.81;

// Textures hold 16-bit floats, and some GPUs always round down when storing them. Sixty times
// a second that quietly drains the sky of water. Rounding up or down at random, in proportion,
// keeps every quantity right on average, and leaves values that did not change exactly alone.
fn fair(v: vec4f, id: vec3u) -> vec4f {
  let step_ = exp2(floor(log2(max(abs(v), vec4f(6.2e-5)))) - 10.0);
  let r = rnd3(vec3i(vec3u(id.x + NX * id.y, id.z, u32(F.fwd.w) & 0xffffu)));
  return floor(v / step_ + vec4f(r, fract(r.x + r.y * 7.13))) * step_;
}
fn iwrap(i: vec3i) -> vec3i {
  let n = vec3i(vec3u(NX, NY, NZ));
  return vec3i((i.x + n.x) % n.x, clamp(i.y, 0, n.y - 1), (i.z + n.z) % n.z);
}
fn idx(i: vec3i) -> u32 { let j = vec3u(iwrap(i)); return j.x + NX * (j.y + NY * j.z); }
fn uvwOf(id: vec3u) -> vec3f { return (vec3f(id) + 0.5) / DIM; }
fn satMix(T: f32, p: f32) -> f32 {
  let es = 611.2 * exp(17.67 * (T - 273.15) / (T - 29.65));
  return 622.0 * es / max(p - es, 1.0);
}

// ---------------------------------------------------------------- hand tools
// Offset org the brush in grid space, taking the short way round the wrap.
fn fromHand(id: vec3u, c: vec3f) -> vec3f {
  var d = BOX0 + (vec3f(id) + 0.5) * CELL + vec3f(F.drift.x, 0.0, F.drift.y) - c;
  d.x -= BOXL.x * round(d.x / BOXL.x);
  d.z -= BOXL.z * round(d.z / BOXL.z);
  return d;
}
fn squash(d: vec3f) -> vec3f { return d + H.axis.xyz * dot(d, H.axis.xyz) * (1.0 / H.axis.w - 1.0); }

@compute @workgroup_size(8, 8, 4)
fn hand(@builtin(global_invocation_id) id: vec3u) {
  let uvw = uvwOf(id);
  var v = textureLoad(velT, id, 0);
  var s = textureLoad(sclT, id, 0);
  var x = textureLoad(auxT, id, 0);
  let R = H.a.w; let tool = i32(H.b.w); let strength = H.p.x;
  let e = air[id.y];

  // Distance to this frame's stretch of the stroke.
  let dEnd = fromHand(id, H.b.xyz);
  let ba = H.b.xyz - H.a.xyz;
  let along = clamp(dot(dEnd + ba, ba) / max(dot(ba, ba), 1.0), 0.0, 1.0);
  let d = squash(dEnd + ba * (1.0 - along));
  let r = length(d) / R;

  if (r < 3.6 || tool == 3 || tool == 5) {
    let T = (e.x + s.x) * e.y;
    let qs = satMix(T, e.z);
    if (tool == 1) {                       // draw: droplets in saturated, neutrally buoyant air
      let q = vec3f(id) * CELL;
      let n = textureSampleLevel(noiseT, samp, q / (R * 5.0) + H.p.w, 0.0).g * 0.65
            + textureSampleLevel(noiseT, samp, q.zxy / (R * 2.2) + H.p.w, 0.0).g * 0.35;
      // Heap the stroke up like real cloud: uneven puffs, fuller on top than underneath.
      let lump = 0.60 + 0.82 * sat((n - 0.28) * 2.3) + 0.12 * sat(d.y / R);
      let under = sat(-d.y / R * 1.6);                 // flatter, tidier undersides
      let edge = r * (1.0 + 0.28 * under * H.q.z) / mix(1.0, mix(lump, 0.95, under * 0.75), H.q.z);
      let m = fall(0.55, 1.05, edge);
      let gain = sat(strength * H.q.y * 9.0) * m;
      let goal = H.p.z * m;
      if (goal > s.z) { s.z = mix(s.z, goal, max(gain, sat(strength * H.q.y * 5.0) * m)); }
      // Droplets only last in saturated air, so moisten everything the brush touches at once.
      let soak = sat(m * 5.0);
      s.x = mix(s.x, e.x * 0.001 * s.z + H.q.w * m, soak);
      s.y = mix(s.y, max(s.y, satMix((e.x + s.x) * e.y, e.z)), soak);
      x.w = mix(x.w, H.p.y, max(gain, soak * step(s.z, goal + 0.01) * 0.5));
      v.w = max(v.w, sat(m * 6.0));
      if (H.o.w > 0.0 && dot(ba, ba) > 1.0) {   // comb the fine detail out along the stroke
        let way = normalize(ba);
        let lay = H.o.w * (H.b.xyz - H.o.xyz + way * dot(dEnd, way));
        x = vec4f(mix(x.xyz, lay, soak), x.w);
      }
    } else if (tool == 2 || tool == 4) {   // pull and comb: a divergence-free push
      var push = ba;
      var RR = R;
      if (tool == 4) {                     // comb drags some strands further than others
        let side = normalize(cross(H.axis.xyz, normalize(ba + 1e-4)));
        let c = dot(vec3f(id) * CELL, side);
        let wander = textureSampleLevel(noiseT, samp, vec3f(uvw.x * 2.0, H.p.w, uvw.y * 2.0), 0.0).r * 6.0;
        let tooth = 0.5 + 0.5 * sin(c * 6.2832 / max(R * 0.42, CELL * 3.4) + wander);
        push *= mix(0.05, 1.75, tooth * tooth);
      }
      let de = squash(dEnd);
      let k = 1.0 / (2.0 * RR * RR * 0.36);
      let r2 = dot(de, de); let f = exp(-r2 * k);
      var u = f * (push * (1.0 - r2 * k) + de * dot(de, push) * k) * strength;
      u += H.axis.xyz * dot(u, H.axis.xyz) * (H.axis.w - 1.0);
      let org = uvw - u / BOXL;
      let hold = v.w;
      v = textureSampleLevel(velT, samp, org, 0.0);
      s = textureSampleLevel(sclT, samp, org, 0.0);
      x = textureSampleLevel(auxT, samp, org, 0.0);
      x = vec4f(x.xyz + u, mix(x.w, select(0.62, 0.95, tool == 4), select(0.045, 0.16, tool == 4) * f));
      let kick = u / max(H.q.y, 0.004) * 0.012;
      v = vec4f(v.xyz + kick / max(1.0, length(kick) / 9.0), v.w);
      v.w = max(max(v.w, hold * (1.0 - f)), f * sat(strength));
      if (tool == 4) { s.z *= 1.0 - 0.010 * f; }
    } else if (tool == 3) {                // punch: push everything outwards org the line of sight
      let across = dEnd - H.axis.xyz * dot(dEnd, H.axis.xyz);
      let rr = length(across);
      if (rr < R * 4.0) {
        let dir = across / max(rr, 1.0);
        let n = textureSampleLevel(noiseT, samp, dir * 0.31 + uvw.zxy * 0.8 + H.p.w, 0.0).g;
        let reach = exp(-pow(rr / (R * 2.1), 2.0));
        let h2 = H.q.x * (0.45 + 1.2 * n) * reach;
        let src2 = rr * rr - h2;
        let was = v.w;
        if (src2 > 0.0) {
          let org = uvw - dir * (rr - sqrt(src2)) / BOXL;
          v = textureSampleLevel(velT, samp, org, 0.0);
          s = textureSampleLevel(sclT, samp, org, 0.0);
          x = textureSampleLevel(auxT, samp, org, 0.0);
          x = vec4f(x.xyz + dir * (rr - sqrt(src2)), x.w);
        }
        let core = fall(0.35, 1.0, rr / (R * (0.55 + 0.6 * n))) * sat(strength);
        s.z *= 1.0 - core; s.w *= 1.0 - core;
        s.y = mix(s.y, min(s.y, 0.75 * qs), core);
        s.x = mix(s.x, 0.0, core);
        v = vec4f(v.xyz + dir * 2.2 * reach * strength, max(max(v.w, was), sat(reach * 1.6)));
      }
    } else if (tool == 5) {                // lift: warm, wet air. Physics does the rest.
      // Several plumes of different strength, all below cloud base, each as damp as air that would
      // just begin to condense there. So the new cloud grows upwards from a flat base.
      let q = vec3f(id) * CELL;
      let n = textureSampleLevel(noiseT, samp, vec3f(q.x, F.sim.w * 1.5 + H.p.w * 300.0, q.z) / 4200.0 + H.p.w, 0.0).g;
      let y = BOX0.y + (f32(id.y) + 0.5) * CELL;
      let m = exp(-r * r * 1.5) * strength * H.q.y * smoothstep(0.28, 0.55, n) * fall(H.q.w - 160.0, H.q.w + 40.0, y);
      let b = air[u32(clamp((H.q.w - BOX0.y) / CELL, 0.0, f32(NY - 1u)))];
      s.x += m * 9.0 * sat(1.0 - s.x / 2.4);
      s.y = mix(s.y, max(s.y, satMix((b.x + 0.5) * b.y, b.z)), sat(m * 7.0));
      v.y += m * 9.0;
      // Earlier bubbles have already dampened the air above, so this one survives the climb.
      let hr = length(dEnd.xz) / R;
      let col = exp(-hr * hr * 0.8) * strength * H.q.y * smoothstep(H.q.w - 100.0, H.q.w + 60.0, y) * fall(H.q.w + 1900.0, H.q.w + 2700.0, y);
      s.y = mix(s.y, max(s.y, 0.94 * qs), sat(col * 1.5));
      v.w = mix(v.w, -1.0, sat(col * 8.0));
      v.w = mix(v.w, -1.0, sat(m * 40.0));
      x.w = mix(x.w, 0.0, sat(m * 4.0));
    } else if (tool == 6) {                // clear: dry air mixes in and the droplets evaporate
      let m = fall(0.35, 1.0, r) * sat(strength * H.q.y * 7.0);
      s.z *= 1.0 - m; s.w *= 1.0 - m;
      s.z = max(0.0, s.z - m * 0.02);
      s.y = mix(s.y, min(s.y, e.w), m);
      s.x = mix(s.x, 0.0, m);
      v = vec4f(v.xyz * (1.0 - m), mix(v.w, 1.0, sat(m * 3.0)));
    }
  }
  textureStore(velO, id, fair(v, id)); textureStore(sclO, id, fair(s, id)); textureStore(auxO, id, fair(x, id));
}

// ---------------------------------------------------------------- motion
// How firmly work done by hand is held in place, 0 to 1.
fn gripOn(hand: f32) -> f32 {
  let hold = F.sim.y; return smoothstep(0.0, 0.6, hand) * (1.0 - (1.0 - hold) * (1.0 - hold));
}
// The velocity that carries a cell. Held cloud does not drift at all: even tiny steps, repeated
// sixty times a second, would slowly smear a drawing away.
fn carry(id: vec3u, uvw: vec3f, k: vec3f) -> vec3f {
  let v0 = textureLoad(velT, id, 0);
  let v1 = textureSampleLevel(velT, samp, uvw - 0.5 * v0.xyz * k, 0.0).xyz;
  return v1 * (1.0 - gripOn(v0.w));
}
@compute @workgroup_size(8, 8, 4)
fn advect(@builtin(global_invocation_id) id: vec3u) {
  let dt = F.sim.x; let uvw = uvwOf(id); let k = dt / BOXL;
  let v1 = carry(id, uvw, k);
  let org = uvw - v1 * k;
  let v = textureSampleLevel(velT, samp, org, 0.0);
  let s = textureSampleLevel(sclT, samp, org, 0.0);
  var x = textureSampleLevel(auxT, samp, org, 0.0);
  x = vec4f(x.xyz + v1 * dt, x.w);
  // Relax stretching so detail stays the right size, but keep it moving with the cloud.
  let i = vec3i(id);
  let avg = (textureLoad(auxT, iwrap(i + vec3i(2, 0, 0)), 0).xyz + textureLoad(auxT, iwrap(i - vec3i(2, 0, 0)), 0).xyz
           + textureLoad(auxT, iwrap(i + vec3i(0, 2, 0)), 0).xyz + textureLoad(auxT, iwrap(i - vec3i(0, 2, 0)), 0).xyz
           + textureLoad(auxT, iwrap(i + vec3i(0, 0, 2)), 0).xyz + textureLoad(auxT, iwrap(i - vec3i(0, 0, 2)), 0).xyz) / 6.0;
  let still = sat(v.w) * F.sim.y;
  x = vec4f(mix(x.xyz, avg, sat(dt / 20.0) * (1.0 - 0.6 * still) * (1.0 - 0.97 * sat(x.w))) * exp(-dt / 5400.0 * (1.0 - still)), x.w);
  // Rising cloud is billowy. Sinking, drying cloud frays.
  let want = sat(0.18 - v.y * 0.22);
  if (s.z > 0.02) { x.w = mix(x.w, want, sat(dt / 420.0) * (1.0 - still) * (1.0 - sat(v.w))); }
  textureStore(velO, id, fair(v, id)); textureStore(sclO, id, fair(s, id)); textureStore(auxO, id, fair(x, id));
}

@compute @workgroup_size(8, 8, 4)
fn vorticity(@builtin(global_invocation_id) id: vec3u) {
  let i = vec3i(id);
  let xp = textureLoad(velT, iwrap(i + vec3i(1, 0, 0)), 0).xyz; let xm = textureLoad(velT, iwrap(i - vec3i(1, 0, 0)), 0).xyz;
  let yp = textureLoad(velT, iwrap(i + vec3i(0, 1, 0)), 0).xyz; let ym = textureLoad(velT, iwrap(i - vec3i(0, 1, 0)), 0).xyz;
  let zp = textureLoad(velT, iwrap(i + vec3i(0, 0, 1)), 0).xyz; let zm = textureLoad(velT, iwrap(i - vec3i(0, 0, 1)), 0).xyz;
  let w = vec3f((yp.z - ym.z) - (zp.y - zm.y), (zp.x - zm.x) - (xp.z - xm.z), (xp.y - xm.y) - (yp.x - ym.x)) / (2.0 * CELL);
  textureStore(velO, id, vec4f(w, length(w)));
}

// ---------------------------------------------------------------- weather
@compute @workgroup_size(8, 8, 4)
fn weather(@builtin(global_invocation_id) id: vec3u) {
  let dt = F.sim.x; let hold = F.sim.y; let uvw = uvwOf(id); let i = vec3i(id);
  let e = air[id.y]; let theta0 = e.x; let ex = e.y; let p = e.z;

  // MacCormack: advect back and forth, and use the round trip error to sharpen the result.
  let k = dt / BOXL; let v1 = carry(id, uvw, k);
  let org = uvw - v1 * k;
  let first = textureLoad(tmpT, id, 0);
  let back = textureSampleLevel(tmpT, samp, uvw + v1 * k, 0.0);
  var s = first + 0.5 * (textureLoad(sclT, id, 0) - back);
  let c0 = vec3i(floor(org * DIM - 0.5));
  var lo = vec4f(1e9); var hi = vec4f(-1e9);
  for (var n = 0; n < 8; n++) {
    let q = textureLoad(sclT, iwrap(c0 + vec3i(n & 1, (n >> 1) & 1, (n >> 2) & 1)), 0);
    lo = min(lo, q); hi = max(hi, q);
  }
  s = clamp(s, lo, hi);

  var v = textureLoad(movT, id, 0);
  let hand = v.w; let held = gripOn(hand);

  // Turbulence too small for the grid still mixes neighbouring air. It fades ripples one cell
  // wide in about half a minute and barely touches anything the size of a cloud.
  var ns = vec4f(0.0); var nv = vec3f(0.0);
  for (var a = 0; a < 3; a++) {
    var o = vec3i(0); o[a] = 1;
    ns += textureLoad(tmpT, iwrap(i + o), 0) + textureLoad(tmpT, iwrap(i - o), 0);
    nv += textureLoad(movT, iwrap(i + o), 0).xyz + textureLoad(movT, iwrap(i - o), 0).xyz;
  }
  let mixing = min(dt * 0.02, 0.15) * (1.0 - held);
  s = vec4f(s.xyz + mixing * (ns.xyz / 6.0 - first.xyz), s.w);
  v = vec4f(v.xyz + mixing * (nv / 6.0 - v.xyz), v.w);
  let wild = pow(1.0 - abs(clamp(hand, -1.0, 1.0)), 2.0);
  let seed = textureLoad(seedT, id, 0);

  // Rain falls at about 7 m/s.
  s.w = textureSampleLevel(sclT, samp, org + vec3f(0.0, 7.0 * dt / BOXL.y, 0.0), 0.0).w;

  // Vapour and droplets trade places until the air is just saturated.
  let T = (theta0 + s.x) * ex;
  let qs = satMix(T, p);
  var dq = (s.y - qs) / (1.0 + (LV * LV * qs * 0.001) / (CP * RV * T * T));
  if (dq < 0.0) { dq = max(dq * sat(dt / 25.0) * (1.0 - held), -s.z); }
  s.y -= dq; s.z += dq; s.x += LV / (CP * ex) * dq * 0.001;

  // Kessler rain: droplets merge once there is enough water, then sweep up more.
  let grow = F.wind.w * dt * (0.0012 * max(s.z - 0.9, 0.0) + 0.0022 * s.z * pow(max(s.w, 0.0), 0.875) * 2.2) * (1.0 - held);
  let auto_ = min(grow, s.z * 0.5);
  s.z -= auto_; s.w += auto_;
  let dry = sat(1.0 - s.y / qs);
  let evap = min(s.w, dt * 0.004 * dry * sqrt(max(s.w, 0.0)));
  s.w -= evap; s.y += evap; s.x -= LV / (CP * ex) * evap * 0.001;

  // The wider weather pulls untouched air towards today's pattern of clouds.
  // Between clouds, air sinks slowly, and warms and dries as it does. That is what keeps blue
  // gaps open; without it, rising thermals would fill the whole sky within minutes.
  let gap = fall(0.0, 0.25, seed.x);
  let nature = sat(dt * F.env.y * mix(11.0, 13.0, gap)) * wild;
  // New weather may fill any empty air, but leaves drawn clouds alone.
  let open = select(wild, 1.0, hand > 0.0 && s.z < 0.05);
  let settle = sat(F.env.x) * open;
  let pull = max(nature, settle);
  let cloudy = step(0.02, seed.x);
  s.z = mix(s.z, seed.x, pull);
  s.y = mix(s.y, mix(e.w, qs, cloudy), pull);
  s.x = mix(s.x, theta0 * 0.001 * seed.x, max(settle, sat(dt / mix(130.0, 90.0, gap)) * wild));
  s.w *= 1.0 - settle;
  s.y = mix(s.y, e.w, sat(dt / 1500.0) * (1.0 - cloudy) * (1.0 - abs(hand)));

  // Buoyancy: warm and moist air rises, the weight of water drags it down.
  let B = G * (s.x / theta0 + 0.00061 * (s.y - e.w) - 0.001 * (s.z + s.w));
  v.y += dt * B * (1.0 - held);

  // Sun-warmed ground sends up thermals that feed the cloud bases.
  if (id.y < 7u) {
    let n = textureSampleLevel(noiseT, samp, vec3f(uvw.x * 3.0, F.sim.w / 5200.0, uvw.z), 0.0).r;
    let plume = smoothstep(0.48, 0.72, n) * F.wind.z * wild;
    s.x += dt * plume * 0.0022; s.y += dt * plume * 0.003;
  }

  // Vorticity confinement gives back the small eddies the grid smears away. An 80 m eddy turns
  // over in about a minute, so energy is returned at that pace and no faster.
  let wx = textureLoad(rotT, iwrap(i + vec3i(1, 0, 0)), 0).w - textureLoad(rotT, iwrap(i - vec3i(1, 0, 0)), 0).w;
  let wy = textureLoad(rotT, iwrap(i + vec3i(0, 1, 0)), 0).w - textureLoad(rotT, iwrap(i - vec3i(0, 1, 0)), 0).w;
  let wz = textureLoad(rotT, iwrap(i + vec3i(0, 0, 1)), 0).w - textureLoad(rotT, iwrap(i - vec3i(0, 0, 1)), 0).w;
  let N = vec3f(wx, wy, wz); let nl = length(N);
  if (nl > 1e-6) { v = vec4f(v.xyz + dt * F.sim.z * 0.032 * CELL * cross(N / nl, textureLoad(rotT, id, 0).xyz) * (1.0 - held), v.w); }

  // Wind is stronger higher up, which leans tall clouds over.
  let h = uvw.y;
  let shear = vec2f(F.wind.x, F.wind.y) * 0.22 * (h - 0.35);
  let sv = sat(dt / 900.0) * (1.0 - held);
  v.x = mix(v.x, shear.x, sv); v.z = mix(v.z, shear.y, sv);
  v = vec4f(v.xyz * exp(-dt * (mix(1.0 / 170.0, 1.0 / 1400.0, sat(-hand)) + smoothstep(0.84, 1.0, h) / 25.0 + held / 14.0)), v.w);
  let sp = length(v.xyz);
  if (sp > 32.0) { v = vec4f(v.xyz * 32.0 / sp, v.w); }

  // Work done by hand fades back to nature unless it is being held.
  if (hand > 0.0) { v.w = max(0.0, hand * exp(-dt * (1.0 - hold) / 420.0)) * (1.0 - settle); }
  else if (hand < 0.0) {
    v.w = min(0.0, hand + dt * (0.0006 + hold * 0.0022));
    if (v.w > -0.35 && s.z > 0.12 && hold > 0.05) { v.w = 1.0; }
  }
  if (id.y == 0u || id.y == NY - 1u) { v.y = 0.0; }
  s = vec4f(clamp(s.x, -12.0, 12.0), max(s.y, 0.0), clamp(s.z, 0.0, 4.0), clamp(s.w, 0.0, 4.0));
  textureStore(velO, id, fair(v, id)); textureStore(sclO, id, fair(s, id));
}

// ---------------------------------------------------------------- pressure
@compute @workgroup_size(8, 8, 4)
fn divergence(@builtin(global_invocation_id) id: vec3u) {
  let i = vec3i(id);
  let x = textureLoad(velT, iwrap(i + vec3i(1, 0, 0)), 0).x - textureLoad(velT, iwrap(i - vec3i(1, 0, 0)), 0).x;
  let z = textureLoad(velT, iwrap(i + vec3i(0, 0, 1)), 0).z - textureLoad(velT, iwrap(i - vec3i(0, 0, 1)), 0).z;
  var a = textureLoad(velT, iwrap(i + vec3i(0, 1, 0)), 0).y; var b = textureLoad(velT, iwrap(i - vec3i(0, 1, 0)), 0).y;
  if (id.y == NY - 1u) { a = 0.0; } if (id.y == 0u) { b = 0.0; }
  divg[idx(i)] = 0.5 * (x + z + a - b);
}
fn relax(id: vec3u, colour: u32) {
  // Red-black over-relaxation: each half sweep touches every other cell.
  let i = vec3i(vec3u(id.x * 2u + ((id.y + id.z + colour) & 1u), id.y, id.z));
  let c = idx(i);
  let sum = pres[idx(i + vec3i(1, 0, 0))] + pres[idx(i - vec3i(1, 0, 0))]
          + pres[idx(i + vec3i(0, 1, 0))] + pres[idx(i - vec3i(0, 1, 0))]
          + pres[idx(i + vec3i(0, 0, 1))] + pres[idx(i - vec3i(0, 0, 1))];
  pres[c] = mix(pres[c], (sum - divg[c]) / 6.0, 1.72);
}
@compute @workgroup_size(4, 8, 4) fn red(@builtin(global_invocation_id) id: vec3u) { if (id.x < NX / 2u) { relax(id, 0u); } }
@compute @workgroup_size(4, 8, 4) fn black(@builtin(global_invocation_id) id: vec3u) { if (id.x < NX / 2u) { relax(id, 1u); } }

@compute @workgroup_size(8, 8, 4)
fn project(@builtin(global_invocation_id) id: vec3u) {
  let i = vec3i(id);
  let g = 0.5 * vec3f(pres[idx(i + vec3i(1, 0, 0))] - pres[idx(i - vec3i(1, 0, 0))],
                      pres[idx(i + vec3i(0, 1, 0))] - pres[idx(i - vec3i(0, 1, 0))],
                      pres[idx(i + vec3i(0, 0, 1))] - pres[idx(i - vec3i(0, 0, 1))]);
  var v = textureLoad(velT, id, 0);
  v = vec4f(v.xyz - g, v.w);
  if (id.y == 0u || id.y == NY - 1u) { v.y = 0.0; }
  textureStore(velO, id, fair(v, id));
}
