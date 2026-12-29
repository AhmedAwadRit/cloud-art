// Physically based sky after Bruneton (2008) and Hillaire (2020). Lengths in kilometres.
const RG = 6360.0; const RT = 6460.0;
// Rayleigh scattering per km, at the wavelengths of a screen's red, green and blue
// (about 630, 545 and 455 nm) rather than laser lines, which would turn the sky violet.
const RAY = vec3f(7.75e-3, 14.0e-3, 29.0e-3);
const OZONE = vec3f(0.650e-3, 1.881e-3, 0.085e-3);    // ozone absorption per km
const GROUND = vec3f(0.035, 0.052, 0.065);           // the sea, seen from above

struct Air { ray: vec3f, mie: f32, ext: vec3f };
fn airAt(h: f32) -> Air {
  var a: Air;
  a.ray = RAY * exp(-h / 8.0);
  let m = 3.996e-3 * F.env.w * exp(-h / 1.2);
  a.mie = m;
  a.ext = a.ray + m / 0.9 + OZONE * max(0.0, 1.0 - abs(h - 25.0) / 15.0);
  return a;
}
fn raySphere(r: f32, mu: f32, R: f32) -> f32 {        // distance to sphere R from radius r, or -1
  let d = r * r * (mu * mu - 1.0) + R * R;
  if (d < 0.0) { return -1.0; }
  let s = sqrt(d);
  let a = -r * mu - s; let b = -r * mu + s;
  if (a > 0.0) { return a; }
  return b;
}
fn hitsGround(r: f32, mu: f32) -> bool { return mu < 0.0 && r * r * (mu * mu - 1.0) + RG * RG >= 0.0; }
fn transUV(r: f32, mu: f32) -> vec2f {
  let H = sqrt(RT * RT - RG * RG); let rho = sqrt(max(0.0, r * r - RG * RG));
  let d = max(0.0, -r * mu + sqrt(max(0.0, r * r * (mu * mu - 1.0) + RT * RT)));
  let dmin = RT - r; let dmax = rho + H;
  return vec2f((d - dmin) / (dmax - dmin), rho / H);
}
fn rayleighPhase(mu: f32) -> f32 { return 3.0 / (16.0 * PI) * (1.0 + mu * mu); }
fn miePhase(mu: f32) -> f32 {                         // Cornette-Shanks haze
  let g = 0.80; let k = 3.0 / (8.0 * PI) * (1.0 - g * g) / (2.0 + g * g);
  return k * (1.0 + mu * mu) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
}
