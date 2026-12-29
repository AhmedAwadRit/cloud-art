// Each weather is a column of air plus a pattern of cloud, not a picture.
// ice: how readily the droplets freeze when disturbed. They stay liquid well below 0 C until then.
export const WEATHER = {
  clear: {
    name: 'Clear', air: { rhCloud: 0.42, cloudStability: 0.0045, inversionBase: 2500 },
    seed: { kind: 0, amount: 0, base: 1300, top: 3000, size: 1920, height: 1250, wisp: 0, thickness: 400, layer: 0 },
    set: { convection: 0, rain: 0, far: 0, cirrus: 0.06, droplet: 14, water: 0.45, haze: 0.8, ice: 0 },
  },
  fair: {
    name: 'Fair', air: { rhCloud: 0.66, cloudStability: 0.0036, inversionBase: 3200 },
    seed: { kind: 1, amount: 0.5, base: 1300, top: 3000, size: 1920, height: 1250, wisp: 0, thickness: 400, layer: 0 },
    set: { convection: 0.5, rain: 0, far: 0.62, cirrus: 0.12, droplet: 14, water: 0.45, haze: 0.9, ice: 0 },
  },
  towering: {
    name: 'Towering', air: { rhCloud: 0.78, cloudStability: 0.0029, inversionBase: 5200 },
    seed: { kind: 1, amount: 0.55, base: 1150, top: 5000, size: 3840, height: 3300, wisp: 0, thickness: 400, layer: 0 },
    set: { convection: 0.8, rain: 0.1, far: 0.72, cirrus: 0.1, droplet: 16, water: 0.55, haze: 1.1, ice: 0 },
  },
  mackerel: {
    name: 'Mackerel', air: { rhCloud: 0.7, cloudStability: 0.0042, inversionBase: 4900 },
    seed: { kind: 2, amount: 0.42, base: 4350, top: 5000, size: 3200, height: 400, wisp: 0.06, thickness: 430, layer: 0 },
    set: { convection: 0, rain: 0, far: 0.85, cirrus: 0.1, droplet: 12, water: 0.3, haze: 0.8, ice: 1 },
  },
  wispy: {
    name: 'Wispy', air: { rhCloud: 0.45, cloudStability: 0.0045 },
    seed: { kind: 0, amount: 0, base: 1300, top: 3000, size: 1920, height: 1250, wisp: 1, thickness: 400, layer: 0 },
    set: { convection: 0, rain: 0, far: 0, cirrus: 0.95, droplet: 12, water: 0.4, haze: 0.7, ice: 0 },
  },
  overcast: {
    name: 'Overcast', air: { rhCloud: 0.74, cloudStability: 0.0042, inversionBase: 4900 },
    seed: { kind: 2, amount: 0.95, base: 3900, top: 5000, size: 6400, height: 700, wisp: 0.08, thickness: 800, layer: 0 },
    set: { convection: 0, rain: 0, far: 1, cirrus: 0, droplet: 16, water: 0.35, haze: 1.5, ice: 0.7 },
  },
  storm: {
    name: 'Storm', air: { rhCloud: 0.88, cloudStability: 0.0026, inversionBase: 7000 },
    seed: { kind: 3, amount: 0.55, base: 1000, top: 7500, size: 3840, height: 2100, wisp: 0, thickness: 500, layer: 0 },
    set: { convection: 1, rain: 1, far: 0.9, cirrus: 0.2, droplet: 22, water: 0.7, haze: 1.9, ice: 0 },
  },
};

export const BRUSHES = {
  puffy: { name: 'Puffy', wisp: 0.0, water: 1.35, lumps: 1.0, warmth: 0.05 },
  layer: { name: 'Soft', wisp: 0.42, water: 0.75, lumps: 0.55, warmth: 0 },
  wispy: { name: 'Wispy', wisp: 1.0, water: 0.95, lumps: 0.5, warmth: 0 },
  storm: { name: 'Heavy', wisp: 0.05, water: 2.4, lumps: 1.0, warmth: 0 },
};
