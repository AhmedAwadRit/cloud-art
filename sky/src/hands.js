// Turns pointer movement into pushes, puffs and holes in the simulated air.
import { GRID } from './gpu.js';
import { TOOLS } from './engine.js';
import { BRUSHES, WEATHER } from './presets.js';

const CANVAS_DISTANCE = 8600;   // where drawing happens when there is no cloud under the pointer (m)
const STRETCH = { draw: 1.0, pull: 1.9, punch: 1, comb: 1.9, lift: 1.1, clear: 3.2 };
const { NY, CELL, BOX0 } = GRID;

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

export class Hands {
  constructor(app) {
    this.app = app; this.stroke = null; this.holes = []; this.liftUntil = 0;
  }

  ray(x, y) {
    const v = this.app.view, W = this.app.width, H = this.app.height;
    const nx = ((x / W) * 2 - 1) * v.tanX, ny = (1 - (y / H) * 2) * v.tanY;
    const d = [0, 1, 2].map((i) => v.fwd[i] + v.right[i] * nx + v.up[i] * ny), l = len(d);
    return d.map((c) => c / l);
  }

  radiusAt(distance) {
    return Math.max(CELL * 1.6, this.app.state.size * distance * 2 * this.app.view.tanY / this.app.height);
  }

  point(x, y, distance) {
    const d = this.ray(x, y);
    const p = add(this.app.view.pos, d, distance);
    const top = BOX0[1] + NY * CELL - 500;
    p[1] = Math.min(Math.max(p[1], BOX0[1] + 120), top);
    return { p, d };
  }

  begin(x, y) {
    const { app } = this, tool = app.state.tool;
    const found = app.engine.pickResult.distance;
    let distance = CANVAS_DISTANCE;
    if (found > 0) distance = found + this.radiusAt(found) * (tool === 'draw' ? 0.35 : 0.55);
    app.engine.saveUndo();
    this.stroke = { tool, distance, x, y, lastX: x, lastY: y, seed: Math.random() * 40, born: performance.now() };
    if (tool === 'punch') this.punch(x, y);
    app.ui?.strokeStarted();
  }

  punch(x, y) {
    const { p, d } = this.point(x, y, this.stroke.distance);
    this.stroke.punchX = x; this.stroke.punchY = y;
    this.holes.push({ p, d, radius: this.radiusAt(this.stroke.distance), age: 0, seed: Math.random() * 9, held: true });
  }

  move(x, y) { if (this.stroke) { this.stroke.x = x; this.stroke.y = y; } }

  end() {
    this.holes.forEach((h) => { h.held = false; });
    if (this.stroke?.tool === 'lift') this.liftUntil = performance.now() + 9000;
    this.stroke = null;
  }

  /** Let go of everything at once, including holes still opening and air still rising. */
  cancel() { this.stroke = null; this.holes = []; this.liftUntil = 0; }

  /** Everything the hands do this frame, as a list of small steps for the simulation. */
  collect(realDt) {
    const out = [], s = this.stroke, st = this.app.state;
    if (s) {
      const a = this.point(s.lastX, s.lastY, s.distance), b = this.point(s.x, s.y, s.distance);
      const radius = this.radiusAt(s.distance), brush = BRUSHES[st.brush];
      const base = {
        tool: TOOLS[s.tool], radius, axis: b.d, stretch: STRETCH[s.tool], strength: st.strength,
        wisp: brush.wisp, water: brush.water, lumps: brush.lumps, warmth: brush.warmth, seed: s.seed, realDt,
      };
      if (s.tool === 'pull' || s.tool === 'comb') {
        const d = add(b.p, a.p, -1), l = len(d);
        const n = Math.min(8, Math.ceil(l / (radius * 0.3)));
        for (let i = 0; i < n; i++) out.push({ ...base, strength: 1, a: add(a.p, d, i / n), b: add(a.p, d, (i + 1) / n), realDt: realDt / n });
      } else if (s.tool === 'punch') {
        if (Math.hypot(s.x - s.punchX, s.y - s.punchY) > st.size * 0.8) this.punch(s.x, s.y);
      } else {
        s.origin ??= a.p;
        if (s.tool === 'lift') {                         // warm the air under the pointer, below cloud base
          base.warmth = WEATHER[st.weather].seed.base; base.stretch = 1;
          a.p[1] = b.p[1] = Math.min(b.p[1], base.warmth - 250);
        }
        out.push({ ...base, a: a.p, b: b.p, origin: s.origin, comb: s.tool === 'draw' ? brush.wisp * 0.8 : 0 });
      }
      s.lastX = s.x; s.lastY = s.y;
    }
    // A punch opens fast, then the rim keeps easing outwards for as long as it is held.
    this.holes = this.holes.filter((h) => h.age < 0.45 || h.held);
    for (const h of this.holes.slice(-4)) {
      h.age += realDt;
      const rate = h.age < 0.45 ? 3.4 * (1 - h.age / 0.6) : 0.25;
      out.push({
        tool: TOOLS.punch, a: h.p, b: h.p, axis: h.d, radius: h.radius, stretch: 1, seed: h.seed, realDt,
        strength: Math.min(1, 14 * realDt), hole: h.radius * h.radius * rate * realDt, wisp: 0, water: 0, lumps: 0, warmth: 0,
      });
    }
    return out;
  }

  get lifting() { return this.stroke?.tool === 'lift' || performance.now() < this.liftUntil; }
}
