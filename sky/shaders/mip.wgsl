@group(0) @binding(1) var src: texture_3d<f32>;
@group(0) @binding(2) var dst: texture_storage_3d<rgba8unorm, write>;
@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = textureDimensions(dst);
  if (any(id >= n)) { return; }
  var s = vec4f(0.0);
  for (var k = 0u; k < 8u; k++) {
    s += textureLoad(src, id * 2u + vec3u(k & 1u, (k >> 1u) & 1u, (k >> 2u) & 1u), 0);
  }
  textureStore(dst, id, s / 8.0);
}
