// Hillaire's infinite-bounce approximation, folded into one small table.
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var transT: texture_2d<f32>;
@group(0) @binding(3) var out: texture_storage_2d<rgba16float, write>;
fn trans(r: f32, mu: f32) -> vec3f {
  if (hitsGround(r, mu)) { return vec3f(0.0); }
  let n = vec2f(textureDimensions(transT));
  return textureSampleLevel(transT, lin, (transUV(r, mu) * (n - 1.0) + 0.5) / n, 0.0).rgb;
}
@compute @workgroup_size(4, 4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = vec2f(textureDimensions(out));
  let uv = vec2f(id.xy) / (n - 1.0);
  let mus = uv.x * 2.0 - 1.0; let r = RG + 0.01 + uv.y * (RT - RG - 0.02);
  let sun = vec3f(sqrt(max(0.0, 1.0 - mus * mus)), mus, 0.0);
  var L = vec3f(0.0); var fms = vec3f(0.0);
  for (var i = 0; i < 8; i++) { for (var j = 0; j < 8; j++) {
    let mu = 1.0 - 2.0 * (f32(i) + 0.5) / 8.0; let ph = 2.0 * PI * (f32(j) + 0.5) / 8.0;
    let s = sqrt(1.0 - mu * mu); let dir = vec3f(s * cos(ph), mu, s * sin(ph));
    let ground = hitsGround(r, mu);
    let d = raySphere(r, mu, select(RT, RG, ground));
    let dx = d / 20.0; var T = vec3f(1.0); var l = vec3f(0.0); var f = vec3f(0.0);
    for (var k = 0.5; k < 20.0; k += 1.0) {
      let p = vec3f(0.0, r, 0.0) + dir * (k * dx); let ri = length(p);
      let a = airAt(ri - RG); let st = exp(-a.ext * dx);
      let sc = a.ray + a.mie; let w = (1.0 - st) / max(a.ext, vec3f(1e-7));
      l += T * trans(ri, dot(p, sun) / ri) * sc / (4.0 * PI) * w;
      f += T * sc * w; T *= st;
    }
    if (ground) {
      let p = normalize(vec3f(0.0, r, 0.0) + dir * d);
      l += T * trans(RG + 0.001, dot(p, sun)) * max(0.0, dot(p, sun)) * GROUND / PI;
    }
    L += l / 64.0; fms += f / 64.0;
  } }
  textureStore(out, id.xy, vec4f(L / (1.0 - fms), 1.0));
}
