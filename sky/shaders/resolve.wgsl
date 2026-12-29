// Builds a sharp cloud image out of many slightly shifted, cheaper ones.
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var curC: texture_2d<f32>;
@group(0) @binding(3) var curD: texture_2d<f32>;
@group(0) @binding(4) var histT: texture_2d<f32>;
@group(0) @binding(5) var out: texture_storage_2d<rgba16float, write>;

fn catmull(uv: vec2f) -> vec4f {
  let n = F.res.zw; let p = uv * n; let c = floor(p - 0.5) + 0.5; let f = p - c;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2; let t0 = (c - 1.0) / n; let t3 = (c + 2.0) / n; let t12 = (c + w2 / w12) / n;
  var r = textureSampleLevel(histT, lin, vec2f(t12.x, t0.y), 0.0) * w12.x * w0.y;
  r += textureSampleLevel(histT, lin, vec2f(t0.x, t12.y), 0.0) * w0.x * w12.y;
  r += textureSampleLevel(histT, lin, t12, 0.0) * w12.x * w12.y;
  r += textureSampleLevel(histT, lin, vec2f(t3.x, t12.y), 0.0) * w3.x * w12.y;
  r += textureSampleLevel(histT, lin, vec2f(t12.x, t3.y), 0.0) * w12.x * w3.y;
  let s = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return r / s;
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(vec2f(id.xy) >= F.res.zw)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / F.res.zw;
  let lp = uv * F.low.xy; let c = vec2i(floor(lp - F.low.zw + 0.5));
  let top = vec2i(F.low.xy) - 1;
  var sum = vec4f(0.0); var ws = 0.0; var m1 = vec4f(0.0); var m2 = vec4f(0.0);
  var near = 9.0; var depth = 40000.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(c + vec2i(x, y), vec2i(0), top);
    let s = textureLoad(curC, q, 0);
    let d = lp - (vec2f(c + vec2i(x, y)) + F.low.zw); let r = dot(d, d);
    let w = exp(-r * 2.6);
    sum += s * w; ws += w; m1 += s; m2 += s * s;
    if (r < near) { near = r; depth = textureLoad(curD, q, 0).x; }
  } }
  let cur = sum / ws; m1 /= 9.0; m2 /= 9.0;
  let sd = sqrt(max(m2 - m1 * m1, vec4f(0.0)));

  // Where this bit of cloud was a frame ago, allowing for the wind and for the viewer moving.
  let p = F.cam.xyz + viewDir(uv) * depth - vec3f(F.drift.z, 0.0, F.drift.w) - F.pcam.xyz;
  let z = dot(p, F.pFwd.xyz);
  let n = vec2f(dot(p, F.pRight.xyz) / (z * F.pRight.w), dot(p, F.pUp.xyz) / (z * F.pUp.w));
  let pu = vec2f(n.x * 0.5 + 0.5, 0.5 - n.y * 0.5);
  var o = cur;
  if (F.misc.y > 0.5 && z > 0.0 && all(pu > vec2f(0.0)) && all(pu < vec2f(1.0))) {
    let g = 1.35;
    let h = clamp(catmull(pu), m1 - sd * g - 1e-5, m1 + sd * g + 1e-5);
    let scale = F.res.z / F.low.x;
    let a = mix(0.035, 0.16, exp(-near * scale * scale * 1.2));
    o = mix(h, cur, a);
  }
  textureStore(out, id.xy, vec4f(o.rgb, sat(o.a)));
}
