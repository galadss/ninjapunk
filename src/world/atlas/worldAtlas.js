import { CONFIG } from '../../config.js';
const S = CONFIG.worldScale;
import { hash2, hashFloat, mulberry32 } from '../../core/prng.js';
import { cityName } from './cityNames.js';

// Atlas de cidades: Voronoi/Worley com domain warping divide o mapa infinito em
// regiões de cidades inteiras. Cada célula = uma cidade com nome, arquétipo, paleta
// neon e regras urbanas próprias. borderDist = distância (m) até a fronteira.

const NEON = {
  cyan: [0.0, 0.85, 1.0],
  magenta: [1.0, 0.08, 0.75],
  amber: [1.0, 0.55, 0.05],
  violet: [0.55, 0.2, 1.0],
  toxic: [0.35, 1.0, 0.15],
  red: [1.0, 0.08, 0.12],
  ice: [0.55, 0.9, 1.0],
};
export const NEON_COLORS = NEON;

const PALETTES = {
  metropolis: [[NEON.cyan, NEON.magenta, NEON.amber], [NEON.cyan, NEON.ice, NEON.magenta], [NEON.magenta, NEON.violet, NEON.cyan]],
  favela: [[NEON.magenta, NEON.amber, NEON.toxic], [NEON.amber, NEON.red, NEON.cyan], [NEON.toxic, NEON.magenta, NEON.amber]],
  citadel: [[NEON.ice, NEON.cyan, NEON.violet], [NEON.amber, NEON.ice, NEON.magenta], [NEON.violet, NEON.cyan, NEON.amber]],
  industrial: [[NEON.amber, NEON.red, NEON.cyan], [NEON.amber, NEON.toxic, NEON.amber], [NEON.red, NEON.amber, NEON.ice]],
};

export const ARCHETYPES = ['metropolis', 'favela', 'citadel', 'industrial'];
export const ARCHETYPE_NAMES = {
  metropolis: 'Metrópole Comercial',
  favela: 'Megafavela Cibernética',
  citadel: 'Cidadela Radial',
  industrial: 'Complexo Industrial',
};
const BORDER_TYPES = ['highway', 'energy', 'wall'];
export const BORDER_NAMES = {
  highway: 'autoestrada elevada',
  energy: 'canal de energia',
  wall: 'muralha com portões',
};

function rulesFor(archetype, rng) {
  // valores em "metros de projeto"; scaleRules() multiplica tudo que é traçado/massa por S
  switch (archetype) {
    case 'metropolis':
      return scaleRules({
        roadSpacing: rng.range(70, 95), skew: rng.range(1.15, 1.9), hw: rng.range(5, 6.5),
        lotSpacing: 13, lotW: [16, 34], lotD: [14, 28], maxPiece: rng.range(16, 22), alley: [1.6, 2.6],
        height: [26, rng.range(120, 190)], setback: 2.5, aerialMax: 2, plazaChance: 0.12, neon: 1.0,
      });
    case 'favela':
      return scaleRules({
        cell: rng.range(14, 18), hw: 3.0, alleyHw: 1.0,
        lotSpacing: 5, lotW: [8, 16], lotD: [7, 14], maxPiece: 9, alley: [1.2, 1.8],
        height: [6, rng.range(26, 36)], setback: 0.2, aerialMax: 4, plazaChance: 0.04, neon: 0.8,
      });
    case 'citadel':
      return scaleRules({
        ringSpacing: rng.range(62, 78), hw: 5.5, core: 52,
        lotSpacing: 12, lotW: [14, 26], lotD: [12, 22], maxPiece: 18, alley: [2, 3],
        height: [22, rng.range(90, 130)], setback: 3, aerialMax: 2, plazaChance: 0.08, neon: 0.9,
      });
    default:
      return scaleRules({
        nodeSpacing: rng.range(95, 125), hw: 5,
        lotSpacing: 20, lotW: [20, 44], lotD: [16, 32], maxPiece: 40, alley: [3, 5],
        height: [8, 18], setback: 4, aerialMax: 3, yardChance: 0.35, plazaChance: 0, neon: 0.6,
      });
  }
}

const SCALED = ['roadSpacing', 'hw', 'lotSpacing', 'lotW', 'lotD', 'maxPiece', 'alley', 'height', 'setback', 'cell', 'alleyHw', 'ringSpacing', 'core', 'nodeSpacing'];
function scaleRules(r) {
  for (const k of SCALED) {
    if (r[k] === undefined) continue;
    r[k] = Array.isArray(r[k]) ? r[k].map((v) => v * S) : r[k] * S;
  }
  // largura das ruas e calçadas segue a escala das ruas (?street=), o resto segue a dos prédios
  const ws = CONFIG.streetScale / S;
  for (const k of ['hw', 'alleyHw', 'setback']) if (r[k] !== undefined) r[k] *= ws;
  // becos entre prédios e entre lotes: multiplicador extra (?gap=)
  r.alley = r.alley.map((v) => v * CONFIG.gapScale);
  return r;
}

export class WorldAtlas {
  constructor(world) {
    this.world = world;
    this.seed = world.seed;
    this.S = CONFIG.citySize;
    this.cities = new Map();
  }

  feature(i, j) {
    const S = this.S;
    return {
      x: (i + 0.15 + 0.7 * hashFloat(i, j, this.seed ^ 0x1234)) * S,
      z: (j + 0.15 + 0.7 * hashFloat(i, j, this.seed ^ 0x9876)) * S,
    };
  }

  city(i, j) {
    const key = `${i},${j}`;
    let c = this.cities.get(key);
    if (c) return c;
    const rng = mulberry32((this.seed + hash2(i, j) + 77) >>> 0);
    const archetype = ARCHETYPES[Math.floor(rng.next() * 4)];
    const palette = rng.pick(PALETTES[archetype]);
    const f = this.feature(i, j);
    c = {
      key,
      id: hash2(i, j) ^ this.seed,
      i,
      j,
      name: cityName(rng),
      archetype,
      archetypeName: ARCHETYPE_NAMES[archetype],
      palette,
      fogTint: palette[0].map((v) => v * 0.012), // a neblina pega a cor do neon da cidade
      center: f,
      rot: rng.next() * Math.PI,
      offset: rng.next() * 1000,
      rules: rulesFor(archetype, rng),
    };
    this.cities.set(key, c);
    if (this.cities.size > 512) this.cities.delete(this.cities.keys().next().value);
    return c;
  }

  // Centro da cidade no espaço do mundo (inverte o domain warping por ponto fixo).
  worldCenter(city) {
    if (city.worldCenter) return city.worldCenter;
    const f = city.center;
    let x = f.x;
    let z = f.z;
    for (let k = 0; k < 12; k++) {
      const q = this.warp(x, z);
      x += f.x - q.x;
      z += f.z - q.z;
    }
    city.worldCenter = { x, z };
    return city.worldCenter;
  }

  warp(x, z) {
    const n1 = this.world.nWarpA;
    const n2 = this.world.nWarpB;
    return {
      x: x + 120 * S * n1(x / (520 * S), z / (520 * S)) + 30 * S * n1(x / (140 * S), z / (140 * S)),
      z: z + 120 * S * n2(x / (520 * S), z / (520 * S)) + 30 * S * n2(x / (140 * S), z / (140 * S)),
    };
  }

  // Retorna a cidade dona do ponto, a vizinha mais próxima e a distância até a fronteira.
  sample(x, z) {
    const q = this.warp(x, z);
    const S = this.S;
    const ci = Math.floor(q.x / S);
    const cj = Math.floor(q.z / S);
    let b1 = Infinity, b2 = Infinity, i1 = 0, j1 = 0, i2 = 0, j2 = 0;
    let f1 = null, f2 = null;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const f = this.feature(ci + di, cj + dj);
        const d = (f.x - q.x) ** 2 + (f.z - q.z) ** 2;
        if (d < b1) {
          b2 = b1; i2 = i1; j2 = j1; f2 = f1;
          b1 = d; i1 = ci + di; j1 = cj + dj; f1 = f;
        } else if (d < b2) {
          b2 = d; i2 = ci + di; j2 = cj + dj; f2 = f;
        }
      }
    }
    const sep = Math.hypot(f1.x - f2.x, f1.z - f2.z);
    const borderDist = (b2 - b1) / (2 * sep);
    const city = this.city(i1, j1);
    const other = this.city(i2, j2);
    return {
      city,
      other,
      borderDist,
      borderFactor: Math.min(1, borderDist / (CONFIG.borderWidth * 3)),
      borderType: this.borderType(city, other),
      // direção da fronteira (tangente) no espaço deformado
      bnx: (f2.x - f1.x) / sep,
      bnz: (f2.z - f1.z) / sep,
      qx: q.x,
      qz: q.z,
    };
  }

  borderType(a, b) {
    const lo = Math.min(a.id, b.id) | 0;
    const hi = Math.max(a.id, b.id) | 0;
    return BORDER_TYPES[hash2(lo, hi) % 3];
  }
}
