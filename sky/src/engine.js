// Owns every GPU resource and runs one frame: hand tools, air, light, picture.
import { Kit, GRID, QUALITY, Y0, setGrid, requestGPU } from './gpu.js';
import { buildProfile, phaseParams, extinction } from './physics.js';

const MAX_HAND = 8, SEED_SLICES = 4;

export const TOOLS = { draw: 1, pull: 2, punch: 3, comb: 4, lift: 5, clear: 6 };

export class Engine {
  /** Ask for the graphics card once, bake the noise on it, and time that to judge how fast it is. */
  static async connect() {
    const gpu = await requestGPU();
    const { noise, ms } = await bakeNoise(gpu.device);
    return { ...gpu, noise, bakeMs: ms };
  }

  /** quality: a key of QUALITY. from: an engine to carry the sky over from. */
  static async create(gpu, canvas, strip, quality, from) {
    setGrid(QUALITY[quality].grid);
    const e = new Engine(gpu, canvas, strip, quality);
    await e.init();
    if (from) e.adopt(from);
    return e;
  }

  constructor({ device, adapter, timing, noise }, canvas, strip, quality) {
    Object.assign(this, { device, adapter, timing, canvas, strip, quality, noiseView: noise });
    this.q = QUALITY[quality]; this.grid = { ...GRID };
    this.undoMost = GRID.NX > 200 ? 3 : 6;
    this.kit = new Kit(device);
    this.frame = 0; this.v = 0; this.s = 0;
    this.drift = [0, 0]; this.simTime = 0; this.owed = 0; this.driftOwed = 0;
    this.valid = false; this.settle = 1; this.seedZ = 0; this.seedLife = 0;
    this.undoStack = []; this.spare = [];
    this.pickResult = { distance: -1, ambient: [0.1, 0.2, 0.4], horizon: [0.3, 0.3, 0.3], sun: [1, 1, 1] };
    this.gpuMs = 0; this.passMs = {};
    this.lost = device.lost;
    this.complain = (ev) => { this.kit.problems.push(ev.error.message); if (this.kit.problems.length < 12) console.error(ev.error.message); };
    device.addEventListener('uncapturederror', this.complain);
  }

  async init() {
    const { kit, device } = this, { NX, NY, NZ } = GRID;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.ctx = this.canvas.getContext('webgpu');
    this.ctx.configure({ device, format: this.format, alphaMode: 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    if (this.strip) {
      this.stripCtx = this.strip.getContext('webgpu');
      this.stripCtx.configure({ device, format: this.format, alphaMode: 'opaque' });
    }

    const t0 = performance.now(); this.boot = {};
    const names = ['sim', 'seed', 'atmo_trans', 'atmo_multi', 'atmo_sky', 'light', 'clouds', 'resolve', 'composite', 'post', 'dayline'];
    const mods = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await kit.module(n)])));
    if (kit.problems.length) throw new Error(kit.problems.join('\n'));
    const jobs = {
      adopt: kit.compute(mods.sim, 'adopt'), seed: kit.compute(mods.seed),
      hand: kit.compute(mods.sim, 'hand'), advect: kit.compute(mods.sim, 'advect'), vorticity: kit.compute(mods.sim, 'vorticity'),
      weather: kit.compute(mods.sim, 'weather'), divergence: kit.compute(mods.sim, 'divergence'),
      red: kit.compute(mods.sim, 'red'), black: kit.compute(mods.sim, 'black'), project: kit.compute(mods.sim, 'project'),
      trans: kit.compute(mods.atmo_trans), multi: kit.compute(mods.atmo_multi),
      sky: kit.compute(mods.atmo_sky), ambient: kit.compute(mods.atmo_sky, 'ambient'),
      light: kit.compute(mods.light), depthX: kit.compute(mods.light, 'depthX'), depthY: kit.compute(mods.light, 'depthY'), shape: kit.compute(mods.light, 'shape'), blocks: kit.compute(mods.light, 'blocks'), spread: kit.compute(mods.light, 'spread'), shadow: kit.compute(mods.light, 'shadow'),
      clouds: kit.compute(mods.clouds), probe: kit.compute(mods.clouds, 'probe'), resolve: kit.compute(mods.resolve),
      down: kit.compute(mods.post, 'down'), up: kit.compute(mods.post, 'up'), meter: kit.compute(mods.post, 'meter'),
      composite: kit.render(mods.composite, 'rgba16float'), post: kit.render(mods.post, this.format), dayline: kit.render(mods.dayline, this.format),
    };
    this.p = Object.fromEntries(await Promise.all(Object.entries(jobs).map(async ([k, v]) => [k, await v])));

    this.boot.pipelines = Math.round(performance.now() - t0);
    const S = [NX, NY, NZ];
    this.vel = [0, 1].map((i) => kit.texture3D('vel' + i, S));
    this.scl = [0, 1].map((i) => kit.texture3D('scl' + i, S));
    this.aux = [0, 1].map((i) => kit.texture3D('aux' + i, S));
    this.moved = kit.texture3D('moved', S); this.tmp = kit.texture3D('tmp', S); this.rot = kit.texture3D('rot', S);
    this.seedTex = kit.texture3D('seed', S);
    this.farShape = kit.texture3D('farShape', S); this.shape = kit.texture3D('shape', S); this.depth = [0, 1].map((i) => kit.texture3D('depth' + i, S)); this.lightTex = kit.texture3D('light', S); this.farLight = kit.texture3D('farLight', S);
    const B = [NX / 8, NY / 8, NZ / 8];
    this.skipT = [0, 1].map((i) => kit.texture3D('skip' + i, B)); this.farSkip = [0, 1].map((i) => kit.texture3D('farSkip' + i, B));
    this.shadowTex = kit.texture2D('shadow', [512, 512]);
    this.transTex = kit.texture2D('trans', [256, 64]); this.multiTex = kit.texture2D('multi', [32, 32]);
    this.skyTex = kit.texture2D('sky', [256, 144]);
    this.pres = kit.storage('pressure', NX * NY * NZ * 4); this.divg = kit.storage('divergence', NX * NY * NZ * 4);
    this.air = kit.storage('air', NY * 16); this.amb = kit.storage('ambient', 64);
    this.expo = kit.storage('exposure', 16); this.pick = kit.storage('pick', 64);
    this.U = kit.uniform('frame', 24 * 16); this.u = new Float32Array(24 * 4);
    this.handU = Array.from({ length: MAX_HAND }, (_, i) => kit.uniform('hand' + i, 96));
    this.seedU = kit.uniform('seedParams', 48);
    // Which slices of the light to refresh: everything, everything for the far pattern, then every nth.
    this.lightU = [[0, 1, 0, 0], [0, 1, 1, 0], ...Array.from({ length: this.q.parts }, (_, i) => [i, this.q.parts, 0, 0])].map((v, i) => {
      const b = kit.uniform('light' + i, 16); device.queue.writeBuffer(b, 0, new Float32Array(v)); return b;
    });
    this.topU = kit.uniform('oldTop', 16);
    this.cursorU = kit.uniform('cursor', 16); this.dayU = kit.uniform('day', 97 * 16);
    this.readers = Array.from({ length: 3 }, (_, i) => ({ busy: false, buf: device.createBuffer({ label: 'reader' + i, size: 64, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }) }));
    const smp = (addr, mip) => device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: mip ? 'linear' : 'nearest', ...addr });
    this.sGrid = smp({ addressModeU: 'repeat', addressModeV: 'clamp-to-edge', addressModeW: 'repeat' });
    this.sRep = smp({ addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' }, true);
    this.lin = smp({ addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

    if (this.timing) {
      this.qs = device.createQuerySet({ type: 'timestamp', count: 32 });
      this.qBuf = device.createBuffer({ size: 256, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
      this.qRead = device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      this.qBusy = false;
    }
    this.boot.total = Math.round(performance.now() - t0);
  }

  /** Take over the sky of an engine with a different grid, then let that one go. */
  adopt(old) {
    const { kit, device, p } = this, { NX, NY, NZ, H } = GRID;
    device.queue.writeBuffer(this.topU, 0, new Float32Array([H / old.grid.H, 0, 0, 0]));
    const enc = device.createCommandEncoder(), c = enc.beginComputePass();
    c.setPipeline(p.adopt);
    c.setBindGroup(0, kit.bind(p.adopt, { 1: this.sGrid, 2: old.vel[old.v].view, 3: old.scl[old.s].view, 4: old.aux[old.s].view, 5: this.vel[0].view, 6: this.scl[0].view, 7: this.aux[0].view, 18: this.topU }));
    c.dispatchWorkgroups(NX / 8, NY / 8, NZ / 4); c.end(); device.queue.submit([enc.finish()]);
    Object.assign(this, { adopted: true, drift: old.drift, simTime: old.simTime, seedLife: old.seedLife, lastHere: old.lastHere, pickResult: old.pickResult });
    old.free();
  }

  /** Give back all graphics memory. */
  free() {
    this.gone = true; this.device.removeEventListener('uncapturederror', this.complain);
    this.device.queue.onSubmittedWorkDone().then(() => { for (const t of this.kit.made) t.destroy(); });
  }

  resize(w, h, cloudScale) {
    w = Math.max(16, Math.round(w)); h = Math.max(16, Math.round(h));
    const key = `${w}x${h}@${cloudScale}`;
    if (key === this.sizeKey) return;
    this.sizeKey = key;
    const { kit } = this;
    this.canvas.width = w; this.canvas.height = h;
    const old = [this.hdr, this.low, this.lowD, ...(this.hist ?? []), ...(this.bloomD ?? []), ...(this.bloomU ?? [])].filter(Boolean);
    kit.groups.clear();
    this.out = [w, h];
    this.cloud = [Math.round((w * cloudScale) / 2) * 2, Math.round((h * cloudScale) / 2) * 2];
    this.lowSize = this.cloud.map((v) => Math.round(v / this.q.rays));
    this.hdr = kit.texture2D('hdr', this.out, 'rgba16float', true);
    this.low = kit.texture2D('low', this.lowSize); this.lowD = kit.texture2D('lowD', this.lowSize);
    this.hist = [0, 1].map((i) => kit.texture2D('hist' + i, this.cloud));
    this.bloomD = []; this.bloomU = [];
    for (let i = 0, a = w >> 1, b = h >> 1; i < 7 && a > 7 && b > 7; i++, a >>= 1, b >>= 1) {
      this.bloomD.push(kit.texture2D('bloomD' + i, [a, b])); this.bloomU.push(kit.texture2D('bloomU' + i, [a, b]));
    }
    this.valid = false;
    this.device.queue.onSubmittedWorkDone().then(() => old.forEach((t) => t.destroy()));
  }

  setAir(params) {
    const p = buildProfile({ levels: GRID.NY, cell: GRID.CELL, base: Y0, ...params });
    this.device.queue.writeBuffer(this.air, 0, new Float32Array(p.flatMap((l) => [l.theta, l.exner, l.pressure, l.qv])));
  }

  setSeed(o) { this.seed = { ...this.seed, ...o }; this.seedAll = true; }

  /** Replace natural clouds with the current pattern. rate 1 = at once, lower = morph over time. */
  morph(seconds) { this.morphLeft = seconds; this.morphTotal = Math.max(seconds, 1e-3); }

  saveUndo(note = null) {
    const set = this.spare.pop() ?? (this.undoStack.length >= this.undoMost ? this.undoStack.shift()
      : ['vel', 'scl', 'aux'].map((n) => this.kit.texture3D('undo-' + n, [GRID.NX, GRID.NY, GRID.NZ])));
    this.copySet([this.vel[this.v], this.scl[this.s], this.aux[this.s]], set);
    set.note = note;
    this.undoStack.push(set);
  }

  undo() {
    const set = this.undoStack.pop();
    if (!set) return false;
    this.copySet(set, [this.vel[this.v], this.scl[this.s], this.aux[this.s]]);
    this.spare.push(set); this.fullLight = 2; this.morphLeft = 0;
    return set;
  }

  copySet(from, to) {
    const enc = this.device.createCommandEncoder();
    from.forEach((t, i) => enc.copyTextureToTexture({ texture: t }, { texture: to[i] }, [GRID.NX, GRID.NY, GRID.NZ]));
    this.device.queue.submit([enc.finish()]);
  }

  setDay(suns) {
    this.device.queue.writeBuffer(this.dayU, 0, new Float32Array(suns.flatMap((d) => [...d, 0])));
    this.dayDirty = true;
  }

  /**
   * view: { pos, right, up, fwd, tanX, tanY }   sky: { sun, moon, key, keyPower, facing, haze, ... }
   * world: { dt, realDt, wind: [x,z], hold, turbulence, ... }   hands: list of stroke pieces
   */
  render(view, sky, world, hands, cursor) {
    const { kit, device, p, u } = this, { NX, NY, NZ, L } = GRID;
    const q = device.queue;
    const first = this.frame === 0;
    // On finer grids the air is only moved every other frame, by twice as much.
    this.owed += world.dt;
    const work = first || hands.length > 0 || this.morphLeft > 0 || this.frame % this.q.every === 0;
    const dt = work ? Math.min(this.owed, 3.2) : 0; if (work) this.owed = 0;

    // The air rides with the wind, so blowing clouds along costs nothing and blurs nothing.
    const move = [world.wind[0] * world.driftDt, world.wind[1] * world.driftDt];
    this.drift = [this.drift[0] + move[0], this.drift[1] + move[1]];
    this.simTime += world.dt;
    // Has the viewer moved far enough through the air for some of it to need replacing?
    const here = [view.pos[0] - this.drift[0], view.pos[2] - this.drift[1]], last = this.lastHere ?? here;
    const cell = (v) => Math.floor(v / GRID.CELL + 0.5), moved = cell(here[0]) !== cell(last[0]) || cell(here[1]) !== cell(last[1]);

    let settle = 0;
    if (first && !this.adopted) settle = 1;
    else if (this.morphLeft > 0) { settle = 1 - Math.exp(-world.realDt * 4.5 / this.morphTotal); this.morphLeft -= world.realDt; }

    const span = this.q.rays > 1.7 ? 16 : 8, j = this.frame % span;
    const halton = (i, b) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };
    const quad = this.q.rays > 1.7;
    const jx = quad ? (((j & 1) ^ ((j >> 1) & 1)) + halton(j + 1, 2)) / 2 : halton(j + 1, 2), jy = quad ? (((j >> 1) & 1) + halton(j + 1, 3)) / 2 : halton(j + 1, 3);
    const prev = this.prevView ?? view;
    const ph = phaseParams(world.droplet);
    const put = (i, a, w) => { u[i * 4] = a[0]; u[i * 4 + 1] = a[1]; u[i * 4 + 2] = a[2]; u[i * 4 + 3] = w; };
    put(0, view.pos, performance.now() / 1000); put(1, view.right, view.tanX); put(2, view.up, view.tanY); put(3, view.fwd, this.frame);
    put(4, prev.right, prev.tanX); put(5, prev.up, prev.tanY); put(6, prev.fwd, sky.groundLight);
    u.set([...this.out, ...this.cloud, ...this.lowSize, jx, jy], 28);
    put(9, sky.sun, sky.sunPower); put(10, sky.moon, sky.moonPower); put(11, sky.key, sky.keyPower);
    u.set([this.drift[0], this.drift[1], move[0], move[1]], 48);
    u.set([dt, world.hold, world.turbulence, this.simTime % 1e5], 52);
    u.set([world.wind[0], world.wind[1], world.convection, world.rain], 56);
    u.set([settle, world.nature, world.far, sky.haze], 60);
    u.set([ph.gHG, ph.gD, ph.alpha, ph.wD], 64);
    u.set([extinction(world.water, world.droplet / 2), sky.exposure, 0, this.q.steps], 68);
    u.set([sky.cirrus, world.ice, sky.starAngle, sky.latitude], 72);
    put(19, world.flash.pos, world.flash.power);
    u.set([sky.facing, this.valid ? 1 : 0, 0, 0], 80);
    put(21, prev.pos, 1.5 + Math.hypot(...world.wind) * 0.8);
    u.set([...here, ...last], 88);
    u.set([this.q.detail, this.q.taps, this.q.stride, world.base], 92);
    q.writeBuffer(this.U, 0, u);

    const s = this.seed;
    this.seedLife += dt / 2600;
    q.writeBuffer(this.seedU, 0, new Float32Array([s.kind, s.amount, s.base, s.top, s.size, s.height, s.seed, this.seedLife, this.seedAll ? 0 : this.seedZ, s.wisp, s.thickness, s.layer]));
    if (cursor) q.writeBuffer(this.cursorU, 0, new Float32Array([cursor[0], cursor[1], 0, 0]));

    const enc = device.createCommandEncoder();
    const stamp = this.timing && !this.qBusy && this.frame % 12 === 0;
    const marks = [];
    let pass = null;
    const begin = (name) => {
      pass?.end();
      const o = { label: name };
      if (stamp && marks.length < 16) {
        o.timestampWrites = { querySet: this.qs, beginningOfPassWriteIndex: marks.length * 2, endOfPassWriteIndex: marks.length * 2 + 1 };
        marks.push(name);
      }
      pass = enc.beginComputePass(o);
    };
    const run = (pipe, entries, x, y = 1, z = 1) => { pass.setPipeline(pipe); pass.setBindGroup(0, kit.bind(pipe, entries)); pass.dispatchWorkgroups(x, y, z); };
    const X = NX / 8, Y = NY / 8, Z = NZ / 4;

    // --- sky
    begin('sky');
    if (first || this.haze !== sky.haze) {
      run(p.trans, { 0: this.U, 1: this.transTex.view }, 32, 8);
      run(p.multi, { 0: this.U, 1: this.lin, 2: this.transTex.view, 3: this.multiTex.view }, 8, 8);
      this.haze = sky.haze; this.dayDirty = true;
    }
    const sunKey = [...sky.sun, sky.sunPower, ...sky.moon, sky.moonPower, sky.haze, Math.round(view.pos[1] / 40) / 1e3].map((x) => x.toFixed(5)).join();
    const sunMoved = sunKey !== this.sunKey;
    if (sunMoved) {
      const b = { 0: this.U, 1: this.lin, 2: this.transTex.view, 3: this.multiTex.view };
      run(p.sky, { ...b, 4: this.skyTex.view }, 32, 18);
      run(p.ambient, { ...b, 5: this.amb }, 1);
      this.sunKey = sunKey;
    }

    // --- weather pattern, a few slices at a time
    begin('pattern');
    const seedB = { 0: this.U, 1: this.sRep, 2: this.noiseView, 3: this.seedTex.view, 4: this.seedU };
    if (this.seedAll) { run(p.seed, seedB, X, Y, Z); this.seedAll = false; this.farDirty = true; this.seedZ = 0; }
    else if (world.dt > 0) { run(p.seed, seedB, X, Y, SEED_SLICES / 4); this.seedZ = (this.seedZ + SEED_SLICES) % NZ; if (this.seedZ === 0) this.farDirty = true; }

    // --- hands
    begin('hands');
    hands.slice(0, MAX_HAND).forEach((h, i) => {
      q.writeBuffer(this.handU[i], 0, new Float32Array([...h.a, h.radius, ...h.b, h.tool, ...h.axis, h.stretch, h.strength, h.wisp, h.water, h.seed, h.hole ?? 0, h.realDt, h.lumps, h.warmth, ...(h.origin ?? h.a), h.comb ?? 0]));
      const a = this.v, b = this.s;
      run(p.hand, { 0: this.U, 1: this.sGrid, 2: this.vel[a].view, 3: this.scl[b].view, 4: this.aux[b].view, 5: this.vel[1 - a].view, 6: this.scl[1 - b].view, 7: this.aux[1 - b].view, 8: this.air, 9: this.handU[i], 10: this.noiseView, 17: this.sRep }, X, Y, Z);
      this.v = 1 - a; this.s = 1 - b;
    });

    // --- air
    begin('air');
    if (dt > 0 || first || settle > 0 || moved) {
      const a = this.v, b = this.s, U = this.U, w = this.vel[1 - a].view;
      run(p.advect, { 0: U, 1: this.sGrid, 2: this.vel[a].view, 3: this.scl[b].view, 4: this.aux[b].view, 5: this.moved.view, 6: this.tmp.view, 7: this.aux[1 - b].view, 10: this.noiseView, 11: this.seedTex.view, 17: this.sRep }, X, Y, Z);
      run(p.vorticity, { 2: this.moved.view, 5: this.rot.view }, X, Y, Z);
      run(p.weather, { 0: U, 1: this.sGrid, 2: this.vel[a].view, 3: this.scl[b].view, 5: w, 6: this.scl[1 - b].view, 8: this.air, 10: this.noiseView, 11: this.seedTex.view, 12: this.moved.view, 13: this.tmp.view, 14: this.rot.view, 17: this.sRep }, X, Y, Z);
      begin('pressure');
      run(p.divergence, { 2: w, 16: this.divg }, X, Y, Z);
      const P = { 15: this.pres, 16: this.divg };
      for (let i = 0; i < this.q.pressure; i++) { run(p.red, P, NX / 8, Y, Z); run(p.black, P, NX / 8, Y, Z); }
      run(p.project, { 0: U, 2: w, 5: this.vel[a].view, 15: this.pres }, X, Y, Z);
      this.s = 1 - b; this.lastHere = here;
    }

    // --- light
    begin('light');
    const outline = (field, aux, shape, pu) => {
      run(p.depthX, { 2: field, 3: this.depth[0].view, 4: pu, 10: shape.view }, X, Y, Z);
      run(p.depthY, { 3: this.depth[1].view, 10: this.depth[0].view }, X, Y, Z);
      run(p.shape, { 2: field, 3: shape.view, 4: pu, 9: aux, 10: this.depth[1].view }, X, Y, Z);
    };
    const clearings = (shape, pair) => {
      const g = [Math.ceil(NX / 32), Math.ceil(NY / 32), Math.ceil(NZ / 32)];
      run(p.blocks, { 2: shape.view, 5: pair[0].view }, ...g);
      for (let i = 0; i < 6; i++) run(p.spread, { 5: pair[1 - (i & 1)].view, 6: pair[i & 1].view }, ...g);
    };
    const lit = (pu, f, o) => ({ 0: this.U, 1: this.sGrid, 2: f, 3: o, 4: pu });
    const full = first || this.fullLight > 0 || sky.jump;
    if (this.fullLight > 0) this.fullLight--;
    // The far pattern changes slowly, so it only gets a turn now and then, on a frame when the air rests.
    const farTurn = first || (this.farDirty && (!work || this.q.every === 1));
    if (farTurn) { for (let i = 0; i < (first ? 2 : 1); i++) outline(this.seedTex.view, this.aux[this.s].view, this.farShape, this.lightU[1]); clearings(this.farShape, this.farSkip); this.farDirty = false; this.farLit = false; }
    if (first || work || moved) { outline(this.scl[this.s].view, this.aux[this.s].view, this.shape, this.lightU[0]); clearings(this.shape, this.skipT); }
    if (full) run(p.light, lit(this.lightU[0], this.shape.view, this.lightTex.view), X, Y, Z);
    else { const k = this.frame % this.q.parts; run(p.light, lit(this.lightU[2 + k], this.shape.view, this.lightTex.view), X, Y, Z / this.q.parts); }
    if (first || full || (!farTurn && !this.farLit) || (sunMoved && this.frame % 6 === 0)) { run(p.light, lit(this.lightU[0], this.farShape.view, this.farLight.view), X, Y, Z); this.farLit = true; }
    if (first || full || this.frame % 2 === 1) run(p.shadow, { 0: this.U, 1: this.sGrid, 2: this.shape.view, 7: this.shadowTex.view, 8: this.farShape.view, 11: this.noiseView, 12: this.sRep }, 64, 64);

    // --- picture
    begin('clouds');
    const cb = {
      0: this.U, 1: this.sGrid, 2: this.sRep, 3: this.lin, 4: this.shape.view, 5: this.aux[this.s].view, 6: this.lightTex.view, 7: this.noiseView, 8: this.skipT[0].view,
      9: this.farShape.view, 10: this.farLight.view, 11: this.transTex.view, 12: this.multiTex.view, 13: this.shadowTex.view, 14: this.amb, 15: this.low.view, 16: this.lowD.view, 19: this.farSkip[0].view,
    };
    run(p.clouds, cb, Math.ceil(this.lowSize[0] / 8), Math.ceil(this.lowSize[1] / 8));
    if (cursor) run(p.probe, { 0: this.U, 1: this.sGrid, 2: this.sRep, 4: this.shape.view, 5: this.aux[this.s].view, 7: this.noiseView, 8: this.skipT[0].view, 9: this.farShape.view, 14: this.amb, 17: this.cursorU, 18: this.pick, 19: this.farSkip[0].view }, 1);
    begin('resolve');
    const hi = this.frame & 1;
    run(p.resolve, { 0: this.U, 1: this.lin, 2: this.low.view, 3: this.lowD.view, 4: this.hist[1 - hi].view, 5: this.hist[hi].view }, Math.ceil(this.cloud[0] / 8), Math.ceil(this.cloud[1] / 8));
    pass.end(); pass = null;

    const draw = (pipe, target, entries, label) => {
      const o = { label, colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] };
      if (stamp && marks.length < 16) {
        o.timestampWrites = { querySet: this.qs, beginningOfPassWriteIndex: marks.length * 2, endOfPassWriteIndex: marks.length * 2 + 1 };
        marks.push(label);
      }
      const r = enc.beginRenderPass(o);
      r.setPipeline(pipe); r.setBindGroup(0, kit.bind(pipe, entries)); r.draw(3); r.end();
    };
    draw(p.composite, this.hdr.view, { 0: this.U, 1: this.lin, 2: this.sRep, 3: this.skyTex.view, 4: this.transTex.view, 5: this.multiTex.view, 6: this.hist[hi].view, 7: this.noiseView, 8: this.amb, 9: this.shadowTex.view }, 'composite');
    begin('glare');
    const D = this.bloomD, W = this.bloomU, n = D.length;
    const size = (t) => [Math.ceil(t.width / 8), Math.ceil(t.height / 8)];
    for (let i = 0; i < n; i++) run(p.down, { 1: this.lin, 2: (i ? D[i - 1] : this.hdr).view, 3: D[i].view }, ...size(D[i]));
    for (let i = n - 2; i >= 0; i--) run(p.up, { 1: this.lin, 2: (i === n - 2 ? D[i + 1] : W[i + 1]).view, 3: W[i].view, 4: D[i].view }, ...size(W[i]));
    run(p.meter, { 0: this.U, 2: D[Math.min(n - 1, 5)].view, 5: this.expo, 8: this.amb }, 1);
    pass.end(); pass = null;
    draw(p.post, this.ctx.getCurrentTexture().createView(), { 0: this.U, 1: this.lin, 2: this.hdr.view, 6: this.expo, 7: W[0].view, 8: this.amb }, 'film');
    if (this.dayDirty && this.stripCtx && this.strip.width > 1) {
      draw(p.dayline, this.stripCtx.getCurrentTexture().createView(), { 0: this.U, 1: this.lin, 2: this.transTex.view, 3: this.multiTex.view, 4: this.dayU }, 'dayline');
      this.dayDirty = false;
    }

    const reader = cursor && this.readers.find((r) => !r.busy);
    if (reader) { enc.copyBufferToBuffer(this.pick, 0, reader.buf, 0, 64); reader.busy = true; }
    if (stamp) { enc.resolveQuerySet(this.qs, 0, marks.length * 2, this.qBuf, 0); enc.copyBufferToBuffer(this.qBuf, 0, this.qRead, 0, 256); this.qBusy = true; }
    q.submit([enc.finish()]);

    reader?.buf.mapAsync(GPUMapMode.READ).then(() => {
      const f = new Float32Array(reader.buf.getMappedRange().slice(0)); reader.buf.unmap(); reader.busy = false;
      this.pickResult = { distance: f[0], ambient: [...f.slice(4, 7)], horizon: [...f.slice(8, 11)], sun: [...f.slice(12, 15)] };
    }).catch(() => {});
    if (stamp) {
      this.qRead.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigInt64Array(this.qRead.getMappedRange().slice(0)); this.qRead.unmap(); this.qBusy = false;
        const ms = {}; marks.forEach((m, i) => { ms[m] = Number(t[i * 2 + 1] - t[i * 2]) / 1e6; });
        this.passMs = ms;
        const total = Number(t[marks.length * 2 - 1] - t[0]) / 1e6;
        if (total > 0 && total < 1000) this.gpuMs = this.gpuMs ? this.gpuMs * 0.8 + total * 0.2 : total;
      }).catch(() => {});
    }
    this.prevView = view; this.valid = true; this.frame++;
  }

  /** Read a whole simulation field back, for tests and debugging. */
  async readField(name) {
    const { NX, NY, NZ } = GRID;
    const tex = { vel: this.vel[this.v], scl: this.scl[this.s], aux: this.aux[this.s], seed: this.seedTex, light: this.lightTex, shape: this.shape }[name];
    const row = Math.ceil((NX * 8) / 256) * 256;
    const buf = this.device.createBuffer({ size: row * NY * NZ, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = this.device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: row, rowsPerImage: NY }, [NX, NY, NZ]);
    this.device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const raw = new Uint16Array(buf.getMappedRange()); const out = new Float32Array(NX * NY * NZ * 4);
    const h2f = (h) => { const s = h >> 15 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; return e === 0 ? s * m * 2 ** -24 : e === 31 ? NaN : s * (1 + m / 1024) * 2 ** (e - 15); };
    for (let z = 0, o = 0; z < NZ; z++) for (let y = 0; y < NY; y++) { let i = (z * NY + y) * (row / 2); for (let x = 0; x < NX * 4; x++) out[o++] = h2f(raw[i++]); }
    buf.unmap(); buf.destroy();
    return out;
  }
}

async function bakeNoise(device) {
  const kit = new Kit(device);
  setGrid(QUALITY.low.grid);                       // the noise itself does not depend on the grid
  const [m, mm] = await Promise.all([kit.module('noise'), kit.module('mip')]);
  const [p, pm] = await Promise.all([kit.compute(m), kit.compute(mm)]);
  const noise = device.createTexture({
    label: 'noise', dimension: '3d', size: [128, 128, 128], format: 'rgba8unorm', mipLevelCount: 6,
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING,
  });
  const level = (i) => noise.createView({ baseMipLevel: i, mipLevelCount: 1 });
  // Eight slabs, so no single job holds up the graphics card for long.
  const slab = kit.uniform('slab', 16), whole = level(0), t0 = performance.now();
  for (let z = 0; z < 128; z += 16) {
    device.queue.writeBuffer(slab, 0, new Uint32Array([z, 0, 0, 0]));
    const enc = device.createCommandEncoder(), c = enc.beginComputePass();
    c.setPipeline(p); c.setBindGroup(0, kit.bind(p, { 1: whole, 2: slab })); c.dispatchWorkgroups(16, 16, 4); c.end();
    device.queue.submit([enc.finish()]);
  }
  await device.queue.onSubmittedWorkDone();
  const ms = performance.now() - t0, enc = device.createCommandEncoder();
  for (let i = 1; i < 6; i++) {
    const c = enc.beginComputePass(), n = Math.ceil((128 >> i) / 4); c.setPipeline(pm);
    c.setBindGroup(0, kit.bind(pm, { 1: level(i - 1), 2: level(i) })); c.dispatchWorkgroups(n, n, n); c.end();
  }
  device.queue.submit([enc.finish()]);
  return { noise: noise.createView(), ms };
}
