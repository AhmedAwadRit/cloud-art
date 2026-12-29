// Takes the pictures on the progress page, using the real simulator and a real mouse.
//   npm start                          (in one terminal)
//   node tools/media.mjs               (in another; or name some: node tools/media.mjs title cat)
import { writeFileSync } from 'node:fs';
import { open } from './capture.mjs';
import { write, width } from './write.mjs';

const BASE = process.env.BASE ?? 'http://localhost:5173/sky/', want = process.argv.slice(2);
const arc = (cx, cy, rx, ry, from, to, n = 24) => Array.from({ length: n + 1 }, (_, i) => { const a = (from + (to - from) * i / n) * Math.PI / 180; return [cx + rx * Math.cos(a), cy - ry * Math.sin(a)]; });
const line = (x0, y0, x1, y1, n = 16) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]);

async function stage(size, weather, state = {}, seed = 3) {
  const page = await open({ size, url: BASE + '?scale=0.5&dpr=1' });
  const ok = await page.ready(); if (ok !== 'ready') throw new Error(ok + '\n' + page.logs.join('\n'));
  page.set = (o) => page.eval(`(() => { const a = cloudArt; Object.assign(a.state, ${JSON.stringify(o)}); a.eased = {}; a.updateDay(); a.engine.fullLight = 4; a.ui.sync(); })()`);
  page.tool = (tool, px, brush = 'puffy') => page.eval(`Object.assign(cloudArt.state, ${JSON.stringify({ tool, size: px, brush })}); cloudArt.ui.sync()`);
  page.take = async (name, { bare = true, settle = 1100 } = {}) => {
    await page.eval(`document.documentElement.classList.toggle('bare', ${bare}); document.getElementById('ring').style.display = 'none'; cloudArt.scale = 1; cloudArt.layout()`);
    await page.sleep(settle); await page.shot(`media/${name}.jpg`); console.log('media/' + name + '.jpg');
  };
  await page.eval(`(() => { const a = cloudArt; a.fixedScale = true; a.applyWeather('${weather}', { instant: true }); Object.assign(a.state, ${JSON.stringify({ windX: 0, windZ: 0, flow: 1, hold: 1, ...state })});
    a.patternSeed = ${seed}; a.applyPattern(); a.engine.morph(0.05); a.eased = {}; a.updateDay(); document.documentElement.classList.add('bare'); a.layout(); a.ui.sync(); })()`);
  await page.sleep(600);
  return page;
}

const shots = {
  // The words, and then the same sky at eight hours. Also samples the colours the page is lit with.
  async title() {
    const page = await stage('1920x1080', 'fair', { hour: 17, facing: 278, cover: 0.4, cirrus: 0.05 }, 12.3), h = 158, gap = 0.56;
    await page.tool('draw', 36); await write(page, 'Cloud art', { x: (1920 - width('Cloud art', h, gap)) / 2, y: 560, height: h, gap, ms: 6, step: 18 });
    const hours = [[7, 0], [11.5, -0.15], [16.2, -0.1], [17.6, -0.1], [18.15, 0], [18.5, 0], [18.85, 0.2], [21.6, 0.3]], light = [];
    for (const [hour, exposure] of hours) {
      const name = 'title-' + String(Math.floor(hour)).padStart(2, '0') + String(Math.round(hour % 1 * 60)).padStart(2, '0');
      await page.set({ hour, exposure }); await page.take(name);
      light.push(await page.eval(`(async () => { const i = await createImageBitmap(await (await fetch('/media/${name}.jpg')).blob()), c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0);
        const px = (x, y, w, h) => { const d = c.getImageData(x, y, w, h).data, o = []; for (let k = 0; k < d.length; k += 28) o.push([d[k], d[k + 1], d[k + 2]]); return o.sort((a, b) => a[1] - b[1]); };
        const at = (o, q) => '#' + o[Math.floor(q * (o.length - 1))].map((v) => v.toString(16).padStart(2, '0')).join('');
        return { hour: ${hour}, file: '${name}', land: at(px(0, 1050, 220, 28), 0.5), sky: at(px(700, 620, 700, 40), 0.35), high: at(px(300, 60, 1300, 60), 0.5), lit: at(px(130, 290, 1650, 260), 0.93) }; })()`));
    }
    writeFileSync('media/title.json', JSON.stringify(light, null, 1)); await page.close();
  },
  async punch() {
    const page = await stage('1600x900', 'mackerel', { hour: 16.8, facing: 335, cover: 0.62 });
    await page.tool('punch', 120); await page.stroke([[560, 240], [561, 240]], 12, 500);
    await page.tool('punch', 72); await page.stroke([[1090, 330], [1091, 330]], 12, 350); await page.take('punch'); await page.close();
  },
  async pull() {
    const page = await stage('1600x900', 'towering', { hour: 17.7, facing: 300 }, 3);
    await page.tool('pull', 78); await page.stroke(line(985, 500, 790, 330, 18), 18); await page.stroke(line(1035, 480, 1290, 350, 20), 18); await page.tool('comb', 95); await page.stroke(line(820, 350, 640, 240, 16), 16); await page.take('pull'); await page.close();
  },
  async cat() {
    const page = await stage('1600x900', 'clear', { hour: 16.6, facing: 330, cirrus: 0.02 });
    await page.tool('draw', 40); await page.stroke(arc(800, 460, 250, 215, 128, 412, 34), 16);
    await page.stroke([...line(655, 290, 610, 130, 10), ...line(610, 130, 745, 235, 10)], 16); await page.stroke([...line(945, 290, 990, 130, 10), ...line(990, 130, 855, 235, 10)], 16);
    await page.tool('draw', 34, 'storm'); await page.stroke(line(705, 415, 706, 425, 3), 60, 260); await page.stroke(line(895, 415, 894, 425, 3), 60, 260);
    await page.tool('draw', 24, 'layer'); await page.stroke(arc(765, 520, 38, 34, 180, 350, 8), 24); await page.stroke(arc(836, 520, 38, 34, 190, 360, 8), 24);
    await page.tool('draw', 22, 'wispy'); for (const s of [-1, 1]) for (const [a, b] of [[455, 420], [500, 505], [545, 590]]) await page.stroke(line(800 + s * 130, a, 800 + s * 420, b, 12), 14);
    await page.take('cat'); await page.close();
  },
  async lift() {
    const page = await stage('800x600', 'clear', { hour: 16.4, facing: 335, flow: 10, cirrus: 0.02 });
    await page.tool('lift', 62); await page.eval('cloudArt.scale = 1; cloudArt.layout()');
    const go = page.stroke([[400, 480], [401, 480]], 12, 5200); await page.sleep(4700); await page.take('lift-1', { settle: 60 }); await go;
    await page.sleep(900); await page.take('lift-2', { settle: 60 }); await page.sleep(2600); await page.take('lift-3', { settle: 60 }); await page.close();
  },
  async storm() { const page = await stage('1600x900', 'storm', { hour: 17.2, facing: 320, flow: 6 }, 5); await page.take('storm', { settle: 2200 }); await page.close(); },
  async dusk() { const page = await stage('1600x1000', 'towering', { hour: 18.6, facing: 276 }, 9); await page.eval(`document.documentElement.classList.remove('bare')`); await page.sleep(500); await page.take('dusk', { bare: false }); await page.close(); },
};
for (const [name, go] of Object.entries(shots)) if (!want.length || want.includes(name)) await go();
