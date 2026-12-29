// Takes the pictures on the progress page, using the real simulator and its real tools.
//   npm start                          (in one terminal)
//   node tools/media.mjs               (in another; or name some: node tools/media.mjs title cat)
// The sky is stepped frame by frame at the High level, so a slow graphics card gives the same
// pictures as a fast one. QUALITY=low is handy for a quick look, OUT=folder puts them elsewhere.
import { mkdirSync, writeFileSync } from 'node:fs';
import { open } from './capture.mjs';
import { write, width } from './write.mjs';

const BASE = process.env.BASE ?? 'http://localhost:5173/sky/', OUT = process.env.OUT ?? 'media', want = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const arc = (cx, cy, rx, ry, from, to, n = 24) => Array.from({ length: n + 1 }, (_, i) => { const a = (from + (to - from) * i / n) * Math.PI / 180; return [cx + rx * Math.cos(a), cy - ry * Math.sin(a)]; });
const line = (x0, y0, x1, y1, n = 16) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]);
const still = { windX: 0, windZ: 0 };

/** Opens the sky with the clock stopped. at: metres east, up, north. turn: degrees right, up. */
async function stage(size, weather, { set = {}, at, turn = [0, 0], seed = 3 } = {}) {
  const page = await open({ size, url: `${BASE}?manual&scale=1&dpr=1&quality=${process.env.QUALITY ?? 'high'}&weather=${weather}&seed=${seed}` });
  const ok = await page.ready(); if (ok !== 'ready') throw new Error(ok + '\n' + page.logs.join('\n'));
  await page.eval(`(() => { const a = cloudArt; document.getElementById('tip')?.remove(); document.documentElement.classList.add('bare');
    window.go = async (n, dt = 1 / 30) => { for (let i = 0; i < n; i++) { a.step(dt); if (i % 4 === 3) await a.engine.device.queue.onSubmittedWorkDone(); } await a.engine.device.queue.onSubmittedWorkDone(); };
    window.stroke = async (pts, hold = 0) => { a.pointer = { x: pts[0][0], y: pts[0][1] }; await go(3, 1 / 60); await new Promise((r) => setTimeout(r, 40)); a.hands.begin(...pts[0]);
      for (const p of pts) { a.hands.move(...p); await go(1, 1 / 60); } if (hold) await go(hold, 1 / 20); a.hands.end(); a.pointer = null; await go(2, 1 / 60); }; })()`);
  page.set = (o) => page.eval(`(() => { const a = cloudArt; Object.assign(a.state, ${JSON.stringify(o)}); a.eased = {}; a.updateDay(); a.engine.fullLight = 4; a.ui.sync(); })()`);
  page.stand = (at, [yaw, pitch] = [0, 0]) => page.eval(`${at ? `cloudArt.pos = ${JSON.stringify(at)};` : ''} cloudArt.look = { yaw: ${yaw * Math.PI / 180}, pitch: ${pitch * Math.PI / 180}, zoom: 1 }`);
  page.tool = (tool, px, brush = 'puffy') => page.eval(`Object.assign(cloudArt.state, ${JSON.stringify({ tool, size: px, brush })})`);
  page.stroke = (pts, _ms, hold) => page.eval(`stroke(${JSON.stringify(pts)}, ${hold ?? 0})`);
  page.go = (n, dt) => page.eval(`go(${n}, ${dt ?? 1 / 30})`);
  page.take = async (name, { bare = true, frames = 14 } = {}) => {
    await page.eval(`document.documentElement.classList.toggle('bare', ${bare}); document.getElementById('ring').style.display = 'none'; cloudArt.layout()`);
    await page.go(frames); await page.shot(`${OUT}/${name}.jpg`); console.log(`${OUT}/${name}.jpg`);
  };
  await page.set({ flow: 1, ...still, ...set }); await page.stand(at, turn); await page.go(10);
  return page;
}

/** The picture that shows when someone shares the link: the title, cut to the shape sites expect. */
async function card(page) {
  const data = await page.eval(`(async () => { const i = await createImageBitmap(await (await fetch('/${OUT}/title-1809.jpg')).blob()), c = document.createElement('canvas'); c.width = 1200; c.height = 630; c.getContext('2d').drawImage(i, 0, 72, 1920, 1008, 0, 0, 1200, 630); return c.toDataURL('image/jpeg', 0.86).split(',')[1]; })()`);
  writeFileSync(`${OUT}/card.jpg`, Buffer.from(data, 'base64'));
}

const shots = {
  async card() { const page = await open({ size: '400x300', url: BASE.replace('sky/', '') }); await page.sleep(400); await card(page); await page.close(); },
  // The words, and then the same sky at eight hours. Also samples the colours the page is lit with.
  async title() {
    const page = await stage('1920x1080', 'fair', { set: { hour: 17, facing: 278, cirrus: 0.05, reach: 7000 }, seed: Number(process.env.SEED ?? 29) }), h = 158, gap = 0.56;
    await page.tool('clear', 130); await page.stroke(line(1572, 330, 1580, 400, 6), 0, 10); await page.stroke(line(1500, 330, 1840, 330, 12), 0, 6); await page.stroke(line(1130, 540, 1190, 520, 4), 0, 4);   // make room
    await page.tool('draw', 27); await write(page, 'Cloud art', { x: (1920 - width('Cloud art', h, gap)) / 2, y: 490, height: h, gap, step: 26, coats: 1 });
    const hours = [[7, 0], [11.5, -0.15], [16.2, -0.1], [17.6, -0.1], [18.15, 0], [18.5, 0], [18.85, 0.2], [21.6, 0.3]], light = [];
    for (const [hour, exposure] of process.env.QUICK ? [[18.15, 0]] : hours) {
      const name = 'title-' + String(Math.floor(hour)).padStart(2, '0') + String(Math.round(hour % 1 * 60)).padStart(2, '0');
      await page.set({ hour, exposure }); await page.take(name, { frames: 24 });
      light.push(await page.eval(`(async () => { const i = await createImageBitmap(await (await fetch('/${OUT}/${name}.jpg')).blob()), c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0);
        const px = (x, y, w, h) => { const d = c.getImageData(x, y, w, h).data, o = []; for (let k = 0; k < d.length; k += 28) o.push([d[k], d[k + 1], d[k + 2]]); return o.sort((a, b) => a[1] - b[1]); };
        const at = (o, q) => '#' + o[Math.floor(q * (o.length - 1))].map((v) => v.toString(16).padStart(2, '0')).join('');
        return { hour: ${hour}, file: '${name}', land: at(px(0, 1050, 220, 28), 0.5), sky: at(px(700, 620, 700, 40), 0.35), high: at(px(300, 60, 1300, 60), 0.5), lit: at(px(130, 250, 1650, 260), 0.93) }; })()`).catch((e) => String(e)));
    }
    writeFileSync(OUT + '/title.json', JSON.stringify(light, null, 1)); await card(page); await page.close();
  },
  // Punch a hole in a cloud, fly into it, look out of the far side, then wait for it to close.
  async punch() {
    const page = await stage('1600x900', 'fair', { set: { flow: 3 }, at: [0, 1100, 0], turn: [60, 2] });
    await page.eval(`(async () => { const a = cloudArt; a.pointer = { x: 1050, y: 640 }; await go(6); await new Promise((r) => setTimeout(r, 80)); await go(2); const q = a.hands.point(1050, 640, a.engine.pickResult.distance); window.P = q.p; window.R = q.d; })()`);
    await page.tool('punch', 110); await page.stroke([[1050, 640], [1050, 640]]);
    const stand = (off, turn = 0, up = -0.36) => page.eval(`cloudArt.pos = P.map((v, i) => v + R[i] * ${off}); cloudArt.look = { yaw: Math.atan2(R[0], R[2]) + ${turn}, pitch: Math.asin(R[1]) + ${up}, zoom: 1 }`);
    await stand(-900); await page.take('punch'); await stand(420); await page.take('inside');
    await page.set({ flow: 10 });
    for (const [name, n] of [['close-1', 0], ['close-2', 80], ['close-3', 42]]) { await stand(-1700, 0, -0.30); if (n) await page.go(n, 0.2); await page.take(name); }
    await page.close();
  },
  // A hole in a thin deck of supercooled droplets. Disturbed, they freeze and fall, and the hole grows.
  async ice() {
    const page = await stage('1600x900', 'mackerel', { set: { flow: 10, hour: 16.2 }, turn: [0, 14] });
    await page.eval(`cloudArt.set('cover', 0.72); 0`); await page.go(40); await page.tool('punch', 90); await page.stroke([[800, 300], [800, 300]]); await page.take('ice-1', { frames: 18 }); await page.go(130, 0.2); await page.take('ice-2'); await page.close();
  },
  async pull() {
    const page = await stage('1600x900', 'towering', { set: { hour: 17.7, flow: 8 }, at: [0, 900, 0], turn: [8, 6] });
    await page.tool('pull', 96); await page.stroke(Array.from({ length: 24 }, (_, i) => [900 + i * 17, 640 - 190 * Math.sin(i / 23 * 1.9)])); await page.go(40, 0.1); await page.take('pull'); await page.close();
  },
  async cat() {
    const page = await stage('1600x900', 'clear', { set: { hour: 16.6, facing: 330, cirrus: 0.02, reach: 6800 } });
    await page.tool('draw', 34); await page.stroke(arc(800, 460, 250, 215, 128, 412, 34));
    await page.stroke([...line(655, 290, 610, 130, 8), ...line(610, 130, 745, 235, 8)]); await page.stroke([...line(945, 290, 990, 130, 8), ...line(990, 130, 855, 235, 8)]);
    await page.tool('draw', 34, 'storm'); await page.stroke(line(705, 415, 706, 425, 3), 0, 5); await page.stroke(line(895, 415, 894, 425, 3), 0, 5);
    await page.tool('draw', 24, 'layer'); await page.stroke(arc(765, 520, 38, 34, 180, 350, 8)); await page.stroke(arc(836, 520, 38, 34, 190, 360, 8));
    await page.tool('draw', 25, 'wispy'); for (const s of [-1, 1]) for (const [a, b] of [[440, 370], [505, 505], [570, 640]]) await page.stroke(line(800 + s * 130, a, 800 + s * 420, b, 12));
    await page.take('cat'); await page.close();
  },
  async lift() {
    const page = await stage('800x600', 'clear', { set: { hour: 16.4, facing: 335, flow: 10, cirrus: 0.02, reach: 7600 } });
    await page.tool('lift', 62); await page.stroke([[400, 440], [400, 440]], 0, 60);
    for (const [name, n] of [['lift-1', 10], ['lift-2', 60], ['lift-3', 110]]) { await page.go(n, 0.05); await page.take(name, { frames: 8 }); } await page.close();
  },
  async above() { const page = await stage('1600x900', 'fair', { set: { hour: 14 }, at: [0, 2700, 0], turn: [180, -22] }); await page.take('above', { frames: 20 }); await page.close(); },
  async storm() { const page = await stage('1600x900', 'storm', { set: { hour: 17.6 }, at: [-6000, 2600, -3000], turn: [30, 6] }); await page.take('storm', { frames: 24 }); await page.close(); },
  async dusk() { const page = await stage('1600x1000', 'towering', { set: { hour: 18.5, facing: 276, exposure: 0.2 }, turn: [0, 4] }); await page.take('dusk', { bare: false, frames: 24 }); await page.close(); },
};
for (const [name, go] of Object.entries(shots)) if (!want.length || want.includes(name)) await go();
setTimeout(() => process.exit(0), 50);
