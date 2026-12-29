import test from 'node:test';
import assert from 'node:assert/strict';
import {
  saturationMixingRatio, buildProfile, liftingCondensationLevel, sunPosition,
  phaseParams, hgDraine, brushFlow, punchSource, extinction, condense, G, CP,
} from '../sky/src/physics.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`);

test('saturation mixing ratio matches published values', () => {
  near(saturationMixingRatio(273.15, 100000), 3.84, 0.05, '0 °C');
  near(saturationMixingRatio(293.15, 100000), 14.9, 0.2, '20 °C');
  near(saturationMixingRatio(303.15, 100000), 27.6, 0.5, '30 °C');
});

test('the base atmosphere is in hydrostatic balance', () => {
  const p = buildProfile({ levels: 72, cell: 80, base: 500, surfaceT: 293, rhSurface: 0.7 });
  for (let i = 1; i < p.length; i++) {
    // d(Exner)/dz = -g / (cp * theta)
    const th = 0.5 * (p[i].theta + p[i - 1].theta);
    near((p[i].exner - p[i - 1].exner) / 80, -G / (CP * th), 1e-7);
    assert.ok(p[i].pressure < p[i - 1].pressure);
  }
  // Barometric formula with a 1000 hPa surface: 1000 * exp(-540 / 8600).
  near(p[0].pressure, 93900, 200, 'pressure near 540 m');
});

test('potential temperature never falls with height, so still air stays still', () => {
  const p = buildProfile({ levels: 72, cell: 80, base: 500 });
  for (let i = 1; i < p.length; i++) assert.ok(p[i].theta >= p[i - 1].theta - 1e-9);
});

test('cloud base follows the 125 m per degree rule', () => {
  near(liftingCondensationLevel(298.15, 288.15), 1250, 40);
});

test('condensing conserves water and moist energy, and lands on saturation', () => {
  const exner = 0.92, pressure = 1e5 * Math.pow(exner, CP / 287.05);
  const a = { theta: 300, qv: 7, qc: 0 };
  const b = condense(a, exner, pressure);
  near(b.qv + b.qc, 7, 1e-9, 'water');
  near(CP * exner * b.theta + 2.5e6 * b.qv / 1000, CP * exner * a.theta + 2.5e6 * a.qv / 1000, 1e-6, 'energy');
  assert.ok(b.qc > 0);
  near(b.qv, saturationMixingRatio(b.theta * exner, pressure), 0.08, 'saturated');
  const dry = condense({ theta: 300, qv: 2, qc: 0.1 }, exner, pressure);
  near(dry.qc, 0, 1e-12, 'evaporates fully in dry air');
});

test('sun position: equinox noon, solstice noon and sunrise due east', () => {
  const noon = sunPosition({ hour: 12, day: 81, latitude: 36 });
  near(noon.elevation, 54, 0.6); near(noon.azimuth, 180, 0.5);
  near(sunPosition({ hour: 12, day: 172, latitude: 36 }).elevation, 77.4, 0.6);
  const rise = sunPosition({ hour: 6, day: 81, latitude: 36 });
  near(rise.elevation, 0, 0.6); near(rise.azimuth, 90, 0.6);
  assert.ok(sunPosition({ hour: 0, day: 81, latitude: 36 }).elevation < -40);
});

test('droplet phase function integrates to one for every droplet size', () => {
  for (const d of [6, 10, 20, 40]) {
    const p = phaseParams(d);
    // mu = 1 - 2 s^4 packs samples into the razor-sharp forward peak.
    let sum = 0; const n = 200000;
    for (let i = 0; i < n; i++) { const s = (i + 0.5) / n; sum += hgDraine(1 - 2 * s ** 4, p) * 8 * s ** 3 / n; }
    near(sum * 2 * Math.PI, 1, 0.01, `d=${d}`);
    assert.ok(hgDraine(1, p) > 50 * hgDraine(0, p), 'strong forward peak');
  }
});

test('the pull brush moves its centre by exactly the drag and creates no divergence', () => {
  const V = [120, -40, 0], R = 400, h = 0.5;
  const c = brushFlow([0, 0, 0], V, R);
  V.forEach((v, i) => near(c[i], v, 1e-9));
  for (const p of [[100, 50, -30], [-300, 220, 90], [500, -100, 250]]) {
    let div = 0;
    for (let k = 0; k < 3; k++) {
      const a = [...p], b = [...p]; a[k] += h; b[k] -= h;
      div += (brushFlow(a, V, R)[k] - brushFlow(b, V, R)[k]) / (2 * h);
    }
    near(div, 0, 1e-6);
  }
});

test('punching pushes cloud aside without destroying area', () => {
  // Ring r1..r2 maps back to a source ring of the same area.
  const h2 = 300 * 300, a = punchSource(400, h2), b = punchSource(500, h2);
  near(b * b - a * a, 500 * 500 - 400 * 400, 1e-6);
  assert.equal(punchSource(200, h2), -1);
});

test('extinction of a fair-weather cumulus is tens of metres of visibility', () => {
  // 0.5 g/m3 of 10 micron droplets -> about 0.075 per metre.
  near(extinction(0.5, 10), 0.075, 1e-6);
});
