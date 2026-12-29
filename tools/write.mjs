// Writes words in the sky with the real brush, for the title picture on the progress page.
// Each letter is a list of strokes; y is up, 1 is the height of a small letter.
const arc = (cx, cy, rx, ry, from, to, n = 14) => Array.from({ length: n + 1 }, (_, i) => { const a = (from + (to - from) * i / n) * Math.PI / 180; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
const line = (...p) => p;
const LETTERS = {
  C: { w: 1.25, s: [arc(0.72, 0.82, 0.72, 0.84, 48, 312, 20)] },
  l: { w: 0.2, s: [line([0.1, 1.7], [0.1, 0])] },
  o: { w: 1.0, s: [arc(0.5, 0.5, 0.5, 0.5, 90, 460, 20)] },
  u: { w: 0.95, s: [[[0, 1], ...arc(0.44, 0.44, 0.44, 0.44, 180, 330, 10), [0.88, 0.5], [0.88, 1]], line([0.9, 0.9], [0.9, 0])] },
  d: { w: 1.0, s: [arc(0.48, 0.5, 0.48, 0.5, 20, 340, 18), line([0.96, 1.7], [0.96, 0])] },
  a: { w: 1.0, s: [arc(0.48, 0.5, 0.48, 0.5, 20, 340, 18), line([0.96, 1.02], [0.96, 0])] },
  r: { w: 0.62, s: [line([0.06, 1], [0.06, 0]), arc(0.5, 0.5, 0.44, 0.46, 170, 62, 8)] },
  t: { w: 0.7, s: [[[0.3, 1.5], [0.3, 0.32], ...arc(0.56, 0.3, 0.26, 0.28, 190, 290, 6)], line([0, 1], [0.72, 1])] },
  ' ': { w: 0.45, s: [] },
};
const dense = (pts, step) => pts.flatMap((p, i) => { if (!i) return [p]; const q = pts[i - 1], n = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / step)); return Array.from({ length: n }, (_, k) => [q[0] + (p[0] - q[0]) * (k + 1) / n, q[1] + (p[1] - q[1]) * (k + 1) / n]); });

export async function write(page, text, { x, y, height, gap = 0.5, ms = 10, step = 14, coats = 2 }) {
  let at = x;
  for (const ch of text) {
    const g = LETTERS[ch];
    for (let coat = 0; coat < coats; coat++) for (const s of g.s) await page.stroke(dense(s.map(([u, v]) => [at + u * height, y - v * height]), step), ms);
    at += (g.w + (ch === ' ' ? 0 : gap)) * height;
  }
}
export const width = (text, height, gap = 0.5) => [...text].reduce((w, c) => w + (LETTERS[c].w + (c === ' ' ? 0 : gap)) * height, -gap * height);
