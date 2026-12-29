// Runs the real simulation on the GPU in headless Chrome and checks its physics.
//   npm start            (in one terminal)
//   npm run test:gpu     (in another)
import assert from 'node:assert/strict';
import { open } from '../tools/capture.mjs';

const page = await open({ size: '960x600', url: (process.env.BASE ?? 'http://localhost:5173/sky/') + '?manual&scale=0.5&dpr=0.5&quality=low' });
let failed = 0;
const only = new RegExp(process.env.ONLY ?? '.');     // e.g. ONLY="later" runs just the weather checks
const check = async (name, fn) => {
  if (!only.test(name)) return;
  const t = Date.now();
  try { const note = await fn(); console.log(`ok    ${name}${note ? ` (${note})` : ''} ${Date.now() - t} ms`); }
  catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message.split('\n')[0]}`); }
};
const run = (body) => page.eval(`(async () => { const app = cloudArt, e = app.engine; ${body} })()`);

try {
  assert.equal(await page.ready(), 'ready', page.logs.join('\n'));
  await page.eval(`(() => {
    const app = cloudArt, e = app.engine;
    window.T = {
      async run(n, real = 0.05) { for (let i = 0; i < n; i++) { app.step(real); if (i % 20 === 19) await e.device.queue.onSubmittedWorkDone(); } await e.device.queue.onSubmittedWorkDone(); },
      async sky(name, flow = 10) { app.hands.cancel(); Object.assign(app.state, { flow, hold: 0.85, paused: false, windX: 0, windZ: 0 }); app.pos = [0, 150, 0]; app.look = { yaw: 0, pitch: 0, zoom: 1 }; app.applyWeather(name, { instant: true }); e.morph(0.05); await T.run(6, 0.016); },
      async empty() { app.blankSky(); await T.run(40, 0.05); },
      async stroke(tool, pts, size = 40) { app.state.tool = tool; app.state.size = size; app.pointer = { x: pts[0][0], y: pts[0][1] }; await T.run(3, 0.016); await new Promise((r) => setTimeout(r, 30));
        app.hands.begin(...pts[0]); await T.run(2, 0.016); for (const p of pts) { app.hands.move(...p); await T.run(1, 0.016); } app.hands.end(); await T.run(30, 0.016); },
      async stats() { const s = await e.readField('scl'), v = await e.readField('vel'), d = await e.readField('seed'); let water = 0, cloud = 0, want = 0, speed = 0, bad = 0;
        for (let i = 0; i < s.length; i += 4) { water += s[i + 2]; if (s[i + 2] > 0.1) cloud++; if (d[i] > 0.1) want++; speed = Math.max(speed, Math.hypot(v[i], v[i + 1], v[i + 2])); if (!Number.isFinite(s[i] + s[i + 1] + s[i + 2] + v[i])) bad++; }
        return { water, cloud, want, speed, bad }; },
      // Water within r metres of a line through the sky, in drifting air, wrapping round like the block does.
      async near(p, d, r, len = 1200) { const s = await e.readField('scl'), { NX, NY, NZ, CELL, L } = e.grid, wrap = (v) => v - L * Math.round(v / L); let water = 0, ice = 0, cells = 0;
        for (let z = 0; z < NZ; z++) for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) { const q = [wrap((x + 0.5) * CELL + e.drift[0] - p[0]), 200 + (y + 0.5) * CELL - p[1], wrap((z + 0.5) * CELL + e.drift[1] - p[2])], a = q[0] * d[0] + q[1] * d[1] + q[2] * d[2];
          if (Math.abs(a) > len || Math.hypot(q[0] - a * d[0], q[1] - a * d[1], q[2] - a * d[2]) > r) continue; const i = ((z * NY + y) * NX + x) * 4; water += s[i + 2]; ice += s[i + 3]; cells++; }
        return { water, ice, cells }; },
      async punch(x, y, size) { app.state.tool = 'punch'; app.state.size = size; app.pointer = { x, y }; await T.run(4, 0.016); await new Promise((r) => setTimeout(r, 40)); await T.run(2, 0.016);
        const at = app.hands.point(x, y, e.pickResult.distance > 0 ? e.pickResult.distance + 300 : app.state.reach); app.hands.begin(x, y); await T.run(2, 0.016); app.hands.end(); const before = null; await T.run(34, 0.016); return at; },
      line: (x0, y0, x1, y1, n = 16) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]),
    };
  })()`);

  await check('a held drawing keeps its water for a minute of weather', async () => {
    const [a, b] = await run(`await T.empty(); app.state.hold = 0.85; await T.stroke('draw', T.line(300, 200, 640, 220)); const a = await T.stats(); await T.run(120); return [a.water, (await T.stats()).water];`);
    assert.ok(a > 30, `nothing was drawn (${a})`);
    assert.ok(Math.abs(b / a - 1) < 0.02, `water went from ${a.toFixed(0)} to ${b.toFixed(0)}`);
    return `${a.toFixed(0)} then ${b.toFixed(0)}`;
  });

  await check('with nature in charge, a drawing evaporates', async () => {
    const [a, b] = await run(`await T.empty(); await T.stroke('draw', T.line(300, 200, 640, 220)); const a = await T.stats(); app.state.hold = 0; app.state.flow = 60; await T.run(200); const b = await T.stats(); return [a.water, b.water];`);
    assert.ok(b < a * 0.5, `water went from ${a.toFixed(0)} to ${b.toFixed(0)}`);
    return `${a.toFixed(0)} then ${b.toFixed(0)}`;
  });

  await check('warming clear air makes a cloud', async () => {
    const [a, b, c] = await run(`await T.sky('clear'); await T.empty(); const a = await T.stats(); app.state.tool = 'lift'; app.state.size = 60; app.pointer = { x: 480, y: 380 }; await T.run(2); app.hands.begin(480, 380); await T.run(60); app.hands.end(); await T.run(140); const s = await e.readField('scl'), v = await e.readField('vel'); let top = 0; for (let i = 0; i < s.length; i += 4) top = Math.max(top, v[i + 1]); return [a.water, (await T.stats()).water, top];`);
    assert.ok(a < 5 && b > 50, `water went from ${a.toFixed(1)} to ${b.toFixed(1)}, rising at ${c.toFixed(1)} m/s`);
    return `${a.toFixed(0)} then ${b.toFixed(0)}, rising at ${c.toFixed(1)} m/s`;
  });

  await check('punch opens a hole, and undo puts the cloud back exactly', async () => {
    const r = await run(`await T.sky('overcast'); app.state.paused = true; app.look.pitch = 0.7; await T.run(2); const a = await T.stats(); await T.stroke('punch', [[480, 250], [480, 250]], 70); const b = await T.stats(); app.undo(); await T.run(4); const c = await T.stats(); app.state.paused = false; return [a.water, b.water, c.water];`);
    assert.ok(r[1] < r[0] - 200, `no hole: ${r}`);
    assert.equal(r[2], r[0], 'undo should restore every drop');
    return r.map((x) => x.toFixed(0)).join(', ');
  });

  await check('undo brings back the weather after wiping the sky', async () => {
    const r = await run(`await T.sky('fair', 10); await T.run(10); const a = await T.stats(); app.blankSky(); await T.run(40); const b = await T.stats(); app.undo(); const c = await T.stats(); await T.run(40); const d = await T.stats(); return { a: a.water, b: b.water, c: c.water, d: d.water, weather: app.state.weather };`);
    assert.ok(r.b < r.a * 0.1, `wiping left ${r.b.toFixed(0)} of ${r.a.toFixed(0)}`);
    assert.equal(r.c, r.a, 'undo should restore every drop');
    assert.equal(r.weather, 'fair');
    assert.ok(r.d > r.a * 0.8, `the restored clouds faded: ${r.d.toFixed(0)} of ${r.a.toFixed(0)}`);
    return `${r.a.toFixed(0)}, ${r.b.toFixed(0)}, ${r.c.toFixed(0)}`;
  });

  await check('the flow stays incompressible', async () => {
    const r = await run(`await T.sky('towering', 40); await T.run(60); const v = await e.readField('vel'), N = [e.grid.NX, e.grid.NY, e.grid.NZ]; let div = 0, grad = 0, n = 0; const at = (x, y, z, c) => v[((z * N[1] + y) * N[0] + x) * 4 + c];
      for (let z = 2; z < N[2] - 2; z += 3) for (let y = 4; y < 52; y += 2) for (let x = 2; x < N[0] - 2; x += 3) { const a = at(x + 1, y, z, 0) - at(x - 1, y, z, 0), b = at(x, y + 1, z, 1) - at(x, y - 1, z, 1), c = at(x, y, z + 1, 2) - at(x, y, z - 1, 2); div += (a + b + c) ** 2; grad += a * a + b * b + c * c; n++; } return Math.sqrt(div / grad);`);
    assert.ok(r < 0.35, `relative divergence ${r.toFixed(3)}`);
    return `relative divergence ${r.toFixed(3)}`;
  });

  for (const w of ['fair', 'towering', 'mackerel', 'overcast', 'storm']) {
    await check(`${w}: still the same weather ten minutes later`, async () => {
      const s = await run(`await T.sky('${w}', 60); await T.run(200); return T.stats();`);
      assert.equal(s.bad, 0, 'found broken numbers');
      assert.ok(s.cloud > s.want * 0.4 && s.cloud < s.want * 1.8, `cloud ${s.cloud} cells, wanted ${s.want}`);
      assert.ok(s.speed < 32, `air moving at ${s.speed.toFixed(0)} m/s`);
      return `cloud ${(s.cloud / s.want * 100).toFixed(0)}% of pattern, fastest air ${s.speed.toFixed(1)} m/s`;
    });
  }
  await check('a hole in natural cloud closes again by itself', async () => {
    const r = await run(`await T.sky('overcast', 10); app.state.hold = 0.5; app.state.ice = 0; app.look.pitch = 0.7; await T.run(4); app.pointer = { x: 480, y: 250 }; await T.run(4); await new Promise((r) => setTimeout(r, 40)); await T.run(2);
      const at = app.hands.point(480, 250, e.pickResult.distance + 300), n = async () => (await T.near(at.p, at.d, 330)).water; const a = await n(); await T.punch(480, 250, 70); const b = await n(); await T.run(300); const c = await n(); await T.run(600); return [a, b, c, await n()];`);
    assert.ok(r[1] < r[0] * 0.35, `no hole: ${r.map(Math.round)}`); assert.ok(r[2] < r[0] * 0.98 && r[3] > r[0] * 0.55, `did not close: ${r.map(Math.round)}`);
    return `water in the gap: ${r.map((x) => x.toFixed(0)).join(', ')}`;
  });

  await check('a hole stays open when changes are kept forever', async () => {
    const r = await run(`await T.sky('overcast', 10); app.state.hold = 1; app.state.ice = 0; app.look.pitch = 0.7; const at = await T.punch(480, 250, 70), n = async () => (await T.near(at.p, at.d, 250)).water; const b = await n(); await T.run(400); return [b, await n()];`);
    assert.ok(r[1] < r[0] + 12, `it filled in: ${r.map(Math.round)}`); return r.map((x) => x.toFixed(0)).join(', ');
  });

  await check('in supercooled cloud, ice makes the hole grow', async () => {
    const r = await run(`const go = async (ice) => { await T.sky('overcast', 10); app.state.hold = 0.5; app.state.ice = ice; app.look.pitch = 0.7; const at = await T.punch(480, 250, 60); await T.run(400); return T.near(at.p, at.d, 700); }; return [await go(0), await go(1)];`);
    assert.ok(r[1].water < r[0].water * 0.75, `${r[1].water.toFixed(0)} with ice, ${r[0].water.toFixed(0)} without`); return `water nearby: ${r[1].water.toFixed(0)} with ice, ${r[0].water.toFixed(0)} without`;
  });

  await check('you can draw straight overhead', async () => {
    const r = await run(`await T.sky('clear'); await T.empty(); app.look.pitch = 1.2; app.state.hold = 1; await T.run(2); await T.stroke('draw', T.line(400, 260, 560, 300)); const up = app.hands.point(480, 280, app.state.reach); return { y: up.p[1], tilt: up.d[1], ...(await T.near(up.p, up.d, 400)) };`);
    assert.ok(r.tilt > 0.95 && r.y > 3500 && r.water > 15, JSON.stringify(r)); return `${(r.y / 1000).toFixed(1)} km up`;
  });

  await check('flying recycles the air behind you and keeps the rest', async () => {
    const r = await run(`await T.sky('fair'); app.state.paused = true; await T.run(4); const { NX, NY, NZ, CELL, L } = e.grid, a = await e.readField('scl'); app.pos[0] = 4000; await T.run(4); const b = await e.readField('scl'); let kept = 0, changed = 0, fresh = 0, wet = 0; const drift = e.drift[0];   // the wind has carried the whole block along by this much
      for (let z = 0; z < NZ; z++) for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) { const i = ((z * NY + y) * NX + x) * 4 + 2, p = (x + 0.5) * CELL + drift, was = Math.round(-p / L), is = Math.round((4000 - p) / L); if (was === is) { kept++; if (Math.abs(a[i] - b[i]) > 0.002) changed++; } else { fresh++; if (b[i] > 0.1) wet++; } } app.state.paused = false; return { kept, changed, fresh, wet, drift };`);
    assert.ok(r.changed < r.kept * 0.002, JSON.stringify(r)); assert.ok(r.fresh > r.kept * 0.15 && r.wet > 200, JSON.stringify(r)); return `${(r.fresh / (r.fresh + r.kept) * 100).toFixed(0)}% replaced, ${r.wet} cells of new cloud, sky drifted ${r.drift.toFixed(0)} m`;
  });

  await check('switching quality carries a drawing over', async () => {
    const r = await run(`await T.sky('clear'); await T.empty(); app.state.hold = 1; await T.stroke('draw', T.line(300, 200, 640, 220), 60); const total = async () => { const s = await app.engine.readField('scl'); let w = 0; for (let i = 2; i < s.length; i += 4) w += s[i]; return w * (app.engine.grid.CELL / 1000) ** 3; };
      const a = await total(); await app.setQuality('medium'); app.step(0.016); await app.gpu.device.queue.onSubmittedWorkDone(); const b = await total(), q = app.engine.quality, bad = app.engine.kit.problems.length; await app.setQuality('low'); app.step(0.016); await app.gpu.device.queue.onSubmittedWorkDone(); return { a, b, c: await total(), q, bad };`);
    assert.equal(r.q, 'medium'); assert.equal(r.bad, 0); assert.ok(Math.abs(r.b / r.a - 1) < 0.06 && Math.abs(r.c / r.a - 1) < 0.12, JSON.stringify(r)); return `water ${[r.a, r.b, r.c].map((x) => x.toFixed(2)).join(', ')}`;
  });

  const problems = await page.eval('cloudArt.engine.kit.problems.length');
  await check('no GPU errors', async () => assert.equal(problems, 0));
} finally { await page.close(); }
process.exitCode = failed ? 1 : 0;
