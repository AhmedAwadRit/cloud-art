// Thin helpers over WebGPU: shader loading, pipelines and cached bind groups.
export const GRID = { NX: 240, NY: 72, NZ: 80, CELL: 80, BOX0: [-9600, 500, 5200] };

const HEADER = `const NX = ${GRID.NX}u; const NY = ${GRID.NY}u; const NZ = ${GRID.NZ}u;
const CELL = ${GRID.CELL}.0; const BOX0 = vec3f(${GRID.BOX0.map((v) => v.toFixed(1)).join(', ')});\n`;

const base = new URL('../shaders/', import.meta.url);
const texts = new Map();
const load = async (name) => {
  if (!texts.has(name)) {
    texts.set(name, fetch(new URL(name + '.wgsl', base)).then((r) => {
      if (!r.ok) throw new Error(`Could not load shader ${name} (${r.status})`);
      return r.text();
    }));
  }
  return texts.get(name);
};

export async function requestGPU() {
  if (!navigator.gpu) throw Object.assign(new Error('no-webgpu'), { code: 'no-webgpu' });
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw Object.assign(new Error('no-adapter'), { code: 'no-webgpu' });
  const features = ['timestamp-query'].filter((f) => adapter.features.has(f));
  const device = await adapter.requestDevice({ requiredFeatures: features });
  return { adapter, device, timing: features.includes('timestamp-query') };
}

export class Kit {
  constructor(device) {
    this.device = device;
    this.groups = new Map();
    this.ids = new WeakMap();
    this.nextId = 1;
    this.problems = [];
  }

  async module(name) {
    const atmosphere = /^(atmo_|clouds|composite|dayline)/.test(name) ? await load('atmosphere') : '';
    let body = await load(name);
    if (body.includes('//#include atmo_lib')) body = body.replace('//#include atmo_lib', await load('atmo_lib'));
    const code = HEADER + (await load('common')) + atmosphere + body;
    const module = this.device.createShaderModule({ code, label: name });
    const info = await module.getCompilationInfo();
    const lines = code.split('\n');
    for (const m of info.messages) {
      if (m.type !== 'error') continue;
      const text = `${name}.wgsl: ${m.message}\n    ${lines[m.lineNum - 1]?.trim()}`;
      this.problems.push(text);
      console.error(text);
    }
    return module;
  }

  compute(module, entryPoint = 'main', constants) {
    return this.device.createComputePipelineAsync({
      label: `${module.label}/${entryPoint}`, layout: 'auto', compute: { module, entryPoint, constants },
    });
  }

  render(module, format) {
    return this.device.createRenderPipelineAsync({
      label: module.label, layout: 'auto', vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format }] }, primitive: { topology: 'triangle-list' },
    });
  }

  id(o) {
    if (!this.ids.has(o)) this.ids.set(o, this.nextId++);
    return this.ids.get(o);
  }

  /** entries: { bindingNumber: GPUBuffer | GPUTextureView | GPUSampler } */
  bind(pipeline, entries) {
    let key = this.id(pipeline) + ':';
    for (const k in entries) key += k + '=' + this.id(entries[k]) + ',';
    let g = this.groups.get(key);
    if (!g) {
      g = this.device.createBindGroup({
        label: pipeline.label, layout: pipeline.getBindGroupLayout(0),
        entries: Object.entries(entries).map(([binding, r]) => ({
          binding: Number(binding), resource: r instanceof GPUBuffer ? { buffer: r } : r,
        })),
      });
      this.groups.set(key, g);
    }
    return g;
  }

  texture3D(label, [w, h, d], format = 'rgba16float', extra = {}) {
    const t = this.device.createTexture({
      label, dimension: '3d', size: [w, h, d], format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
      ...extra,
    });
    t.view = t.createView();
    return t;
  }

  texture2D(label, [w, h], format = 'rgba16float', render = false) {
    const t = this.device.createTexture({
      label, size: [Math.max(1, w), Math.max(1, h)], format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC
        | (render ? GPUTextureUsage.RENDER_ATTACHMENT : 0),
    });
    t.view = t.createView();
    return t;
  }

  uniform(label, size) {
    return this.device.createBuffer({ label, size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  storage(label, size, extra = 0) {
    return this.device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | extra });
  }
}
