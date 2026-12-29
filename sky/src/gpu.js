// Thin helpers over WebGPU: grid sizes, shader loading, pipelines and cached bind groups.

/**
 * Each level sets how finely the air is simulated and how carefully it is drawn.
 *   grid      cells across, up, across, and their size in metres (always about 19.2 km wide)
 *   pixels    most pixels to draw, in millions        cloud  cloud picture, relative to the screen
 *   rays      how many pixels wide each ray is        steps  most steps along a ray
 *   detail    2 adds puffs down to a few metres       taps   checks towards the sun at every step
 *   stride    smaller steps are finer                 every  run the air every so many frames
 *   parts     light is refreshed over this many frames
 */
export const QUALITY = {
  low: { name: 'Low', grid: [160, 64, 160, 120], pixels: 2.3, cloud: 0.62, rays: 2, steps: 110, detail: 1, taps: 2, stride: 1.7, every: 2, parts: 2, pressure: 8 },
  medium: { name: 'Medium', grid: [192, 80, 192, 100], pixels: 3.7, cloud: 0.8, rays: 2, steps: 150, detail: 2, taps: 2, stride: 1.3, every: 2, parts: 2, pressure: 10 },
  high: { name: 'High', grid: [240, 96, 240, 80], pixels: 5.0, cloud: 1, rays: 2, steps: 200, detail: 2, taps: 4, stride: 1.0, every: 2, parts: 2, pressure: 12 },
  ultra: { name: 'Ultra', grid: [320, 128, 320, 60], pixels: 9, cloud: 1, rays: 1.5, steps: 280, detail: 2, taps: 5, stride: 0.75, every: 2, parts: 4, pressure: 14 },
};
export const Y0 = 200;                       // bottom of the simulated air (m)
export const GRID = { NX: 0, NY: 0, NZ: 0, CELL: 0, L: 0, H: 0 };
let HEADER = '';
export function setGrid([NX, NY, NZ, CELL]) {
  Object.assign(GRID, { NX, NY, NZ, CELL, L: NX * CELL, H: NY * CELL });
  HEADER = `const NX = ${NX}u; const NY = ${NY}u; const NZ = ${NZ}u;\nconst CELL = ${CELL}.0; const Y0 = ${Y0}.0;\n`;
}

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
    this.problems = []; this.made = [];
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
    this.made.push(t); t.view = t.createView();
    return t;
  }

  texture2D(label, [w, h], format = 'rgba16float', render = false) {
    const t = this.device.createTexture({
      label, size: [Math.max(1, w), Math.max(1, h)], format,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC
        | (render ? GPUTextureUsage.RENDER_ATTACHMENT : 0),
    });
    this.made.push(t); t.view = t.createView();
    return t;
  }

  uniform(label, size) {
    return this.device.createBuffer({ label, size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  storage(label, size, extra = 0) {
    const b = this.device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | extra });
    this.made.push(b); return b;
  }
}
