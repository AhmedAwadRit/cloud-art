// Glare, automatic exposure and film response.
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var src: texture_2d<f32>;
@group(0) @binding(3) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var base: texture_2d<f32>;
@group(0) @binding(5) var<storage, read_write> expo: array<f32, 4>;
@group(0) @binding(6) var<storage, read> expoR: array<f32, 4>;
@group(0) @binding(7) var glare: texture_2d<f32>;
@group(0) @binding(8) var<storage, read> amb: array<vec4f, 4>;

@compute @workgroup_size(8, 8)
fn down(@builtin(global_invocation_id) id: vec3u) {
  let n = vec2f(textureDimensions(dst)); if (any(vec2f(id.xy) >= n)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / n; let t = 1.0 / vec2f(textureDimensions(src));
  var s = vec3f(0.0); var ws = 0.0;
  for (var k = 0; k < 9; k++) {
    let o = vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0);
    let c = min(textureSampleLevel(src, lin, uv + o * t * 1.4, 0.0).rgb, vec3f(6000.0));
    let w = exp(-dot(o, o) * 0.5); s += c * w; ws += w;
  }
  textureStore(dst, id.xy, vec4f(s / ws, 1.0));
}
@compute @workgroup_size(8, 8)
fn up(@builtin(global_invocation_id) id: vec3u) {
  let n = vec2f(textureDimensions(dst)); if (any(vec2f(id.xy) >= n)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / n; let t = 1.0 / vec2f(textureDimensions(src));
  var s = vec3f(0.0); var ws = 0.0;
  for (var k = 0; k < 9; k++) {
    let o = vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0); let w = exp(-dot(o, o) * 0.6);
    s += textureSampleLevel(src, lin, uv + o * t, 0.0).rgb * w; ws += w;
  }
  let b = textureSampleLevel(base, lin, uv, 0.0).rgb;
  textureStore(dst, id.xy, vec4f(mix(b, s / ws, 0.58), 1.0));
}
@compute @workgroup_size(1)
fn meter() {
  let n = textureDimensions(src); var s = 0.0; var c = 0.0;
  for (var y = 0u; y < n.y; y++) { for (var x = 0u; x < n.x; x++) {
    let l = dot(textureLoad(src, vec2u(x, y), 0).rgb, vec3f(0.2126, 0.7152, 0.0722));
    s += log2(clamp(l, 1e-5, 3.0)); c += 1.0;
  } }
  let avg = s / c;
  // Night should still look like night, so dark scenes aim for a darker picture.
  let aim = mix(-3.9, -1.35, smoothstep(-13.0, -3.2, avg));
  // Never expose so far that sunlit cloud burns out.
  let W = vec3f(0.2126, 0.7152, 0.0722);
  let white = 0.23 * dot(amb[3].rgb, W) + 0.8 * dot(amb[0].rgb, W);
  // Under heavy cloud there is no sunlit white in view, so the shutter may stay open longer.
  let top = log2(0.84 / max(white, 1e-5)); let want = min(aim - avg, top + 1.9 * (1.0 - exp(-max(aim - avg - top, 0.0) / 2.6)));
  let snap = expo[1] < 0.5 || F.misc.y < 0.5;
  expo[0] = select(mix(expo[0], want, 0.045), want, snap); expo[1] = 1.0; expo[2] = avg;
}

struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return V(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y));
}
// Film response: true colour through the midtones, a gentle toe, and highlights that roll
// off to white (after the Khronos PBR Neutral curve) so cloud tops keep their shape.
fn film(c0: vec3f) -> vec3f {
  var c = max(c0, vec3f(0.0));
  let l0 = max(dot(c, vec3f(0.2126, 0.7152, 0.0722)), 1e-6);
  let l1 = 0.45 * pow(l0 / 0.45, 1.07);                // a little contrast around the mid grey
  c *= mix(l1 / l0, 1.0, smoothstep(0.4, 1.6, l0));
  let x = min(c.r, min(c.g, c.b)); c -= 0.6 * select(0.04, x - 6.25 * x * x, x < 0.08);
  let start = 0.60; let peak = max(c.r, max(c.g, c.b));
  if (peak >= start) {
    let d = 1.0 - start; let np = 1.0 - d * d / (peak + d - start);
    c *= np / peak; c = mix(vec3f(np), c, 1.0 / (0.22 * (peak - np) + 1.0));
  }
  return pow(clamp(c, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
}
@fragment fn fs(v: V) -> @location(0) vec4f {
  let hdr = textureSampleLevel(src, lin, v.uv, 0.0).rgb;
  let gl = textureSampleLevel(glare, lin, v.uv, 0.0).rgb;
  let q = (v.uv - 0.5) * vec2f(1.0, 0.75);
  var c = mix(hdr, gl, 0.05) * exp2(expoR[0] + F.look.y) * (1.0 - 0.32 * dot(q, q));
  // White balance like a camera: neutral at noon, but let sunset stay warm.
  let s = amb[3].rgb; let sl = dot(s, vec3f(0.2126, 0.7152, 0.0722));
  let wb = mix(vec3f(1.0), sl / max(s, vec3f(1e-5)), 0.6 * smoothstep(0.10, 0.45, F.sun.y));
  c *= wb;
  // By moonlight our eyes lose colour and lean towards blue.
  let dark = smoothstep(-0.06, -0.20, F.sun.y);
  c = mix(c, dot(c, vec3f(0.18, 0.62, 0.20)) * vec3f(0.74, 0.93, 1.34), 0.72 * dark);
  c = film(c);
  let n = rnd3(vec3i(vec2i(v.pos.xy), i32(F.fwd.w) % 512));
  return vec4f(c + (n.x + n.y - 1.0) / 255.0, 1.0);
}
