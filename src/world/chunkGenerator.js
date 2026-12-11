import { CONFIG } from '../config.js';
import { chunkRng } from '../core/prng.js';
import { buildAerial } from './aerial/wfc.js';
import { buildBorders } from './border/borderStructures.js';
import { ChunkOutput, COLORS } from './lots/chunkOutput.js';
import { planLots } from './lots/lotPlanner.js';
import { World } from './terrain/world.js';

// Pipeline determinística em camadas para um chunk:
//   0. PRNG Mulberry32 semeado por worldSeed + hash(cx, cz) (um fluxo por camada)
//   1. relevo (getGroundHeight) + campos da rede viária amostrados numa grade de 1 m
//   2. lotes BSP/OBB alinhados às ruas + fundações + Poisson em telhados e praças
//   3. conexões aéreas (WFC leve)
//   4. estruturas de fronteira entre cidades
//   5. extras do arquétipo (núcleo e anéis suspensos da cidadela)
const SIZE = CONFIG.chunkSize;
const RES = CONFIG.terrainRes;
const G = RES + 3; // grade com 1 célula extra em cada borda (normais)
const WS = CONFIG.worldScale;
const SQ = Math.sqrt(WS);

let worldCache = null;
export function getWorld(seed) {
  if (!worldCache || worldCache.seed !== seed >>> 0) worldCache = new World(seed);
  return worldCache;
}

export function generateChunk(cx, cz, seed) {
  const world = getWorld(seed);
  const x0 = cx * SIZE;
  const z0 = cz * SIZE;
  const step = SIZE / RES;

  // ---- Camada 1: amostragem do relevo/ruas ----
  const H = new Float32Array(G * G);
  const C = new Float32Array(G * G); // folga até a borda da rua (m)
  const HW = new Float32Array(G * G);
  const SD = new Float32Array(G * G); // distância com sinal ao eixo da via
  const CARVE = new Float32Array(G * G);
  const ENERGY = new Float32Array(G * G);
  const BORDER = new Float32Array(G * G);
  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      const s = world.sample(x0 + (i - 1) * step, z0 + (j - 1) * step);
      const k = j * G + i;
      H[k] = s.h;
      C[k] = Math.min(200, s.road.d - s.road.hw);
      HW[k] = s.road.hw;
      SD[k] = Math.max(-1000, Math.min(1000, s.road.s));
      CARVE[k] = s.canal;
      ENERGY[k] = s.energy;
      BORDER[k] = s.atlas.borderDist;
    }
  }
  const bil = (arr, x, z) => {
    const fx = (x - x0) / step + 1;
    const fz = (z - z0) / step + 1;
    const i = Math.max(0, Math.min(G - 2, Math.floor(fx)));
    const j = Math.max(0, Math.min(G - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - i));
    const tz = Math.max(0, Math.min(1, fz - j));
    const k = j * G + i;
    return (arr[k] * (1 - tx) + arr[k + 1] * tx) * (1 - tz) + (arr[k + G] * (1 - tx) + arr[k + G + 1] * tx) * tz;
  };
  const inside = (x, z) => x >= x0 - 1 && z >= z0 - 1 && x <= x0 + SIZE + 1 && z <= z0 + SIZE + 1;
  const ctx = {
    world, x0, z0, size: SIZE, borderWidth: CONFIG.borderWidth,
    gh: (x, z) => bil(H, x, z),
    ghSafe: (x, z) => (inside(x, z) ? bil(H, x, z) : world.getGroundHeight(x, z)),
    gc: (x, z) => bil(C, x, z),
    gcarve: (x, z) => Math.max(bil(CARVE, x, z), bil(ENERGY, x, z)),
    gborder: (x, z) => bil(BORDER, x, z),
  };

  const terrain = buildTerrain(H, C, HW, SD, CARVE, ENERGY, x0, z0, step);
  const out = new ChunkOutput();

  // ---- Camada 2: lotes e prédios ----
  const { nodes } = planLots(ctx, chunkRng(seed, cx, cz, 1), out);
  // ---- Camada 3: conexões aéreas ----
  const aerial = buildAerial(ctx, nodes, chunkRng(seed, cx, cz, 2), out);
  // ---- Camada 4: fronteiras ----
  const borders = buildBorders(ctx, out);
  // ---- Camada 5: cais verticais dos canais + extras por arquétipo ----
  quays(ctx, out);
  citadelCore(ctx, out);

  const center = world.atlas.sample(x0 + SIZE / 2, z0 + SIZE / 2);
  return {
    cx, cz,
    terrain,
    buildings: out.buildings,
    structures: out.structures,
    cylinders: out.cylinders,
    neons: out.neons,
    colliders: out.colliders,
    stats: { nodes: nodes.length, aerial, borders, city: center.city.name },
  };
}

function buildTerrain(H, C, HW, SD, CARVE, ENERGY, x0, z0, step) {
  const N = RES + 1;
  const positions = new Float32Array(N * N * 3);
  const normals = new Float32Array(N * N * 3);
  const surf = new Float32Array(N * N * 4);
  const road = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const gk = (j + 1) * G + (i + 1);
      const v = j * N + i;
      positions[v * 3] = x0 + i * step;
      positions[v * 3 + 1] = H[gk];
      positions[v * 3 + 2] = z0 + j * step;
      const dx = (H[gk + 1] - H[gk - 1]) / (2 * step);
      const dz = (H[gk + G] - H[gk - G]) / (2 * step);
      const l = Math.hypot(dx, 1, dz);
      normals[v * 3] = -dx / l;
      normals[v * 3 + 1] = 1 / l;
      normals[v * 3 + 2] = -dz / l;
      surf[v * 4] = C[gk];
      surf[v * 4 + 1] = HW[gk];
      surf[v * 4 + 2] = CARVE[gk];
      surf[v * 4 + 3] = ENERGY[gk];
      road[v] = SD[gk];
    }
  }
  return { positions, normals, surf, road };
}

// Cais: muros verticais ao longo das margens dos canais (escondem o barranco do relevo).
// Amostrados numa grade global de 2,5 m onde o canal está "meio escavado".
function quays(ctx, out) {
  const { x0, z0, size, world } = ctx;
  const S = 1.25 * WS; // segmentos de cais acompanham a largura dos canais
  const gx0 = Math.ceil(x0 / S) * S;
  const gz0 = Math.ceil(z0 / S) * S;
  for (let x = gx0; x < x0 + size; x += S) {
    for (let z = gz0; z < z0 + size; z += S) {
      const c = ctx.gcarve(x, z);
      if (c < 0.3 || c > 0.7) continue;
      const gx = ctx.gcarve(x + WS, z) - ctx.gcarve(x - WS, z);
      const gz = ctx.gcarve(x, z + WS) - ctx.gcarve(x, z - WS);
      const gl = Math.hypot(gx, gz);
      if (gl < 1e-3) continue;
      const nx = gx / gl; // aponta para dentro do canal
      const nz = gz / gl;
      const bank = ctx.ghSafe(x - nx * 3 * WS, z - nz * 3 * WS);
      if (bank < CONFIG.waterY + 0.8) continue;
      const top = bank + 0.9;
      const bottom = CONFIG.waterY - 3;
      const tx = -nz;
      const tz = nx;
      const ry = Math.atan2(-tz, tx);
      out.struct(x, (top + bottom) / 2, z, S * 1.28, top - bottom, 0.7, ry, 0, COLORS.concrete, true);
      if ((Math.round(x / S) + Math.round(z / S)) % 2 === 0) {
        out.neon({ x: x + nx * 0.37, y: bank - 0.6, z: z + nz * 0.37, rotY: Math.atan2(nx, nz), w: S * 1.32, h: 0.1, color: [0.0, 0.85, 1.0], kind: 0 });
      }
    }
  }
}

// Núcleo elevado da cidadela: torre central + anéis suspensos (segmentos globais por ângulo)
function citadelCore(ctx, out) {
  const { world, x0, z0, size } = ctx;
  const a = world.atlas.sample(x0 + size / 2, z0 + size / 2);
  const city = a.city;
  if (city.archetype !== 'citadel') return;
  const c = world.atlas.worldCenter(city);
  if (Math.hypot(c.x - (x0 + size / 2), c.z - (z0 + size / 2)) > 200 * WS) return;
  const g0 = world.getGroundHeight(c.x, c.z);
  const pal = city.palette;
  const own = (x, z) => x >= x0 && x < x0 + size && z >= z0 && z < z0 + size;

  if (own(c.x, c.z)) {
    let y = g0 - 1;
    let rad = 9 * WS;
    for (let k = 0; k < 5; k++) {
      const h = (22 - k * 3) * WS;
      out.cyl(c.x, y + h / 2, c.z, rad, h, 0, 0, [0.05, 0.05, 0.07], true);
      for (let q = 0; q < 8; q++) {
        const ang = (q / 8) * Math.PI * 2;
        out.neon({ x: c.x + Math.sin(ang) * (rad + 0.05), y: y + h - 0.6 * WS, z: c.z + Math.cos(ang) * (rad + 0.05), rotY: ang, w: rad * 0.78, h: 0.35 * WS, color: pal[k % 3], kind: 0 });
      }
      y += h;
      rad *= 0.72;
    }
    out.cyl(c.x, y + 10 * WS, c.z, 0.4 * WS, 20 * WS, 0, 0, COLORS.steel);
    out.neon({ x: c.x, y: y + 20.4 * WS, z: c.z, rotY: 0, w: 1.2 * WS, h: 1.2 * WS, color: pal[0], kind: 2, phase: 0.2 });
  }
  // anéis suspensos
  const rings = [
    { R: 34 * WS, y: g0 + 30 * WS, w: 4 * SQ },
    { R: 70 * WS, y: g0 + 46 * WS, w: 5 * SQ },
  ];
  for (const ring of rings) {
    const n = Math.ceil((2 * Math.PI * ring.R) / (7 * WS));
    for (let k = 0; k < n; k++) {
      const ang = (k / n) * Math.PI * 2;
      const x = c.x + Math.sin(ang) * ring.R;
      const z = c.z + Math.cos(ang) * ring.R;
      if (!own(x, z)) continue;
      const segLen = (2 * Math.PI * ring.R) / n + 0.4;
      const ry = ang + Math.PI / 2;
      out.struct(x, ring.y, z, ring.w, 0.6, segLen, ry, 0, [0.08, 0.08, 0.11], true);
      out.neon({ x: x + Math.sin(ang) * (ring.w / 2 + 0.02), y: ring.y, z: z + Math.cos(ang) * (ring.w / 2 + 0.02), rotY: ang, w: segLen, h: 0.3, color: pal[1], kind: 0 });
      out.neon({ x, y: ring.y - 0.32, z, rotY: ang, rotX: Math.PI / 2, w: segLen, h: ring.w * 0.6, color: pal[0], kind: 0 });
      if (k % 6 === 0) out.cyl(x, ring.y + 12 * WS, z, 0.08 * SQ, 24 * WS, 0, 0, COLORS.steel); // cabos de sustentação
    }
  }
}
