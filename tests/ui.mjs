// Works every control with a real mouse and keyboard in headless Chrome.
//   npm start            (in one terminal)
//   npm run test:ui      (in another)
import assert from 'node:assert/strict';
import { open } from '../tools/capture.mjs';

const page = await open({ size: '1280x800', url: (process.env.BASE ?? 'http://localhost:5173/sky/') + '?scale=0.4&dpr=0.6&quality=low' });
let failed = 0;
const check = async (name, fn) => {
  try { const note = await fn(); console.log(`ok    ${name}${note ? ` (${note})` : ''}`); }
  catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message.split('\n')[0]}`); }
};
const state = (k) => page.eval(`cloudArt.state.${k}`);
const spot = (sel, fx = 0.5, fy = 0.5) => page.eval(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.left + r.width * ${fx}, r.top + r.height * ${fy}]; })()`);
const click = async (sel, fx, fy) => { const p = await spot(sel, fx, fy); await page.mouse('mouseMoved', ...p, { button: 'none', buttons: 0 }); await page.mouse('mousePressed', ...p); await page.mouse('mouseReleased', ...p); await page.sleep(60); };
const drag = async (sel, from, to, button = 'left') => {
  const a = await spot(sel, ...from), b = await spot(sel, ...to), buttons = button === 'right' ? 2 : 1;
  await page.mouse('mouseMoved', ...a, { button: 'none', buttons: 0 }); await page.mouse('mousePressed', ...a, { button, buttons });
  for (let i = 1; i <= 6; i++) { await page.mouse('mouseMoved', a[0] + (b[0] - a[0]) * i / 6, a[1] + (b[1] - a[1]) * i / 6, { button, buttons }); await page.sleep(16); }
  await page.mouse('mouseReleased', ...b, { button }); await page.sleep(60);
};
const wheel = async (deltaY, modifiers = 0) => { await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 300, deltaX: 0, deltaY, modifiers }); await page.sleep(60); };

try {
  assert.equal(await page.ready(), 'ready', page.logs.join('\n'));

  await check('number keys pick each tool', async () => {
    for (const [k, t] of Object.entries({ 2: 'pull', 3: 'punch', 4: 'comb', 5: 'lift', 6: 'clear', 1: 'draw' })) { await page.key(k); assert.equal(await state('tool'), t); }
  });
  await check('clicking a tool shows what it does', async () => {
    await click('#tools [data-id="punch"]'); assert.equal(await state('tool'), 'punch');
    assert.equal(await page.eval(`!document.getElementById('hint').hidden && document.getElementById('hint').textContent.length > 5`), true);
    await click('#tools [data-id="draw"]');
  });
  await check('each brush can be chosen', async () => {
    for (const b of ['layer', 'wispy', 'storm', 'puffy']) { await click(`#brushes [data-id="${b}"]`); assert.equal(await state('brush'), b); }
  });
  await check('brackets and the wheel change the size', async () => {
    const a = await state('size'); await page.key(']'); const b = await state('size'); await wheel(-300); const c = await state('size');
    assert.ok(b > a && c > b, `${a}, ${b}, ${c}`); return `${a}, ${b}, ${c}`;
  });
  await check('drawing adds an undo step, and Undo takes it away', async () => {
    const n = await page.eval('cloudArt.engine.undoStack.length');
    await drag('#sky', [0.3, 0.3], [0.5, 0.3]);
    assert.equal(await page.eval('cloudArt.engine.undoStack.length'), n + 1);
    await click('#undo'); assert.equal(await page.eval('cloudArt.engine.undoStack.length'), n);
  });
  await check('Ctrl+Z undoes too', async () => {
    await drag('#sky', [0.3, 0.3], [0.5, 0.3]); const n = await page.eval('cloudArt.engine.undoStack.length');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2 }); await page.sleep(60);
    assert.equal(await page.eval('cloudArt.engine.undoStack.length'), n - 1);
  });
  await check('dragging the day changes the hour', async () => {
    await drag('#hour', [0.5, 0.5], [0.77, 0.5]); const h = await state('hour'); assert.ok(h > 17.5 && h < 19.5, `hour ${h}`);
    return page.eval(`document.getElementById('now').textContent.trim()`);
  });
  await check('every weather can be chosen, and Undo returns to the last one', async () => {
    for (const w of ['clear', 'towering', 'mackerel', 'wispy', 'overcast', 'storm', 'fair']) { await click(`#weather [data-id="${w}"]`); assert.equal(await state('weather'), w); }
    await click('#undo'); assert.equal(await state('weather'), 'storm');
  });
  await check('the wind dial sets speed and direction', async () => {
    await click('#wind', 0.5, 0.05); const [x, z] = [await state('windX'), await state('windZ')];
    assert.ok(z > 10 && Math.abs(x) < 2, `wind ${x.toFixed(1)}, ${z.toFixed(1)}`);
    await click('#wind', 0.5, 0.5); assert.equal(await page.eval(`document.getElementById('windtext').textContent`), 'No wind');
  });
  await check('right-drag looks around and Shift+wheel zooms', async () => {
    const a = await page.eval('({ ...cloudArt.look })'); await drag('#sky', [0.5, 0.5], [0.4, 0.6], 'right'); await wheel(-400, 8);
    const b = await page.eval('({ ...cloudArt.look })'); assert.ok(b.yaw !== a.yaw && b.pitch !== a.pitch && b.zoom > a.zoom, JSON.stringify([a, b]));
  });
  await check('W A S D and E fly, and letting go stops you', async () => {
    const hold = async (code, ms) => { await page.send('Input.dispatchKeyEvent', { type: 'keyDown', code, key: code.slice(3).toLowerCase() }); await page.sleep(ms); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', code, key: code.slice(3).toLowerCase() }); };
    const pos = () => page.eval('[...cloudArt.pos]'), rise = await (async () => { const a = await pos(); await hold('KeyE', 500); return (await pos())[1] - a[1]; })();
    await page.eval('cloudArt.look.yaw = 0; cloudArt.look.pitch = 0'); const a = await pos(); await hold('KeyW', 500); const b = await pos(); await hold('KeyD', 500); const c = await pos(); await page.sleep(1600); const d = await pos(); await page.sleep(300); const e = await pos();
    assert.ok(rise > 5 && b[2] > a[2] + 5 && c[0] > b[0] + 5, JSON.stringify([rise, a, b, c])); assert.ok(Math.hypot(e[0] - d[0], e[1] - d[1], e[2] - d[2]) < 1, 'still drifting');
    assert.equal(await page.eval("document.getElementById('tip').classList.contains('gone')"), true); return `${Math.round(Math.hypot(e[0], e[2]))} m away, ${await page.eval("document.getElementById('height').textContent")}`;
  });
  await check('quality levels switch from the settings', async () => {
    await page.eval("document.getElementById('settings').hidden = false; cloudArt.layout()");
    for (const [id, cell] of [['medium', 100], ['low', 120]]) { await click(`#quality [data-id="${id}"]`); for (let i = 0; i < 40 && await page.eval('!!cloudArt.changing'); i++) await page.sleep(100); assert.equal(await page.eval('cloudArt.engine.grid.CELL'), cell); assert.equal(await page.eval(`document.querySelector('#quality [data-id="${id}"]').getAttribute('aria-checked')`), 'true'); }
    await page.eval("document.getElementById('settings').hidden = true; localStorage.removeItem('cloud-art-quality')");
  });
  await check('two fingers look and zoom without leaving a mark', async () => {
    const touch = (type, ...p) => page.send('Input.dispatchTouchEvent', { type, touchPoints: p.map(([x, y], id) => ({ x, y, id })) });
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
    const a = await page.eval('({ ...cloudArt.look, undo: cloudArt.engine.undoStack.length })');
    await touch('touchStart', [500, 300]); await touch('touchStart', [500, 300], [600, 300]);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', [500 - i * 4, 300 + i * 5], [600 - i * 14, 300 + i * 5]); await page.sleep(16); }
    await touch('touchEnd'); await page.sleep(60); await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    const b = await page.eval('({ ...cloudArt.look, undo: cloudArt.engine.undoStack.length, busy: !!cloudArt.hands.stroke })');
    assert.ok(b.zoom < a.zoom && b.yaw !== a.yaw && b.undo === a.undo && !b.busy, JSON.stringify([a, b]));
  });
  await check('Pause stops the weather', async () => {
    await page.key('1'); await page.eval('document.activeElement.blur()'); await click('#pause'); await page.sleep(100);
    const a = await page.eval('cloudArt.engine.simTime'); await page.sleep(400); assert.equal(await page.eval('cloudArt.engine.simTime'), a);
    assert.equal(await page.eval(`document.getElementById('pause').textContent`), 'Play'); await click('#pause'); await page.sleep(300);
    assert.ok(await page.eval('cloudArt.engine.simTime') > a);
  });
  await check('every setting moves something', async () => {
    await click('#more');
    const keys = await page.eval(`[...document.querySelectorAll('#settings input')].map((i) => i.dataset.key)`);
    for (const k of keys) { const a = await state(k); await click(`#settings input[data-key="${k}"]`, 0.8); if (await state(k) === a) await click(`#settings input[data-key="${k}"]`, 0.3); const b = await state(k); assert.notEqual(b, a, `${k} stayed at ${a}`); }
    return keys.length + ' sliders';
  });
  await check('Save picture makes a full-size image', async () => {
    const r = await page.eval(`(async () => { let got; const real = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { got = this; };
      await cloudArt.savePicture(); HTMLAnchorElement.prototype.click = real; const b = await (await fetch(got.href)).blob(), i = await createImageBitmap(b);
      const c = new OffscreenCanvas(64, 40).getContext('2d'); c.drawImage(i, 0, 0, 64, 40); const d = c.getImageData(0, 0, 64, 40).data; let lo = 255, hi = 0; for (let k = 0; k < d.length; k += 4) { lo = Math.min(lo, d[k + 1]); hi = Math.max(hi, d[k + 1]); }
      return { name: got.download, w: i.width, h: i.height, kb: b.size >> 10, lo, hi }; })()`);
    assert.ok(r.w === (await page.eval("cloudArt.canvas.width")) && r.hi - r.lo > 30, JSON.stringify(r)); return `${r.name}, ${r.w}x${r.h}, ${r.kb} KB`;
  });
  await check('Shuffle really moves the clouds', async () => {
    const r = await page.eval(`(async () => { const e = cloudArt.engine, wait = (ms) => new Promise((r) => setTimeout(r, ms)); cloudArt.applyWeather('fair', { instant: true }); await wait(300);
      const mask = async () => (await e.readField('seed')).filter((v, i) => i % 4 === 0).map((v) => +(v > 0.1)); const a = await mask(); document.getElementById('newsky').click(); await wait(300); const b = await mask();
      let both = 0, any = 0; for (let i = 0; i < a.length; i++) { both += a[i] & b[i]; any += a[i] | b[i]; } return both / any; })()`);
    assert.ok(r < 0.4, `${(r * 100).toFixed(0)}% of the pattern stayed put`); return `${(r * 100).toFixed(0)}% overlap`;
  });
  await check('H hides the controls and there is a way back', async () => {
    await page.eval('document.activeElement.blur()'); await page.key('h'); assert.equal(await page.eval(`document.documentElement.classList.contains('bare')`), true);
    await click('#unbare'); assert.equal(await page.eval(`document.documentElement.classList.contains('bare')`), false);
  });
  await check('nothing went wrong along the way', async () => {
    const p = await page.eval('cloudArt.engine.kit.problems'); assert.equal(p.length + page.logs.filter((l) => /exception|\[error\]/.test(l)).length, 0, [...p, ...page.logs].join(' | '));
  });
} finally { await page.close(); }
process.exitCode = failed ? 1 : 0;
