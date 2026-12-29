// Runs the real simulation on the GPU in headless Chrome and checks its physics.
//   npm start            (in one terminal)
//   npm run test:gpu     (in another)
import assert from 'node:assert/strict';
import { open } from '../tools/capture.mjs';

const page = await open({ size: '960x600', url: (process.env.BASE ?? 'http://localhost:5173/sky/') + '?manual&scale=0.25&dpr=1' });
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
      async sky(name, flow = 10) { app.hands.cancel(); Object.assign(app.state, { flow, hold: 0.85, paused: false }); app.applyWeather(name, { instant: true }); e.morph(0.05); await T.run(6, 0.016); },
      async empty() { app.blankSky(); await T.run(40, 0.05); },
      async stroke(tool, pts, size = 40) { app.state.tool = tool; app.state.size = size; app.pointer = { x: pts[0][0], y: pts[0][1] }; await T.run(3, 0.016); await new Promise((r) => setTimeout(r, 30));
        app.hands.begin(...pts[0]); await T.run(2, 0.016); for (const p of pts) { app.hands.move(...p); await T.run(1, 0.016); } app.hands.end(); await T.run(30, 0.016); },
      async stats() { const s = await e.readField('scl'), v = await e.readField('vel'), d = await e.readField('seed'); let water = 0, cloud = 0, want = 0, speed = 0, bad = 0;
        for (let i = 0; i < s.length; i += 4) { water += s[i + 2]; if (s[i + 2] > 0.1) cloud++; if (d[i] > 0.1) want++; speed = Math.max(speed, Math.hypot(v[i], v[i + 1], v[i + 2])); if (!Number.isFinite(s[i] + s[i + 1] + s[i + 2] + v[i])) bad++; }
        return { water, cloud, want, speed, bad }; },
      line: (x0, y0, x1, y1, n = 16) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]),
    };
  })()`);

  await check('a held drawing keeps its water for a minute of weather', async () => {
    const [a, b] = await run(`await T.empty(); await T.stroke('draw', T.line(300, 200, 640, 220)); const a = await T.stats(); await T.run(120); return [a.water, (await T.stats()).water];`);
    assert.ok(a > 100, `nothing was drawn (${a})`);
    assert.ok(Math.abs(b / a - 1) < 0.02, `water went from ${a.toFixed(0)} to ${b.toFixed(0)}`);
    return `${a.toFixed(0)} then ${b.toFixed(0)}`;
  });

  await check('with nature in charge, a drawing evaporates', async () => {
    const [a, b] = await run(`await T.empty(); await T.stroke('draw', T.line(300, 200, 640, 220)); const a = await T.stats(); app.state.hold = 0; app.state.flow = 60; await T.run(200); const b = await T.stats(); return [a.water, b.water];`);
    assert.ok(b < a * 0.5, `water went from ${a.toFixed(0)} to ${b.toFixed(0)}`);
    return `${a.toFixed(0)} then ${b.toFixed(0)}`;
  });

  await check('warming clear air makes a cloud by physics alone', async () => {
    const [a, b] = await run(`await T.sky('clear'); await T.empty(); const a = await T.stats(); app.state.tool = 'lift'; app.state.size = 60; app.pointer = { x: 480, y: 380 }; await T.run(2); app.hands.begin(480, 380); await T.run(60); app.hands.end(); await T.run(40); return [a.water, (await T.stats()).water];`);
    assert.ok(a < 5 && b > 50, `water went from ${a.toFixed(1)} to ${b.toFixed(1)}`);
    return `${a.toFixed(0)} then ${b.toFixed(0)}`;
  });

  await check('punch opens a hole, and undo puts the cloud back exactly', async () => {
    const r = await run(`await T.sky('mackerel'); app.state.paused = true; await T.run(2); const a = await T.stats(); await T.stroke('punch', [[480, 120], [480, 120]], 60); const b = await T.stats(); app.undo(); await T.run(4); const c = await T.stats(); app.state.paused = false; return [a.water, b.water, c.water];`);
    assert.ok(r[1] < r[0] * 0.995, `no hole: ${r}`);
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
    const r = await run(`await T.sky('towering', 40); await T.run(60); const v = await e.readField('vel'), N = [240, 72, 80]; let div = 0, grad = 0, n = 0; const at = (x, y, z, c) => v[((z * N[1] + y) * N[0] + x) * 4 + c];
      for (let z = 2; z < 78; z += 2) for (let y = 4; y < 60; y += 2) for (let x = 2; x < 238; x += 2) { const a = at(x + 1, y, z, 0) - at(x - 1, y, z, 0), b = at(x, y + 1, z, 1) - at(x, y - 1, z, 1), c = at(x, y, z + 1, 2) - at(x, y, z - 1, 2); div += (a + b + c) ** 2; grad += a * a + b * b + c * c; n++; } return Math.sqrt(div / grad);`);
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
  const problems = await page.eval('cloudArt.engine.kit.problems.length');
  await check('no GPU errors', async () => assert.equal(problems, 0));
} finally { await page.close(); }
process.exitCode = failed ? 1 : 0;
