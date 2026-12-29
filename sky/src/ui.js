import { WEATHER, BRUSHES } from './presets.js';
import { QUALITY } from './gpu.js';

const $ = (id) => document.getElementById(id);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

const TOOL_LIST = [
  ['draw', 'Draw', 'Drag to paint a cloud onto the sky.', '<path d="M4 21c0-4 3-6 5-6 1-5 5-7 8-7 5 0 8 4 8 8 2 0 3 2 3 5z"/><path d="M22 4v5M19.500 6.500h5"/>'],
  ['pull', 'Pull', 'Grab a cloud and drag it out of shape.', '<path d="M3 20c0-4 2-6 5-6 1-3 3-5 6-5 5 0 5 5 14 5M3 20h13c5 0 7-3 12-3"/><path d="M25 10l4 4-4 5"/>'],
  ['punch', 'Punch', 'Click to blow a hole clean through.', '<path d="M4 23c-2-7 2-9 5-9 1-5 5-8 9-8 6 0 9 5 9 9 3 2 2 8-1 8z"/><ellipse cx="16" cy="16.500" rx="4.500" ry="4"/>'],
  ['comb', 'Comb', 'Drag to tease a cloud into thin strands.', '<path d="M3 10c7-4 12 3 26-3M3 16c8-3 14 3 26-2M3 22c6-3 10 2 20-1"/>'],
  ['lift', 'Lift', 'Hold to warm the air. A new cloud boils upwards.', '<path d="M5 25h22M10 21c-3-4 3-5 1-9M16 21c-4-6 4-8 0-15M22 21c-3-4 3-5 1-9"/>'],
  ['clear', 'Clear', 'Drag dry air through to evaporate cloud.', '<path d="M4 21c0-4 3-6 5-6 1-5 5-7 8-7 5 0 8 4 8 8 2 0 3 2 3 5z" stroke-dasharray="2.500 4"/>'],
];

const pct = (v) => `${Math.round(v * 100)}%`;
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const SETTINGS = [
  ['cover', 'Cloud cover', 0, 1, 0.01, pct],
  ['hold', 'Keep my changes', 0, 1, 0.01, (v) => (v > 0.97 ? 'Forever' : v < 0.03 ? 'Not at all' : v < 0.35 ? 'Briefly' : v < 0.7 ? 'For minutes' : 'Much longer')],
  ['reach', 'Drawing distance', 800, 8000, 100, (v) => `${(v / 1000).toFixed(1)} km`],
  ['speed', 'Flying speed', 20, 400, 10, (v) => `${Math.round(v * 3.6 / 10) * 10} km/h`],
  ['flow', 'Time flow', 0, 60, 1, (v) => (v === 0 ? 'Still' : v === 1 ? 'Real time' : `${v}× faster`)],
  ['turbulence', 'Turbulence', 0, 1.2, 0.01, pct],
  ['cirrus', 'High ice cloud', 0, 1, 0.01, pct],
  ['rain', 'Rain', 0, 2, 0.01, (v) => (v === 0 ? 'Off' : pct(v / 2))],
  ['haze', 'Haze', 0.1, 6, 0.05, (v) => (v < 0.7 ? 'Crisp' : v < 1.6 ? 'Clear' : v < 3.2 ? 'Hazy' : 'Thick')],
  ['facing', 'Looking towards', 0, 359, 1, (v) => COMPASS[Math.round(v / 45) % 8]],
  ['day', 'Season', 1, 365, 1, (v) => new Date(2026, 0, v).toLocaleDateString('en', { month: 'long' })],
  ['droplet', 'Droplet size', 8, 40, 0.5, (v) => `${v} µm`],
  ['exposure', 'Brightness', -2, 2, 0.05, (v) => (v > 0 ? '+' : '') + v.toFixed(1)],
];

export class UI {
  constructor(app) {
    this.app = app; this.sky = app.canvas; this.ring = $('ring'); this.tint = 0; this.pointers = new Map();
    if (matchMedia('(pointer: coarse)').matches) $('tip').textContent = 'Drag with one finger to draw. Use two to look around.';
    this.build(); this.listen(); this.sync();
  }

  radio(host, list, key, onPick) {
    host.append(...list.map(([id, label, icon]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'radio'); b.dataset.id = id;
      b.innerHTML = icon ? `<svg viewBox="0 0 32 32" aria-hidden="true">${icon}</svg>` : '';
      b.append(label); b.addEventListener('click', () => onPick(id));
      return b;
    }));
    host.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
      e.preventDefault(); e.stopPropagation();
      const all = [...host.children], i = all.indexOf(document.activeElement), n = all[(i + d + all.length) % all.length];
      n.focus(); n.click();
    });
    this[key + 'Host'] = host;
  }

  build() {
    const { app } = this;
    this.radio($('tools'), TOOL_LIST.map(([id, l, , i]) => [id, l, i]), 'tool', (id) => app.set('tool', id));
    this.radio($('brushes'), Object.entries(BRUSHES).map(([id, b]) => [id, b.name]), 'brush', (id) => { app.set('brush', id); });
    this.radio($('weather'), Object.entries(WEATHER).map(([id, w]) => [id, w.name]), 'weather', (id) => app.chooseWeather(id));
    $('ticks').setAttribute('d', Array.from({ length: 8 }, (_, i) => { const a = i * Math.PI / 4, s = Math.sin(a), c = Math.cos(a); return `M${s * 40} ${c * 40}L${s * 46} ${c * 46}`; }).join(''));

    const box = $('settings');
    for (const [key, label, min, max, step] of SETTINGS) {
      const l = document.createElement('label'); l.className = 'slide';
      l.innerHTML = `<span>${label}</span><output></output><input type="range" min="${min}" max="${max}" step="${step}" data-key="${key}">`;
      l.querySelector('input').addEventListener('input', (e) => app.set(key, Number(e.target.value)));
      box.append(l);
    }
    this.radio($('quality'), [['auto', 'Auto'], ...Object.entries(QUALITY).map(([id, q]) => [id, q.name])], 'quality', (id) => app.setQuality(id));
    const row = document.createElement('div'); row.className = 'row';
    row.innerHTML = `<button type="button" id="sunward">Look at the sun</button><button type="button" id="home">Back down to the sea</button><button type="button" id="newsky">Shuffle the clouds</button><button type="button" id="blank">Start with an empty sky</button><button type="button" id="full">Full screen</button><button type="button" id="bare">Hide controls</button><a href="../">How it works and progress</a>
      <span class="keys"><kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> fly, <kbd>E</kbd> up, <kbd>Q</kbd> down, <kbd>Shift</kbd> faster, right-drag to look around, <kbd>1</kbd> to <kbd>6</kbd> tools, scroll for size, <kbd>Shift</kbd>+scroll to zoom, <kbd>Space</kbd> pause, <kbd>H</kbd> hide controls, <kbd>F</kbd> full screen</span>`;
    box.append(row);
  }

  listen() {
    const { app, sky } = this;
    const at = (e) => ({ x: e.clientX, y: e.clientY });
    sky.addEventListener('contextmenu', (e) => e.preventDefault());
    sky.addEventListener('pointerdown', (e) => {
      sky.setPointerCapture(e.pointerId); sky.focus({ preventScroll: true });
      this.pointers.set(e.pointerId, at(e)); app.pointer = at(e);
      if (this.pointers.size === 2) {
        // A second finger means looking around, so take back the dab the first one just made.
        if (app.hands.stroke && performance.now() - app.hands.stroke.born < 300) app.undo(); else app.hands.end();
        this.drawing = false; this.pinch = this.span(); return;
      }
      if (e.button === 0) { this.drawing = true; this.moveRing(e); app.hands.begin(e.clientX, e.clientY); }
      else { this.looking = at(e); sky.classList.add('looking'); }
      this.ring.classList.toggle('busy', this.drawing);
    });
    sky.addEventListener('pointermove', (e) => {
      app.pointer = at(e); this.moveRing(e);
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, at(e));
      if (this.pinch && this.pointers.size === 2) {
        const s = this.span(); this.zoom(s.d / this.pinch.d); this.look(s.x - this.pinch.x, s.y - this.pinch.y); this.pinch = s; return;
      }
      if (this.looking) { this.look(e.clientX - this.looking.x, e.clientY - this.looking.y); this.looking = at(e); }
      else if (this.drawing) app.hands.move(e.clientX, e.clientY);
    });
    const up = (e) => {
      this.pointers.delete(e.pointerId); if (this.pointers.size < 2) this.pinch = null;
      if (this.drawing) { app.hands.end(); this.drawing = false; }
      this.looking = null; sky.classList.remove('looking'); this.ring.classList.remove('busy');
    };
    sky.addEventListener('pointerup', up); sky.addEventListener('pointercancel', up);
    sky.addEventListener('pointerleave', () => { this.ring.classList.remove('on'); });
    sky.addEventListener('wheel', (e) => {
      e.preventDefault(); const d = e.deltaY || e.deltaX;
      if (e.shiftKey || e.ctrlKey) this.zoom(Math.exp(-d * 0.0012));
      else app.set('size', Math.round(clamp(app.state.size * Math.exp(-d * 0.0011), 20, 180)));
      this.moveRing(e);
    }, { passive: false });

    $('hour').addEventListener('input', (e) => app.set('hour', Number(e.target.value)));
    $('size').addEventListener('input', (e) => app.set('size', Number(e.target.value)));
    $('undo').addEventListener('click', () => this.undo());
    $('pause').addEventListener('click', () => app.set('paused', !app.state.paused));
    $('save').addEventListener('click', () => app.savePicture());
    $('more').addEventListener('click', () => {
      const open = $('settings').hidden; $('settings').hidden = !open; $('more').setAttribute('aria-expanded', open);
    });
    $('sunward').addEventListener('click', () => { const s = app.sunAt(app.state.hour); app.look.yaw = (s.azimuth - app.state.facing) * Math.PI / 180; app.look.pitch = Math.max(0, s.elevation * Math.PI / 180 - 0.3); });
    $('home').addEventListener('click', () => { app.homing = true; });
    $('newsky').addEventListener('click', () => app.newSky());
    $('blank').addEventListener('click', () => app.blankSky());
    $('bare').addEventListener('click', () => this.bare());
    $('full').hidden = !document.fullscreenEnabled; $('full').addEventListener('click', () => this.full());
    document.addEventListener('fullscreenchange', () => { $('full').textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen'; });
    $('unbare').addEventListener('click', () => this.bare());

    const wind = $('wind');
    const aim = (e) => {
      const r = wind.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
      const speed = clamp((Math.hypot(x, y) / (r.width / 2)) * 20 - 2, 0, 30), a = Math.atan2(x, -y);
      app.state.windX = Math.sin(a) * speed; app.set('windZ', Math.cos(a) * speed);
    };
    wind.addEventListener('pointerdown', (e) => { wind.setPointerCapture(e.pointerId); this.aiming = true; aim(e); });
    wind.addEventListener('pointermove', (e) => this.aiming && aim(e));
    wind.addEventListener('pointerup', () => { this.aiming = false; });
    wind.addEventListener('keydown', (e) => {
      const s = app.state; let v = Math.hypot(s.windX, s.windZ), a = Math.atan2(s.windX, s.windZ);
      if (e.key === 'ArrowUp') v += 1; else if (e.key === 'ArrowDown') v -= 1; else if (e.key === 'ArrowRight') a += 0.2; else if (e.key === 'ArrowLeft') a -= 0.2; else return;
      e.preventDefault(); v = clamp(v, 0, 30); s.windX = Math.sin(a) * v; app.set('windZ', Math.cos(a) * v);
    });

    const FLY = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight']);
    addEventListener('keyup', (e) => app.keys.delete(e.code)); addEventListener('blur', () => app.keys.clear());
    addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); this.undo(); return; }
      // In the Windows app the window goes full screen by itself. Browsers do this on their own.
      const host = window.chrome?.webview; if (host && !e.repeat && (e.key === 'F11' || (e.altKey && e.key === 'Enter'))) { e.preventDefault(); host.postMessage('full'); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Arrow keys belong to a slider or button that has the focus, and fly everywhere else.
      if (FLY.has(e.code) && !(e.code.startsWith('Arrow') && e.target.closest('input, button'))) { app.keys.add(e.code); if (!e.code.startsWith('Shift')) this.moved(); }
      const tool = TOOL_LIST[Number(e.key) - 1];
      if (tool) app.set('tool', tool[0]);
      else if (e.code === 'Space' && !e.target.closest('button')) { e.preventDefault(); app.set('paused', !app.state.paused); }
      else if (e.key.toLowerCase() === 'h') this.bare();
      else if (e.key.toLowerCase() === 'f' && !e.repeat) this.full();
      else if (e.key === 'Escape' && document.documentElement.classList.contains('bare')) this.bare();
      else if (e.key === '[') app.set('size', clamp(app.state.size - 6, 20, 180));
      else if (e.key === ']') app.set('size', clamp(app.state.size + 6, 20, 180));
    });
  }

  span() { const [a, b] = [...this.pointers.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  look(dx, dy) {
    const l = this.app.look, k = 2 * this.app.view.tanY / this.app.height;
    l.yaw -= dx * k; l.pitch = clamp(l.pitch + dy * k, -1.75, 1.45); this.moved();
  }
  /** The hint about flying has done its job once someone flies or looks around. */
  moved() { $('tip').classList.add('gone'); }
  zoom(f) { const l = this.app.look; l.zoom = clamp(l.zoom * f, 0.6, 4); }
  undo() { this.app.undo(); }
  full() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); }
  syncUndo() { $('undo').disabled = !this.app.engine.undoStack.length; }
  strokeStarted() { this.syncUndo(); }
  bare() {
    const root = document.documentElement, on = root.classList.toggle('bare');
    $('unbare').hidden = !on; root.classList.toggle('told', on);
    clearTimeout(this.telling); if (on) this.telling = setTimeout(() => root.classList.remove('told'), 2600);
  }
  moveRing(e) {
    const r = this.app.state.size; this.at = { x: e.clientX, y: e.clientY };
    this.ring.classList.add('on');
    this.ring.style.width = this.ring.style.height = r * 2 + 'px';
    this.ring.style.transform = `translate(${e.clientX - r}px, ${e.clientY - r}px)`;
  }

  sync() {
    const s = this.app.state;
    for (const [host, v] of [['tool', s.tool], ['brush', s.brush], ['weather', s.weather], ['quality', s.quality]]) {
      for (const b of this[host + 'Host'].children) { const on = b.dataset.id === v; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }
    }
    $('brushes').hidden = s.tool !== 'draw';
    $('hint').hidden = s.tool === 'draw';
    $('hint').textContent = TOOL_LIST.find((t) => t[0] === s.tool)[2];
    const fill = (i) => i.style.setProperty('--at', ((i.value - i.min) / (i.max - i.min)) * 100 + '%');
    $('size').value = s.size; fill($('size'));
    for (const i of document.querySelectorAll('#settings input')) {
      const d = SETTINGS.find((x) => x[0] === i.dataset.key); i.value = s[d[0]]; fill(i);
      i.previousElementSibling.textContent = d[5](s[d[0]]);
    }
    const auto = $('quality').firstElementChild; auto.textContent = s.quality === 'auto' && this.app.engine ? `Auto (${QUALITY[this.app.engine.quality].name})` : 'Auto';
    const h = Math.floor(s.hour) % 24, m = Math.floor((s.hour % 1) * 60 + 0.01), text = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    $('hour').value = s.hour; $('hour').setAttribute('aria-valuetext', text);
    const now = $('now'); now.style.left = (s.hour / 24) * 100 + '%'; now.firstElementChild.textContent = text;
    now.classList.toggle('left', s.hour < 1); now.classList.toggle('right', s.hour > 23);
    const v = Math.hypot(s.windX, s.windZ), a = Math.atan2(s.windX, s.windZ) * 180 / Math.PI;
    $('vane').setAttribute('transform', `rotate(${a}) scale(${(0.35 + 0.95 * Math.min(1, v / 20)).toFixed(3)})`);
    const kmh = Math.round(v * 3.6), words = v < 0.5 ? 'No wind' : `${kmh} km/h wind`;
    $('windtext').textContent = words; $('wind').setAttribute('aria-valuenow', Math.round(v)); $('wind').setAttribute('aria-valuetext', words);
    $('pause').textContent = s.paused ? 'Play' : 'Pause';
    this.syncUndo();
  }

  // Colour the ground with the light that is falling on it.
  frame(dt) {
    this.tint -= dt; if (this.tint > 0) return; this.tint = 0.12;
    const up = this.app.pos[1], high = up < 1000 ? `${Math.round(up / 10) * 10} m up` : `${(up / 1000).toFixed(1)} km up`;
    if (high !== this.high) { this.high = high; $('height').textContent = high; }
    const { horizon, ambient, sun } = this.app.engine.pickResult;
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const tone = (c, Y, k) => {
      const l = Math.max(lum(c), 1e-7); let v = c.map((x) => (1 - k) + (k * x) / l); const n = lum(v);
      v = v.map((x) => clamp((x * Y) / n, 0, 1)); return 'rgb(' + v.map((x) => Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055))).join(' ') + ')';
    };
    const mix = horizon.map((h, i) => h * 0.45 + ambient[i] * 0.55), day = clamp((Math.log10(lum(mix) + 1e-7) + 3.6) / 3, 0, 1);
    const root = document.documentElement.style, Y = 0.010 + 0.024 * day;
    root.setProperty('--ground', tone(mix, Y, 0.85)); root.setProperty('--ground-lit', tone(mix, Y * 2.1, 0.8)); root.setProperty('--rule', tone(mix, Y * 4.4, 0.7));
    root.setProperty('--ink', tone(mix, 0.88, 0.12)); root.setProperty('--ink-soft', tone(mix, 0.52, 0.28)); root.setProperty('--on-sun', tone(mix, Y * 0.8, 0.85));
    root.setProperty('--sun', this.app.sunNow.elevation > -3 ? tone(sun, 0.74, 0.8) : 'rgb(214 224 240)');
  }
}
