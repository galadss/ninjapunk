import { CONFIG } from '../../config.js';
import { createSimplex2D, fbm, smoothstep } from '../../core/noise.js';
import { WorldAtlas } from '../atlas/worldAtlas.js';
import { NO_ROAD, RoadNetwork } from '../roads/roadNetwork.js';

// Camadas globais e contínuas do mundo, todas derivadas da worldSeed:
//   1. atlas de cidades  2. rede viária da cidade  3. relevo (getGroundHeight)
// O mesmo código roda no worker (geração) e na thread principal (física).
const WATER = CONFIG.waterY;
const S = CONFIG.worldScale;

export class World {
  constructor(seed) {
    this.seed = seed >>> 0;
    const s = this.seed;
    this.nTerrain = createSimplex2D(s ^ 0xa1);
    this.nWarpA = createSimplex2D(s ^ 0xb2);
    this.nWarpB = createSimplex2D(s ^ 0xc3);
    this.nRamp = createSimplex2D(s ^ 0xd4);
    this.nStair = createSimplex2D(s ^ 0xe5);
    this.nCanal = createSimplex2D(s ^ 0xf6);
    this.nRoadA = createSimplex2D(s ^ 0x17);
    this.nRoadB = createSimplex2D(s ^ 0x28);
    this.atlas = new WorldAtlas(this);
    this.roads = new RoadNetwork(this);
  }

  // Amostra completa de um ponto do mapa.
  sample(x, z) {
    const a = this.atlas.sample(x, z);
    const road = a.borderDist < CONFIG.borderWidth ? NO_ROAD : this.roads.query(a.city, x, z, a.qx, a.qz);

    // relevo: só colinas suaves (inclinação máx. ~6%). Os platôs da cidade alta são
    // geometria (embasamentos dos quarteirões com muros e escadarias), não cortes no terreno.
    let h = this.baseElevation(x, z);
    const roadMask = 1 - smoothstep(road.hw + 1 * S, road.hw + 10 * S, road.d);

    // vales amplos com canais: o chão desce suavemente até a margem; o cais vertical
    // é geometria gerada pelo chunk. Sob as ruas o canal não é escavado (aterro + ponte).
    const rn = Math.abs(this.nCanal(x / (520 * S) + 100, z / (520 * S)));
    const low = 1 - smoothstep(9, 15, h);
    const valley = (1 - smoothstep(0.03, 0.17, rn)) * low;
    h += (Math.min(h, 3) - h) * valley;
    const canal = (1 - smoothstep(0.018, 0.024, rn)) * low * (1 - roadMask);
    const energy = a.borderType === 'energy' ? 1 - smoothstep(6 * S, 7.5 * S, a.borderDist) : 0;
    const carve = Math.max(canal, energy);
    h += (WATER - 2.5 - h) * carve;

    return { h, road, roadMask, canal, energy, atlas: a };
  }

  // Altura do platô de um ponto (degraus de 3 m): usada pelos embasamentos dos lotes.
  // Distritos de "cidade alta" sobem até 2 degraus; na cidadela, terraços concêntricos.
  plateauLift(x, z, city) {
    if (city.archetype === 'industrial') return 0;
    if (city.archetype === 'citadel') {
      const c = this.atlas.worldCenter(city);
      const r = Math.hypot(x - c.x, z - c.z);
      return 3 * Math.max(0, 4 - Math.floor(r / (45 * S)));
    }
    const n = this.nRamp(x / (380 * S), z / (380 * S));
    return 3 * Math.floor(Math.min(2, Math.max(0, (n + 0.1) * 2.6)));
  }

  // Elevação suave antes dos platôs (usada também pela autoestrada elevada)
  baseElevation(x, z) {
    return 13 + 16 * fbm(this.nTerrain, (x * 0.0009) / S, (z * 0.0009) / S, 2);
  }

  getGroundHeight(x, z) {
    return this.sample(x, z).h;
  }

  // Inclinação (gradiente) do chão por diferenças centrais
  groundGradient(x, z, e = 0.5) {
    const hx = (this.getGroundHeight(x + e, z) - this.getGroundHeight(x - e, z)) / (2 * e);
    const hz = (this.getGroundHeight(x, z + e) - this.getGroundHeight(x, z - e)) / (2 * e);
    return { x: hx, z: hz };
  }
}
