@group(0) @binding(1) var out: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = vec2f(textureDimensions(out));
  let uv = (vec2f(id.xy)) / (n - 1.0);
  let H = sqrt(RT * RT - RG * RG);
  let rho = H * uv.y; let r = sqrt(rho * rho + RG * RG);
  let dmin = RT - r; let dmax = rho + H;
  let d = dmin + uv.x * (dmax - dmin);
  let mu = select((H * H - rho * rho - d * d) / (2.0 * r * d), 1.0, d < 1e-4);
  var od = vec3f(0.0);
  let steps = 48.0; let dx = d / steps;
  for (var i = 0.5; i < steps; i += 1.0) {
    let t = i * dx; let ri = sqrt(r * r + t * t + 2.0 * r * mu * t);
    od += airAt(ri - RG).ext * dx;
  }
  textureStore(out, id.xy, vec4f(exp(-od), 1.0));
}
