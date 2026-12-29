// Lets the reader move the title picture through the day. Each stop is a real capture; between
// stops the two nearest are blended, and the page takes its colours from the same place.
const $ = (id) => document.getElementById(id), root = document.documentElement.style;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const stops = await (await fetch('media/title.json')).json();
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const css = (c) => `rgb(${c.map(Math.round).join(' ')})`;
const linear = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const light = (c) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);

for (const s of stops) {
  s.land = hex(s.land); s.lit = hex(s.lit);
  // Clouds are nearly black at dusk. Keep links and buttons readable by adding light.
  while (light(s.lit) < 0.42) s.lit = mix(s.lit, [255, 255, 255], 0.08);
  // The sea is too pale to read on by day, so the page is the same water further down.
  while (light(s.land) > 0.045) s.land = s.land.map((v) => v * 0.95);
}
root.setProperty('--strip', `linear-gradient(90deg, ${stops.map((s) => s.sky).join(', ')})`);
root.setProperty('--high', `linear-gradient(90deg, ${stops.map((s) => s.high).join(', ')})`);

const first = $('title').querySelector('img'), start = stops.findIndex((s) => first.src.includes(s.file));
stops[start].img = first;
const load = (i) => {
  const s = stops[i]; if (s.img) return s.img.decode();
  s.img = Object.assign(new Image(), { src: `media/${s.file}.jpg`, alt: '' });
  return s.img.decode();
};

function show(at) {
  const i = Math.min(stops.length - 2, Math.floor(at)), t = at - i, a = stops[i], b = stops[i + 1];
  if (!a.img?.complete || !b.img?.complete) { load(i).then(() => load(i + 1)).then(() => { if (+$('hour').value === at) show(at); }); }
  else {
    for (const s of stops) if (s.img && s !== a && s !== b) s.img.style.opacity = 0;
    for (const [s, o, z] of [[a, 1, 0], [b, t, 1]]) { if (!s.img.parentNode) $('title').append(s.img); s.img.style.opacity = o; s.img.style.zIndex = z; }
  }
  root.setProperty('--land', css(mix(a.land, b.land, t))); root.setProperty('--lit', css(mix(a.lit, b.lit, t)));
  const h = a.hour + (b.hour - a.hour) * t, m = Math.round(h * 60), text = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const now = $('now'), x = at / (stops.length - 1);
  now.style.left = x * 100 + '%'; now.firstElementChild.textContent = text; $('hour').setAttribute('aria-valuetext', text);
  now.classList.toggle('left', x < 0.05); now.classList.toggle('right', x > 0.95);
}

let touched = false;
$('hour').addEventListener('input', (e) => { touched = true; show(Number(e.target.value)); });
$('hour').addEventListener('pointerdown', () => { touched = true; });
$('hour').max = stops.length - 1; $('hour').value = start; show(start);

// Once, on arrival, let the afternoon run into evening so it is clear that the hour moves.
await Promise.all([start - 2, start - 1, start, start + 1].map(load));
if (!still && !touched && scrollY < 80) {
  const from = start - 2, t0 = performance.now(), length = 2600;
  const run = (now) => {
    if (touched) return;
    const p = Math.min(1, (now - t0) / length), at = from + (start - from) * (1 - (1 - p) ** 3);
    $('hour').value = at; show(p === 1 ? start : at); if (p < 1) requestAnimationFrame(run);
  };
  requestAnimationFrame(run);
}
for (let i = 0; i < stops.length; i++) await load(i);
