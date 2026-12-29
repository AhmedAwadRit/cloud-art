// Today's pattern of clouds: where the wider weather wants them. It covers 19.2 km, repeats, and is
// rewritten a few slices per frame, so the clouds in it grow and fade over their own life cycles.
struct Seed {
  a: vec4f,   // kind, amount, base (m), top (m)
  b: vec4f,   // spacing (m), height (m), seed, life phase
  c: vec4f,   // first slice, wispiness, layer thickness (m), second layer amount
};
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var noiseT: texture_3d<f32>;
@group(0) @binding(3) var out: texture_storage_3d<rgba16float, write>;
@group(0) @binding(4) var<uniform> S: Seed;

const TILE = 19200.0;
fn tex(p: vec3f, size: f32, salt: f32) -> vec4f {    // size must divide the tile, so the pattern repeats cleanly
  return textureSampleLevel(noiseT, samp, p / size + vec3f(0.0, salt, 0.0), 0.0);
}
// How strongly warm air rises at each place. Its strongest spots become the tallest turrets.
// Rising air comes in bubbles rather than columns, so the finer parts of it change with height too.
fn updraught(xz: vec2f, h: f32, spacing: f32, seed: f32) -> vec2f {
  let n = max(round(TILE / (spacing * 5.0)), 1.0); let size = TILE / n;
  let p = vec3f(xz.x, 0.0, xz.y); let life = S.b.w;
  // Only the broad shape of the updraught reaches all the way up. (A blurred lookup leaves out the rest.)
  let a = textureSampleLevel(noiseT, samp, (p + vec3f(0.0, h * 0.3, 0.0)) / size + vec3f(0.0, seed + life, 0.0), 3.2);
  let b = tex(vec3f(p.z, h, p.x) + 777.0, size * 0.5, seed * 1.7 + life * 1.6);
  let c = textureSampleLevel(noiseT, samp, p / TILE + vec3f(0.0, seed * 0.6 + life * 0.5, 0.0), 3.6);
  return vec2f((a.g - 0.74) * 1.15 + (c.r - 0.68) * 0.80 + (c.b - 0.74) * 0.35, (b.g - 0.74) * mix(0.30, 0.75, sat(h / 700.0)));
}
// Rolls and cells of a layer cloud: convection turning over in a thin sheet.
fn sheet(p: vec3f, size: f32, amount: f32) -> vec2f {
  let life = S.b.z * 0.381 + S.b.w; let q = vec3f(p.x, 0.0, p.z);
  let big = tex(q, 9600.0, life);
  let bend = (vec3f(big.r, 0.0, big.g) - vec3f(0.68, 0.0, 0.74)) * 1100.0;
  let cell = tex((q + bend).zyx, size, life * 2.0 + 0.37).g;
  let sm = tex(q + bend, size * 0.5, life * 3.0 + 0.71).g;
  let f = (cell - 0.74) * 2.6 + (sm - 0.74) * 1.1 + (big.r - 0.68) * 1.7 + (amount - 0.5) * 1.6;
  return vec2f(f, cell * 0.7 + sm * 0.3);
}

@compute @workgroup_size(8, 8, 4)
fn main(@builtin(global_invocation_id) id0: vec3u) {
  let id = id0 + vec3u(0u, 0u, u32(S.c.x));
  if (id.z >= NZ) { return; }
  let g = (vec3f(id) + 0.5) * CELL; let y = Y0 + g.y;
  let p = vec3f(g.x, y, g.z);
  let kind = i32(S.a.x); let seed = S.b.z * 0.381;
  let n1 = tex(p, 3200.0, seed); let n2 = tex(p.zxy, 1600.0, seed * 1.3);
  let low = tex(vec3f(p.x, 0.0, p.z), 6400.0, seed * 2.1);
  let base = S.a.z + (low.r - 0.68) * 150.0;
  var f = -1.0; var wisp = S.c.y; var load = 1.0; var scale = 3300.0;   // f > 0 is cloud; scale turns it into metres

  if (kind == 1 || kind == 3) {
    // Heaped cloud. Air strong enough to pass its condensation level makes cloud, and the stronger
    // it is the higher it goes. That gives flat, shared bases and domed tops of every height.
    let lean = (p.xz + (n1.ra - vec2f(0.68, 0.44)) * 700.0 * sat((y - base) / 500.0));
    let rise = updraught(lean, max(y - base, 0.0), S.b.x, seed);
    var up = rise.x + mix(-0.30, 0.10, S.a.y);
    var tall = S.b.y; let h0 = max(y - base, 0.0);
    if (kind == 3) {
      let at = patternAt(vec2f(-900.0, 8200.0), textureSampleLevel(noiseT, samp, vec3f(-900.0, 7000.0, 8200.0) / PATCH, 3.0)).xy * TILE;
      var d = p.xz - at; d -= TILE * round(d / TILE);
      let core = 1.0 - length(d * vec2f(1.0, 1.12)) / 3300.0;
      up = max(up, core * 0.62 + (up + 0.08) * 0.8 * sat(core * 4.0 + 0.6)); tall = mix(tall, 5200.0, smoothstep(0.0, 0.35, core));
      let h = sat(h0 / (S.a.w - base));
      // Where the tower meets the stratosphere it spreads into an anvil of ice.
      // The wind up there carries it off to one side, thinning as it goes, with fibres along the flow.
      let r = length((d - vec2f(2700.0, 500.0)) * vec2f(0.62, 0.92)) / 5000.0;
      let fibre = tex(vec3f(p.z * 1.0, p.y * 0.5, p.x * 0.25 + p.z * 0.25), 4800.0, seed * 0.7).a - 0.44;
      let mid = 0.915 - 0.03 * sat(1.0 - r * 1.6); let deep = mix(0.105, 0.030, sat(r * 1.05));
      let anvil = (1.0 - r) * 0.42 + fibre * 0.30 * sat(r * 1.4) + (low.r - 0.68) * 0.40 - pow(abs(h - mid) / deep, 2.0) * 0.10;
      f = anvil; wisp = max(wisp, smoothstep(0.78, 0.86, h) * mix(0.30, 0.92, sat(r * 1.1)));
      if (h > 0.985) { up = -1.0; }
      // A ragged deck around its foot, with sagging pouches underneath.
      let shelf = sheet(p, 3200.0, 0.74); let floor_ = (0.72 - shelf.y) * 520.0;
      f = max(f, (shelf.x * 0.5 + 0.35 + min(core, 0.3) * 1.3) * 0.10 - pow((h0 - 260.0 - floor_) / 420.0, 2.0) * 0.12);
    }
    let h = h0 / tall;
    // Knobbly all over, more so towards the top, where the cloud is still boiling upwards.
    let knob = (n1.g - 0.74) * mix(0.12, 0.30, sat(h * 1.8)) + (n2.g - 0.74) * mix(0.05, 0.11, sat(h * 2.2));
    // Bumps may dig in as deep as they like but only stick out so far, or they would float off alone.
    let bump = rise.y + knob; let most = 0.055 + 0.03 * h;
    f = max(f, up + select(bump, most * (1.0 - exp(-bump / most)), bump > 0.0) + 0.02 - 0.24 * h * h);
    load = mix(0.72, 1.5, sat(h0 / 1500.0));         // cloud gets wetter with height, as rising air cools
    f = min(f, (y - base) / scale);
    wisp = max(wisp, 0.42 * fall(0.0, 170.0, y - base));
  }
  if (kind == 2 || S.c.w > 0.0) {                    // layer cloud
    let amount = select(S.c.w, S.a.y, kind == 2);
    let s = sheet(p, S.b.x, amount);
    let thick = S.c.z * (0.30 + 0.80 * sat(s.x)); let mid = S.a.z + S.c.z * 0.5 + (0.74 - s.y) * S.c.z * 0.5;
    let h = (y - mid) / (thick * 0.55);
    scale = S.c.z * 1.1; f = max(f, min(s.x * 0.75, 0.6) * 0.8 + (n1.g - 0.74) * 0.5 - h * h * 0.42);
    wisp = max(wisp, 0.35 * fall(-0.6, 0.0, h));
  }
  let q = clamp(0.30 + f * scale / (2.6 * CELL), 0.0, 1.0) * load * step(-0.99, f);
  textureStore(out, id, vec4f(q, wisp, 0.0, 0.0));
}
