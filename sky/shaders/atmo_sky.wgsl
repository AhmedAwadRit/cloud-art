// The whole dome of the sky, squeezed so the horizon keeps the most detail.
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var transT: texture_2d<f32>;
@group(0) @binding(3) var multiT: texture_2d<f32>;
@group(0) @binding(4) var out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var<storage, read_write> amb: array<vec4f, 4>;
//#include atmo_lib
fn skyAt(dir: vec3f) -> vec3f {
  let r = RG + F.cam.y * 0.001; let o = vec3f(0.0, r, 0.0);
  let g = hitsGround(r, dir.y);
  var T = vec3f(1.0);
  let d = raySphere(r, dir.y, select(RT, RG, g));
  var L = scatter(o, dir, d, 34.0, &T);
  if (g) {
    let n = normalize(o + dir * d);
    let s = dot(n, F.sun.xyz); let m = dot(n, F.moon.xyz);
    L += T * GROUND / PI * (F.sun.w * (trans(RG, s) * max(s, 0.0) + multi(RG, s) * PI)
                          + F.moon.w * (trans(RG, m) * max(m, 0.0) + multi(RG, m) * PI));
  }
  return L;
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = vec2f(textureDimensions(out));
  let u = f32(id.x) / n.x; let v = f32(id.y) / (n.y - 1.0);
  let c = v * 2.0 - 1.0; let lat = sign(c) * c * c * PI * 0.5; let az = u * 2.0 * PI;
  textureStore(out, id.xy, vec4f(skyAt(vec3f(cos(lat) * sin(az), sin(lat), cos(lat) * cos(az))), 1.0));
}
// Average light arriving from the sky above and from the haze and ground below.
@compute @workgroup_size(1)
fn ambient() {
  var up = vec3f(0.0); var dn = vec3f(0.0); var wu = 0.0; var wd = 0.0; var hz = vec3f(0.0);
  for (var i = 0; i < 8; i++) {
    let az = (f32(i) + 0.5) / 8.0 * 2.0 * PI;
    for (var j = 0; j < 4; j++) {
      let y = (f32(j) + 0.5) / 4.0; let s = sqrt(1.0 - y * y);
      up += skyAt(vec3f(s * sin(az), y, s * cos(az))); wu += 1.0;
      dn += skyAt(vec3f(s * sin(az), -y, s * cos(az))); wd += 1.0;
    }
    hz += skyAt(vec3f(sin(az), 0.03, cos(az))) / 8.0;
  }
  amb[0] = vec4f(up / wu, 0.0); amb[1] = vec4f(dn / wd, 0.0); amb[2] = vec4f(hz, 0.0);
  let r = RG + 1.5;
  amb[3] = vec4f(F.sun.w * trans(r, F.sun.y), 0.0);
}
