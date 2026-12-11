import { CONFIG } from '../../config.js';
import { hashFloat } from '../../core/prng.js';

const S = CONFIG.worldScale;
const SW = CONFIG.streetScale; // larguras extras das vias

// Traçados de ruas orgânicos por arquétipo. Cada função é um campo de distância global
// (contínuo entre chunks): devolve a distância até o eixo da via mais próxima (d),
// sua meia largura (hw), o tipo e a distância COM SINAL ao eixo (s), que é linear através
// do eixo e permite desenhar faixas paralelas sem serrilhar. Nada de grade Manhattan.
export const NO_ROAD = Object.freeze({ d: 1e9, hw: 0, kind: 'none', s: 1e9 });

export class RoadNetwork {
  constructor(world) {
    this.world = world;
    this.seed = world.seed;
    this.parentCache = new Map();
  }

  query(city, x, z, qx, qz) {
    switch (city.archetype) {
      case 'metropolis':
        return this.metropolis(city, x, z);
      case 'favela':
        return this.favela(city, x, z);
      case 'citadel':
        return this.citadel(city, x, z);
      default:
        return this.industrial(city, x, z);
    }
  }

  // Avenidas curvas + diagonais guiadas por um campo vetorial suave (warp de baixa
  // frequência). Três famílias com ângulos não ortogonais -> quarteirões trapezoidais e triangulares.
  metropolis(city, x, z) {
    const r = city.rules;
    const n1 = this.world.nRoadA;
    const n2 = this.world.nRoadB;
    const wx = x + 38 * S * n1(x / (420 * S), z / (420 * S));
    const wz = z + 38 * S * n2(x / (420 * S), z / (420 * S));
    let best = 1e9, hw = r.hw, kind = 'street', sd = 1e9;
    const fams = [
      [city.rot, r.roadSpacing, 0],
      [city.rot + r.skew, r.roadSpacing * 1.1, 1],
      [city.rot + r.skew * 0.5 + 0.35, r.roadSpacing * 2.7, 2],
    ];
    for (const [a, A, fi] of fams) {
      const phi = wx * Math.cos(a) + wz * Math.sin(a) + city.offset * (fi + 1);
      const t = phi / A;
      const k = Math.round(t);
      const d = Math.abs(t - k) * A;
      const w = fi === 2 ? r.hw + 2 * SW : r.hw + (((k % 3) + 3) % 3 === 0 ? 1.5 * SW : 0);
      if (d - w < best - hw) {
        best = d;
        hw = w;
        kind = fi === 2 ? 'avenue' : 'street';
        sd = (t - k) * A;
      }
    }
    return { d: best, hw, kind, s: sd };
  }

  // Vielas estreitas irregulares (bordas de Voronoi pequeno) + poucas ruas sinuosas.
  favela(city, x, z) {
    const r = city.rules;
    const n1 = this.world.nRoadA;
    const o = city.offset;
    const s1 = n1(x / (160 * S) + o, z / (160 * S));
    const s2 = n1(x / (190 * S) - o, z / (190 * S) + 50);
    // ruas sinuosas de ruído: a "distância" é só aproximada (largura varia), então ficam
    // sem pintura no eixo (sd fora da via); só as bordas são marcadas
    let d = Math.abs(s1) * 95 * S;
    let sd = 1000;
    let hw = r.hw;
    let kind = 'street';
    const d2 = Math.abs(s2) * 110 * S;
    if (d2 < d) d = d2;
    // vielas: distância até a bissetriz entre os 2 pontos de Voronoi mais próximos
    const C = r.cell;
    const ci = Math.floor(x / C);
    const cj = Math.floor(z / C);
    let b1 = 1e18, b2 = 1e18, f1x = 0, f1z = 0, f2x = 0, f2z = 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const i = ci + di;
        const j = cj + dj;
        const fx = (i + 0.1 + 0.8 * hashFloat(i, j, this.seed + 11)) * C;
        const fz = (j + 0.1 + 0.8 * hashFloat(i, j, this.seed + 12)) * C;
        const dd = (fx - x) ** 2 + (fz - z) ** 2;
        if (dd < b1) {
          b2 = b1; f2x = f1x; f2z = f1z;
          b1 = dd; f1x = fx; f1z = fz;
        } else if (dd < b2) {
          b2 = dd; f2x = fx; f2z = fz;
        }
      }
    }
    const sep = Math.hypot(f1x - f2x, f1z - f2z);
    const da = (b2 - b1) / (2 * sep);
    if (da - r.alleyHw < d - hw) {
      d = da;
      hw = r.alleyHw;
      kind = 'alley';
      // sinal pela ordem dos dois sítios: inverte exatamente na bissetriz
      sd = f1x < f2x || (f1x === f2x && f1z < f2z) ? da : -da;
    }
    return { d, hw, kind, s: sd };
  }

  // Avenidas circulares concêntricas + radiais convergindo ao núcleo elevado.
  citadel(city, x, z) {
    const r = city.rules;
    const c = this.world.atlas.worldCenter(city);
    const dx = x - c.x;
    const dz = z - c.z;
    const rad = Math.hypot(dx, dz);
    if (rad < r.core * 0.6) return NO_ROAD; // praça do núcleo
    let best = 1e9, hw = r.hw, kind = 'ring', sd = 1e9;
    const k = Math.round(rad / r.ringSpacing);
    if (k >= 1) {
      sd = rad - k * r.ringSpacing;
      best = Math.abs(sd);
      hw = r.hw + (k === 1 ? 1.5 * SW : 0);
    }
    const N = rad < 230 * S ? 8 : 16;
    const step = (Math.PI * 2) / N;
    const a = Math.atan2(dz, dx) - city.rot;
    const sa = (a - Math.round(a / step) * step) * rad;
    const da = Math.abs(sa);
    const rw = r.hw + 0.5 * SW;
    if (da - rw < best - hw) {
      best = da;
      hw = rw;
      kind = 'radial';
      sd = sa;
    }
    return { d: best, hw, kind, s: sd };
  }

  // Estradas ramificadas: cada nó de uma grade com jitter liga-se ao vizinho de maior
  // "potencial" (árvore geradora tipo MST/bacia de drenagem) + ramais tipo L-System.
  industrial(city, x, z) {
    const r = city.rules;
    const G = r.nodeSpacing;
    const ci = Math.floor(x / G);
    const cj = Math.floor(z / G);
    let best = 1e9, hw = r.hw, kind = 'trunk', sd = 1e9;
    for (let dj = -2; dj <= 2; dj++) {
      for (let di = -2; di <= 2; di++) {
        const i = ci + di;
        const j = cj + dj;
        const n = this.node(i, j, G);
        const p = this.parent(i, j, G);
        if (p) {
          const d = segDist(x, z, n.x, n.z, p.x, p.z);
          if (d - r.hw < best - hw) {
            best = d;
            hw = r.hw;
            kind = 'trunk';
            sd = side(x, z, n.x, n.z, p.x, p.z) * d;
          }
        }
        if (n.spur) {
          const ex = n.x + Math.cos(n.spurA) * G * 0.45;
          const ez = n.z + Math.sin(n.spurA) * G * 0.45;
          const d = segDist(x, z, n.x, n.z, ex, ez);
          if (d - 3.5 * SW < best - hw) {
            best = d;
            hw = 3.5 * SW;
            kind = 'spur';
            sd = side(x, z, n.x, n.z, ex, ez) * d;
          }
        }
      }
    }
    return { d: best, hw, kind, s: sd };
  }

  node(i, j, G) {
    return {
      x: (i + 0.2 + 0.6 * hashFloat(i, j, this.seed + 21)) * G,
      z: (j + 0.2 + 0.6 * hashFloat(i, j, this.seed + 22)) * G,
      v: hashFloat(i, j, this.seed + 23),
      spur: hashFloat(i, j, this.seed + 24) < 0.55,
      spurA: hashFloat(i, j, this.seed + 25) * Math.PI * 2,
    };
  }

  parent(i, j, G) {
    const key = `${i},${j},${G | 0}`;
    if (this.parentCache.has(key)) return this.parentCache.get(key);
    const me = this.node(i, j, G);
    let best = null;
    let bv = me.v;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const n = this.node(i + di, j + dj, G);
        // diagonais valem um pouco menos: favorece ligações ortogonais curtas
        const v = n.v - (di && dj ? 0.08 : 0);
        if (v > bv) {
          bv = v;
          best = n;
        }
      }
    }
    // nós raiz (máximos locais) ligam-se ao vizinho mais alto mesmo assim: evita ilhas
    if (!best) {
      let bw = -1;
      for (const [di, dj] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const n = this.node(i + di, j + dj, G);
        if (n.v > bw) {
          bw = n.v;
          best = n;
        }
      }
    }
    if (this.parentCache.size > 6000) this.parentCache.clear();
    this.parentCache.set(key, best);
    return best;
  }
}

// lado do ponto em relação ao segmento orientado a->b (+1 / -1)
function side(px, pz, ax, az, bx, bz) {
  return (bx - ax) * (pz - az) - (bz - az) * (px - ax) >= 0 ? 1 : -1;
}

function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz)));
  return Math.hypot(px - ax - vx * t, pz - az - vz * t);
}
