// Pure physics used on the CPU side and mirrored in the shaders.
// Mixing ratios are in grams of water per kilogram of air. Everything else is SI.

export const G = 9.81;
export const CP = 1004.7;    // heat capacity of dry air, J/(kg K)
export const RD = 287.05;    // gas constant of dry air
export const RV = 461.5;     // gas constant of water vapour
export const LV = 2.5e6;     // latent heat of vaporisation, J/kg
export const P0 = 100000;    // reference pressure, Pa

const RAD = Math.PI / 180;

/** Bolton (1980) saturation vapour pressure, turned into g/kg. */
export function saturationMixingRatio(T, p) {
  const es = 611.2 * Math.exp((17.67 * (T - 273.15)) / (T - 29.65));
  return (1000 * 0.622 * es) / Math.max(p - es, 1);
}

/** Height at which air lifted from the surface starts to condense. */
export function liftingCondensationLevel(T, dewPoint) {
  return 125 * (T - dewPoint);
}

/**
 * A 1D column of air in hydrostatic balance: a well-mixed layer near the ground,
 * a conditionally unstable cloud layer, then an inversion that caps the clouds.
 */
export function buildProfile({
  levels, cell, base = 500, surfaceT = 295, mixedTop = 1000,
  cloudStability = 0.0032, inversionBase = 4500, inversionStability = 0.012,
  rhSurface = 0.72, rhCloud = 0.72, rhTop = 0.3,
}) {
  const theta = (z) => surfaceT
    + Math.min(z, mixedTop) * 0.0002
    + Math.max(0, Math.min(z, inversionBase) - mixedTop) * cloudStability
    + Math.max(0, z - inversionBase) * inversionStability;

  let exner = 1, z = 0, prevTheta = theta(0);
  // March from the ground to the first cell centre in small steps.
  const first = base + cell / 2, n = 50;
  for (let i = 0; i < n; i++) {
    const z1 = z + first / n, th = theta(z1);
    exner -= ((first / n) * G) / (CP * 0.5 * (th + prevTheta));
    z = z1; prevTheta = th;
  }
  const out = [];
  for (let k = 0; k < levels; k++) {
    if (k > 0) {
      const th = theta(z + cell);
      exner -= (cell * G) / (CP * 0.5 * (th + prevTheta));
      z += cell; prevTheta = th;
    }
    const pressure = P0 * Math.pow(exner, CP / RD);
    const qs = saturationMixingRatio(prevTheta * exner, pressure);
    const rh = z < mixedTop
      ? rhSurface + (rhCloud - rhSurface) * (z / mixedTop)
      : z < inversionBase ? rhCloud
        : rhCloud + (rhTop - rhCloud) * Math.min(1, (z - inversionBase) / 600);
    out.push({ z, theta: prevTheta, exner, pressure, qv: qs * rh, qs });
  }
  return out;
}

/** One saturation adjustment: vapour becomes droplets (or back), heating or cooling the air. */
export function condense({ theta, qv, qc }, exner, pressure) {
  const T = theta * exner;
  const qs = saturationMixingRatio(T, pressure);
  let dq = (qv - qs) / (1 + (LV * LV * qs / 1000) / (CP * RV * T * T));
  dq = Math.max(dq, -qc);
  return { theta: theta + (LV / (CP * exner)) * (dq / 1000), qv: qv - dq, qc: qc + dq };
}

/** Sun elevation and compass azimuth in degrees, from solar time, day of year and latitude. */
export function sunPosition({ hour, day = 100, latitude = 36 }) {
  const dec = 23.44 * RAD * Math.sin((2 * Math.PI * (284 + day)) / 365);
  const H = (hour - 12) * 15 * RAD, lat = latitude * RAD;
  const sinE = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H);
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat));
  return {
    elevation: Math.asin(Math.max(-1, Math.min(1, sinE))) / RAD,
    azimuth: ((az / RAD + 180) % 360 + 360) % 360,
  };
}

/**
 * Jendersie & d'Eon (2023): a fit of Mie scattering for water droplets of
 * diameter d (5 to 50 microns), as a blend of Henyey-Greenstein and Draine.
 */
export function phaseParams(d) {
  return {
    gHG: Math.exp(-0.0990567 / (d - 1.67154)),
    gD: Math.exp(-2.20679 / (d + 3.91029) - 0.428934),
    alpha: Math.exp(3.62489 - 8.29288 / (d + 5.52825)),
    wD: Math.exp(-0.599085 / (d - 0.641583) - 0.665888),
  };
}

export function hgDraine(mu, { gHG, gD, alpha, wD }) {
  const draine = (g, a) => ((1 - g * g) * (1 + a * mu * mu))
    / (4 * Math.PI * (1 + (a * (1 + 2 * g * g)) / 3) * Math.pow(1 + g * g - 2 * g * mu, 1.5));
  return (1 - wD) * draine(gHG, 0) + wD * draine(gD, alpha);
}

/**
 * Displacement field of the pull brush: the curl of a Gaussian vector potential,
 * so it carries the centre along with the hand and flows back around the sides.
 */
export function brushFlow([x, y, z], [vx, vy, vz], R) {
  const r2 = x * x + y * y + z * z, k = 1 / (2 * R * R);
  const f = Math.exp(-r2 * k), a = 1 - r2 * k, b = (x * vx + y * vy + z * vz) * k;
  return [f * (vx * a + x * b), f * (vy * a + y * b), f * (vz * a + z * b)];
}

/** Where cloud at radius r came from after a hole of squared radius h2 opened. -1 means empty. */
export function punchSource(r, h2) {
  const s = r * r - h2;
  return s > 0 ? Math.sqrt(s) : -1;
}

/** Extinction per metre for lwc grams of water per cubic metre in droplets of radius r microns. */
export function extinction(lwc, r) {
  return (1.5 * lwc * 1e-3) / (1000 * r * 1e-6);
}
