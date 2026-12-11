// Mapa finito: um círculo (cúpula de energia) no meio da cidade infinita. A cidade continua sendo
// gerada como sempre; a cúpula só delimita: fora dela perde vida, a 50 m para fora é empurrado de
// volta, gancho não prende e tiro não atravessa. Puro (só World): roda no servidor e no cliente.
import { mulberry32 } from '../../core/prng.js';
import { MAPS } from '../matchRules.js';

export const ARENA = {
  pushOut: 50, // m além da cúpula: empurra de volta
  dps: 0.08, // fração da vida máxima por segundo do lado de fora (só valendo na partida)
  tick: 0.5, // s entre dois danos
  spawnMargin: 60, // m: nascimento e caixas ficam pelo menos isso para dentro
  height: 900, // m de altura da cúpula
};

// > 0: metros para fora da cúpula; < 0: para dentro. Sem arena: -Infinity
export function outside(arena, x, z) {
  return arena ? Math.hypot(x - arena.x, z - arena.z) - arena.r : -Infinity;
}

// Centro escolhido pela semente perto de uma fronteira entre duas cidades, para o mapa não cair
// inteiro num bairro só: anda numa espiral a partir da origem e para no primeiro ponto entre
// 0,2 e 0,45 do raio de uma fronteira.
export function mapCenter(world, seed, r) {
  const rng = mulberry32((seed ^ 0xa7e4a) >>> 0);
  const a0 = rng.next() * Math.PI * 2;
  const lo = Math.max(120, r * 0.2);
  const hi = Math.max(lo + 100, r * 0.45);
  for (let ring = 0; ring <= 60; ring++) {
    const rr = ring * 150;
    const n = ring ? Math.max(8, Math.round((2 * Math.PI * rr) / 300)) : 1;
    for (let k = 0; k < n; k++) {
      const a = a0 + (k / n) * Math.PI * 2;
      const x = Math.round(Math.cos(a) * rr);
      const z = Math.round(Math.sin(a) * rr);
      const bd = world.atlas.sample(x, z).borderDist;
      if (bd >= lo && bd <= hi) return { x, z };
    }
  }
  return { x: 0, z: 0 };
}

// arena da sala, ou null no mapa infinito
export function arenaFor(world, seed, rules) {
  const d = MAPS[rules?.map]?.diameter ?? 0;
  if (!d) return null;
  const r = d / 2;
  const c = mapCenter(world, seed, r);
  return { x: c.x, z: c.z, r };
}
