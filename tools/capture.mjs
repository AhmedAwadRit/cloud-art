// Opens the simulator in headless Chrome on the real GPU, runs steps, saves screenshots.
//   node tools/capture.mjs --size 1536x960 --query "weather=fair" --wait 3 --out media/fair.jpg
//   node tools/capture.mjs --script steps.mjs      (default export: async ({ page }) => {})
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));

export async function open({ size = '1536x960', scale = 1, url }) {
  const [w, h] = size.split('x').map(Number);
  // Set CAPTURE_PORT to reuse a Chrome you already started with --remote-debugging-port.
  if (process.env.CAPTURE_PORT) {
    const at = `http://127.0.0.1:${process.env.CAPTURE_PORT}/json`;
    const tab = await (await fetch(at + '/new?about:blank', { method: 'PUT' })).json();
    return attach(tab, w, h, scale, url, () => fetch(`${at}/close/${tab.id}`));
  }
  const dir = mkdtempSync(join(tmpdir(), 'cloud-art-'));
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--enable-unsafe-webgpu', '--enable-features=WebGPU',
    '--force-high-performance-gpu', '--disable-gpu-watchdog', '--no-first-run', '--hide-scrollbars', `--window-size=${w},${h}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const ws = await new Promise((ok, no) => {
    let s = ''; proc.stderr.on('data', (d) => { s += d; const m = s.match(/DevTools listening on (ws:\S+)/); if (m) ok(m[1]); });
    setTimeout(() => no(new Error('Chrome did not start: ' + s.slice(-400))), 20000);
  });
  const port = new URL(ws).port;
  const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  return attach(target, w, h, scale, url, async () => {
    proc.kill(); await sleep(400);
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Chrome may still hold a lock */ }
  });
}

async function attach(target, w, h, scale, url, finish) {
  const sock = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => { sock.onopen = r; });
  let id = 0; const wait = new Map(), logs = [];
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { const p = wait.get(m.id); wait.delete(m.id); m.error ? p.no(new Error(m.error.message)) : p.ok(m.result); }
    else if (m.method === 'Runtime.consoleAPICalled') logs.push(`[${m.params.type}] ` + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    else if (m.method === 'Runtime.exceptionThrown') logs.push('[exception] ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
  };
  const send = (method, params = {}) => new Promise((ok, no) => { wait.set(++id, { ok, no }); sock.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: Number(scale), mobile: false });
  await send('Page.navigate', { url });
  const page = {
    logs, send, sleep,
    eval: async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    ready: async (ms = 25000) => {
      for (const t = Date.now(); Date.now() - t < ms; await sleep(200)) { const s = await page.eval('document.documentElement.dataset.state').catch(() => ''); if (s && s !== 'loading') return s; }
      return 'timeout';
    },
    shot: async (file) => {
      const jpg = /\.jpe?g$/.test(file);
      const r = await send('Page.captureScreenshot', { format: jpg ? 'jpeg' : 'png', ...(jpg && { quality: 88 }) });
      writeFileSync(file, Buffer.from(r.data, 'base64')); return file;
    },
    mouse: (type, x, y, o = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: o.button ?? 'left', buttons: o.buttons ?? (type === 'mouseReleased' ? 0 : 1), clickCount: 1, ...o }),
    stroke: async (pts, ms = 12, hold = 0) => {
      await page.mouse('mouseMoved', ...pts[0], { button: 'none', buttons: 0 }); await sleep(160);
      await page.mouse('mousePressed', ...pts[0]);
      for (const p of pts.slice(1)) { await page.mouse('mouseMoved', ...p); await sleep(ms); }
      if (hold) await sleep(hold);
      await page.mouse('mouseReleased', ...pts.at(-1));
    },
    key: (key) => send('Input.dispatchKeyEvent', { type: 'keyDown', key, text: key }).then(() => send('Input.dispatchKeyEvent', { type: 'keyUp', key })),
    close: async () => { sock.close(); await finish(); },
  };
  return page;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const base = arg('base', 'http://localhost:5173/sky/'), q = arg('query', '');
  const page = await open({ size: arg('size'), scale: arg('scale', 1), url: base + (q ? '?' + q : '') });
  try {
    const state = await page.ready();
    const script = arg('script');
    if (script) await (await import(pathToFileURL(resolve(script)).href)).default({ page });
    else { await sleep(Number(arg('wait', 3)) * 1000); if (arg('out')) await page.shot(arg('out')); }
    const info = await page.eval('window.cloudArt?.engine ? JSON.stringify({ frame: cloudArt.engine.frame, gpuMs: +cloudArt.engine.gpuMs.toFixed(2), passes: Object.fromEntries(Object.entries(cloudArt.engine.passMs).map(([k, v]) => [k, +v.toFixed(2)])), scale: cloudArt.scale, problems: cloudArt.engine.kit.problems.slice(0, 4) }) : ""');
    console.log(state, info); console.log(page.logs.slice(0, 40).join('\n'));
  } finally { await page.close(); }
}
