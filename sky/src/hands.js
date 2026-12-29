// Turns pointer movement into pushes, puffs and holes in the simulated air.
import { GRID, Y0 } from './gpu.js';
import { TOOLS } from './engine.js';
import { BRUSHES, WEATHER } from './presets.js';

const STRETCH = { draw: 1.0, pull: 1.9, punch: 1, comb: 1.9, lift: 1.1, clear: 3.2 };

const WARM = 11;                        // seconds that warmed air goes on rising after you let go
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

export class Hands {
  constructor(app) {
    this.app = app; this.stroke = null; this.holes = []; this.warm = null;
  }

  ray(x, y) {
    const v = this.app.view, W = this.app.width, H = this.app.height;
    const nx = ((x / W) * 2 - 1) * v.tanX, ny = (1 - (y / H) * 2) * v.tanY;
    const d = [0, 1, 2].map((i) => v.fwd[i] + v.right[i] * nx + v.up[i] * ny), l = len(d);
    return d.map((c) => c / l);
  }

  radiusAt(distance) {
    return Math.max(GRID.CELL * 1.5, this.app.state.size * distance * 2 * this.app.view.tanY / this.app.height);
  }

  point(x, y, distance) {
    const d = this.ray(x, y);
    // Overhead, the air simulated here runs out about 7.5 km up. Rather than flatten the drawing
    // against that ceiling, bring it closer. The same goes for the sea when you look down.
    const pos = this.app.view.pos, top = Y0 + GRID.H - 450, low = Y0 + 80;
    if (d[1] > 0.01) distance = Math.min(distance, Math.max(400, (top - pos[1]) / d[1]));
    if (d[1] < -0.01) distance = Math.min(distance, Math.max(400, (pos[1] - low) / -d[1]));
    const p = add(pos, d, distance); p[1] = Math.min(Math.max(p[1], low), top);
    return { p, d };
  }

  begin(x, y) {
    const { app } = this, tool = app.state.tool;
    const found = app.engine.pickResult.distance;
    let distance = app.state.reach;
    if (found > 0) distance = found + this.radiusAt(found) * (tool === 'draw' ? 0.35 : 0.55);
    app.engine.saveUndo();
    this.stroke = { tool, distance, x, y, lastX: x, lastY: y, seed: Math.random() * 40, born: performance.now() };
    if (tool === 'punch') this.punch(x, y);
    app.ui?.strokeStarted();
  }

  punch(x, y) {
    const { p, d } = this.point(x, y, this.stroke.distance);
    this.stroke.punchX = x; this.stroke.punchY = y;
    this.holes.push({ p, d, radius: this.radiusAt(this.stroke.distance), deep: 3200, age: 0, seed: Math.random() * 9, held: true });
  }

  move(x, y) { if (this.stroke) { this.stroke.x = x; this.stroke.y = y; } }

  end() {
    this.holes.forEach((h) => { h.held = false; });
    // Warm ground keeps feeding a cloud long after it first starts to rise.
    if (this.warm) this.warm.left = WARM;
    this.stroke = null;
  }

  /** Let go of everything at once, including holes still opening and air still rising. */
  cancel() { this.stroke = null; this.holes = []; this.warm = null; }

  /** Everything the hands do this frame, as a list of small steps for the simulation. */
  collect(realDt) {
    const out = [], s = this.stroke, st = this.app.state;
    if (s) {
      // The last point is kept in the sky, not on the screen, so you can fly and draw at once.
      const b = this.point(s.x, s.y, s.distance), a = { p: s.lastP ?? this.point(s.lastX, s.lastY, s.distance).p };
      s.lastP = [...b.p];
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
          base.warmth = WEATHER[st.weather].seed.base; base.stretch = 1; base.radius *= 2.2;
          a.p[1] = b.p[1] = Math.min(b.p[1], base.warmth - 250);
          s.heat = (s.heat ?? 0) + realDt; base.wisp = 1 - Math.exp(-s.heat / 3);
          this.warm = { piece: { ...base, a: b.p, b: b.p }, heat: s.heat, left: WARM };
        }
        // A quick stroke passes each spot for only one frame, so it lays down more at once. Without
        // this, fast drawing breaks up into separate blobs.
        else base.realDt += 0.10 * Math.min(1, len(add(b.p, a.p, -1)) / radius);
        out.push({ ...base, a: a.p, b: b.p, origin: s.origin, comb: s.tool === 'draw' ? brush.wisp * 0.8 : 0 });
      }
      s.lastX = s.x; s.lastY = s.y;
    }
    if (!s && this.warm) {
      const w = this.warm; w.left -= realDt; w.heat += realDt * 0.5; w.piece.wisp = 1 - Math.exp(-w.heat / 3); if (w.left <= 0) this.warm = null;
      else out.push({ ...w.piece, strength: w.piece.strength * Math.min(1, w.left / WARM * 1.4), realDt });
    }
    // A punch opens fast, then the rim keeps easing outwards for as long as it is held.
    this.holes = this.holes.filter((h) => h.age < 0.45 || h.held);
    for (const h of this.holes.slice(-4)) {
      h.age += realDt;
      const rate = h.age < 0.45 ? 3.4 * (1 - h.age / 0.6) : 0.25;
      out.push({
        tool: TOOLS.punch, a: h.p, b: h.p, axis: h.d, radius: h.radius, stretch: 1, seed: h.seed, realDt,
        strength: Math.min(1, 14 * realDt), hole: h.radius * h.radius * rate * realDt, wisp: 0, water: 0, lumps: 0, warmth: h.deep,
      });
    }
    return out;
  }

  get lifting() { return this.stroke?.tool === 'lift' || !!this.warm; }
}
