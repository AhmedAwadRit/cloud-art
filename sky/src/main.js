import { Engine } from './engine.js';
import { Hands } from './hands.js';
import { UI } from './ui.js';
import { WEATHER } from './presets.js';
import { sunPosition } from './physics.js';

const RAD = Math.PI / 180;
const params = new URLSearchParams(location.search);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const DEFAULTS = {
  weather: 'fair', tool: 'draw', brush: 'puffy', size: 46, strength: 1,
  hour: 16.2, day: 110, latitude: 36, facing: 335,
  windX: 3, windZ: 0.7, flow: 10, hold: 0.85, turbulence: 0.35,
  cover: 0.5, haze: 0.9, cirrus: 0.22, rain: 0, convection: 0.5, droplet: 14, water: 0.45, far: 0.62,
  exposure: 0, paused: false, quality: 'auto',
};

class App {
  constructor() {
    this.state = { ...DEFAULTS };
    for (const [k, v] of params) if (k in DEFAULTS) this.state[k] = typeof DEFAULTS[k] === 'number' ? Number(v) : typeof DEFAULTS[k] === 'boolean' ? v !== 'false' : v;
    this.look = { yaw: 0, pitch: 0, zoom: 1 };
    this.eased = {}; this.pointer = null; this.flash = { pos: [0, 2500, 8500], power: 0, queue: [] };
    this.scale = Number(params.get('scale')) || 0.75; this.fixedScale = params.has('scale');
    this.slow = 0; this.fast = 0;
  }

  async start() {
    this.canvas = document.getElementById('sky');
    try {
      this.engine = await Engine.create(this.canvas, document.getElementById('dayline'));
    } catch (err) {
      console.error(err);
      document.documentElement.dataset.state = err.code === 'no-webgpu' ? 'unsupported' : 'failed';
      return;
    }
    this.engine.lost.then((i) => { if (i.reason !== 'destroyed') document.documentElement.dataset.state = 'lost'; });
    this.hands = new Hands(this);
    this.applyWeather(this.state.weather, { keep: params.has('cover'), instant: true });
    this.ui = new UI(this);
    this.layout(); this.updateDay();
    addEventListener('resize', () => this.layout());
    this.last = performance.now();
    if (!params.has('manual')) requestAnimationFrame((t) => this.tick(t));
    document.documentElement.dataset.state = 'ready';
  }

  applyWeather(name, { instant = false } = {}) {
    const w = WEATHER[name]; if (!w) return;
    Object.assign(this.state, w.set, { weather: name });
    this.state.cover = w.seed.amount || 0.5;
    for (const k of ['haze', 'cirrus', 'rain', 'cover']) if (instant && params.has(k)) this.state[k] = Number(params.get(k));
    this.engine.setAir(w.air);
    this.patternSeed = instant ? Number(params.get('seed') ?? 3) : Math.random() * 50;
    this.applyPattern();
    if (!instant) this.engine.morph(2.6);
    this.ui?.sync();
  }

  /** Remember the whole sky, weather included, so that Undo can bring it back. */
  saveSky() {
    const keys = ['weather', 'cover', ...Object.keys(WEATHER[this.state.weather].set)];
    this.engine.saveUndo({ state: Object.fromEntries(keys.map((k) => [k, this.state[k]])), patternSeed: this.patternSeed, coverTouched: this.coverTouched });
    this.ui?.syncUndo();
  }

  chooseWeather(name) { if (!WEATHER[name]) return; this.saveSky(); this.applyWeather(name); }

  undo() {
    const back = this.engine.undo();
    if (!back) return false;
    this.hands.cancel(); this.sweep = 0;
    if (back.note) {
      Object.assign(this.state, back.note.state);
      this.patternSeed = back.note.patternSeed; this.coverTouched = back.note.coverTouched;
      this.engine.setAir(WEATHER[this.state.weather].air);
      this.applyPattern();
    }
    this.ui?.sync(); this.ui?.syncUndo();
    return true;
  }

  applyPattern() {
    const w = WEATHER[this.state.weather], s = { ...w.seed, seed: this.patternSeed };
    // Turning the cover up on a clear sky brings in fair-weather clouds.
    if (s.kind === 0 && this.coverTouched) Object.assign(s, WEATHER.fair.seed, { seed: this.patternSeed });
    if (s.kind !== 0) s.amount = this.state.cover;
    this.engine.setSeed(s);
  }

  set(key, value) {
    this.state[key] = value;
    if (key === 'cover') { this.coverTouched = true; this.applyPattern(); this.engine.morph(1.6); if (this.state.far < 0.2 && value > 0.05) this.state.far = 0.5; }
    if (['facing', 'latitude', 'day', 'haze'].includes(key)) this.updateDay();
    this.ui?.sync(key);
  }

  newSky() { this.saveSky(); this.patternSeed = Math.random() * 50; this.applyPattern(); this.engine.morph(2.6); }

  blankSky() {
    this.saveSky(); this.applyWeather('clear');
    this.sweep = 1.2;
  }

  layout() {
    this.width = innerWidth; this.height = innerHeight;
    // Enough pixels to look sharp, but never so many that the sky stutters.
    const dpr = Math.min(devicePixelRatio || 1, Number(params.get('dpr')) || Math.max(1, Math.min(1.5, Math.sqrt(2.3e6 / (this.width * this.height)))));
    this.engine.resize(this.width * dpr, this.height * dpr, this.scale / dpr);
    const strip = document.getElementById('dayline');
    if (strip.clientWidth) {
      strip.width = Math.min(1600, Math.round(strip.clientWidth * dpr)); strip.height = Math.round(strip.clientHeight * dpr);
      this.engine.dayDirty = true;
    }
    this.groundHeight = document.getElementById('ground').hidden ? 0 : document.getElementById('bar').offsetHeight;
  }

  direction(elevation, azimuth) {
    const a = (azimuth - this.state.facing) * RAD, e = elevation * RAD;
    return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
  }
  sunAt(hour) { return sunPosition({ hour, day: this.state.day, latitude: this.state.latitude }); }
  updateDay() {
    this.engine.setDay(Array.from({ length: 97 }, (_, i) => { const s = this.sunAt(i / 4); return this.direction(s.elevation, s.azimuth); }));
  }

  buildView() {
    const aspect = this.width / this.height, { yaw, pitch, zoom } = this.look;
    const tanY = Math.max(Math.tan(22.5 * RAD), 0.30 / aspect) / zoom, tanX = tanY * aspect;
    // Keep the true horizon just above the controls.
    const f = ((this.ground ?? this.groundHeight) + this.height * 0.045) / this.height;
    const p = Math.atan(Math.max(Math.tan(22.5 * RAD), 0.30 / aspect) * (1 - 2 * f)) + pitch;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(p), sp = Math.sin(p);
    return { pos: [0, 150, 0], fwd: [sy * cp, sp, cy * cp], right: [cy, 0, -sy], up: [-sy * sp, cp, -cy * sp], tanX, tanY };
  }

  ease(key, goal, dt, rate = 3) {
    const v = this.eased[key]; const n = v === undefined ? goal : v + (goal - v) * (1 - Math.exp(-dt * rate));
    this.eased[key] = Math.abs(n - goal) < 1e-4 ? goal : n; return this.eased[key];
  }

  lightning(dt) {
    const f = this.flash;
    if (this.state.weather === 'storm' && !this.state.paused && Math.random() < dt * 0.16) {
      const n = 2 + Math.floor(Math.random() * 3); let t = 0;
      f.pos = [-2500 + Math.random() * 3600, 1500 + Math.random() * 2200, 7600 + Math.random() * 1400];
      f.queue = Array.from({ length: n }, () => ({ t: (t += 0.03 + Math.random() * 0.12), p: 0.4 + Math.random() }));
      f.clock = 0;
    }
    f.clock = (f.clock ?? 0) + dt; f.power *= Math.exp(-dt * 13);
    while (f.queue.length && f.queue[0].t < f.clock) f.power = Math.max(f.power, f.queue.shift().p);
    return { pos: f.pos, power: f.power < 0.01 ? 0 : f.power * 2.2 };
  }

  tick(now) {
    const real = clamp((now - this.last) / 1000, 0.001, 0.05); this.last = now;
    this.step(real);
    this.adapt();
    requestAnimationFrame((t) => this.tick(t));
  }

  step(real) {
    const s = this.state;
    // With the controls hidden, the horizon settles near the bottom edge.
    this.ground = this.ease('ground', document.documentElement.classList.contains('bare') ? 0 : this.groundHeight, real, 5);
    this.view = this.buildView();
    const hour = this.ease('hour', s.hour, real, 5), jump = hour !== s.hour;
    const sunP = this.sunAt(hour), moonP = sunPosition({ hour: (hour + 11.1) % 24, day: (s.day + 182) % 365, latitude: s.latitude });
    const sun = this.direction(sunP.elevation, sunP.azimuth), moon = this.direction(moonP.elevation, moonP.azimuth);
    const SUN = 4, MOON = 0.0045;
    const byMoon = sunP.elevation < -3.2;
    const moonPower = MOON * smooth(-4, 6, moonP.elevation);
    const keyPower = byMoon ? moonPower * smooth(-3.2, -8, sunP.elevation) : SUN * smooth(-3.2, -1.2, sunP.elevation);
    const sky = {
      sun, moon, sunPower: SUN, moonPower, key: byMoon ? moon : sun, keyPower, jump: jump || byMoon !== this.wasMoon,
      facing: s.facing * RAD, latitude: s.latitude * RAD, starAngle: -hour * 15 * RAD, haze: this.ease('haze', s.haze, real),
      cirrus: this.ease('cirrus', s.cirrus, real), exposure: s.exposure,
      groundLight: this.ease('gloom', { storm: 0.32, overcast: 0.5, towering: 0.85 }[s.weather] ?? 1, real, 1.5),
    };
    this.wasMoon = byMoon;
    const pieces = this.hands.collect(real);
    if (this.sweep > 0) { this.sweep -= real; this.engine.morph(0.6); pieces.push(...this.sweepPieces(real)); }
    let flow = s.paused ? 0 : s.flow;
    // Clouds take minutes to grow. Time runs faster while warm air is rising, but the wind
    // does not, or everything else would race across the sky.
    const drift = flow;
    if (this.hands.lifting && !(s.paused && !this.hands.stroke)) flow = Math.max(flow, 48);
    const world = {
      realDt: real, dt: Math.min(real * flow, 3.2), driftDt: Math.min(real * drift, 3.2), wind: [this.ease('wx', s.windX, real, 2), this.ease('wz', s.windZ, real, 2)],
      hold: s.hold, turbulence: s.turbulence, convection: s.convection, rain: s.rain, nature: 1 / 520,
      far: this.ease('far', s.far, real, 1.2), droplet: this.ease('droplet', s.droplet, real), water: this.ease('water', s.water, real),
      lightSteps: 1, maxSteps: 130, pressureSteps: 9, flash: this.lightning(real),
    };
    const cursor = this.pointer ? [this.pointer.x / this.width, this.pointer.y / this.height] : [0.5, 0.4];
    this.engine.render(this.view, sky, world, pieces, cursor);
    this.sunNow = sunP;
    this.ui.frame(real);
  }

  // Wiping the sky clean: a wide sweep of dry air across the whole block.
  sweepPieces(real) {
    const x = -9000 + (1.2 - this.sweep) / 1.2 * 18000;
    return [0, 1].map((k) => ({ tool: 6, a: [x, 2800, 7000 + k * 3000], b: [x + 1400, 2800, 7000 + k * 3000], axis: [0, 1, 0], stretch: 1.6, radius: 4200, strength: 3, wisp: 0, water: 0, lumps: 0, warmth: 0, seed: 0, realDt: real }));
  }

  // Trade sharpness for smoothness, using measured graphics time.
  adapt() {
    if (this.fixedScale || this.state.quality !== 'auto' || !this.engine.gpuMs) return;
    const ms = this.engine.gpuMs;
    this.slow = ms > 15.5 ? this.slow + 1 : 0; this.fast = ms < 10 ? this.fast + 1 : 0;
    const steps = [0.4, 0.5, 0.62, 0.75, 0.9, 1.0]; const i = steps.indexOf(this.scale);
    if (this.slow > 90 && i > 0) { this.scale = steps[i - 1]; this.slow = 0; this.engine.gpuMs = 0; this.layout(); }
    if (this.fast > 420 && i < steps.length - 1) { this.scale = steps[i + 1]; this.fast = 0; this.engine.gpuMs = 0; this.layout(); }
  }

  async savePicture() {
    this.step(0.001);
    const blob = await new Promise((r) => this.canvas.toBlob(r, 'image/png'));
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `cloud-art-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
}

const app = new App();
window.cloudArt = app;
app.start();
