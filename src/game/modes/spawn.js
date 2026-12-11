// Onde nascer: o servidor escolhe um ponto de rua (sem prédio, fora de canal e da faixa de energia)
// longe dos jogadores vivos, mas não tão longe que a pessoa fique perdida. Puro: só usa World.sample,
// então roda igual no servidor Node e no anfitrião dentro do navegador.
// A altura devolvida é a do terreno; o cliente acerta o pé no chão com a física (physics.floorAt).

export const SPAWN = {
  minDist: 150, // m: mais perto que isso de um inimigo vivo é ruim
  ideal: 260, // m: perto disso é o melhor (chega na luta em poucos segundos de corrida ninja)
  far: 520, // m: além disso começa a perder pontos (fora da vista)
  ring: [90, 480], // anel de busca em volta do grupo
  candidates: 14,
};

export function isStreet(s) {
  return s.road.d < s.road.hw - 1 && s.canal < 0.05 && s.energy < 0.05;
}

// um ponto de rua a uma distância entre rMin e rMax de (cx, cz), ou null
// accept(x, z): filtro extra (ex.: dentro da cúpula do mapa finito)
export function streetNear(world, rng, cx, cz, rMin, rMax, tries = 40, accept = null) {
  for (let i = 0; i < tries; i++) {
    const a = rng.next() * Math.PI * 2;
    const r = rMin + Math.sqrt(rng.next()) * (rMax - rMin);
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    if (accept && !accept(x, z)) continue;
    const s = world.sample(x, z);
    if (isStreet(s)) return { x, y: s.h, z };
  }
  return null;
}

const minDistTo = (p, others) => {
  let d = Infinity;
  for (const o of others) d = Math.min(d, Math.hypot(o.x - p.x, o.z - p.z));
  return d;
};

// nota de um candidato: sobe até `ideal`, perde muito abaixo de minDist e um pouco depois de far
export function spawnScore(d, o = SPAWN) {
  if (!Number.isFinite(d)) return 0;
  let s = Math.min(d, o.ideal);
  if (d < o.minDist) s -= (o.minDist - d) * 2;
  if (d > o.far) s -= (d - o.far) * 0.5;
  return s;
}

// others: jogadores vivos que importam (inimigos), { x, z }
// fallback: onde nascer se ninguém mais estiver no mapa (ex.: o próprio lugar da morte)
// accept(x, z): onde pode nascer (mapa finito: dentro da cúpula)
export function pickSpawn(world, rng, { others = [], fallback = { x: 0, z: 0 }, opts = SPAWN, accept = null } = {}) {
  if (!others.length) {
    return streetNear(world, rng, fallback.x, fallback.z, 0, 60, 40, accept) ?? streetNear(world, rng, fallback.x, fallback.z, 0, 200, 80, accept) ?? { x: fallback.x, y: world.sample(fallback.x, fallback.z).h, z: fallback.z };
  }
  let cx = 0;
  let cz = 0;
  for (const o of others) {
    cx += o.x;
    cz += o.z;
  }
  cx /= others.length;
  cz /= others.length;
  // o grupo pode estar espalhado: busca em volta do centro e em volta de cada um (o centro de dois
  // jogadores muito longe pode cair num lugar ruim)
  // com filtro (mapa finito), o lugar de reserva também é âncora: os inimigos podem estar fora
  const anchors = [{ x: cx, z: cz }, ...others, ...(accept ? [fallback, fallback] : [])];
  let best = null;
  let bestScore = -Infinity;
  for (let i = 0; i < opts.candidates; i++) {
    const a = anchors[i % anchors.length];
    const p = streetNear(world, rng, a.x, a.z, opts.ring[0], opts.ring[1], 12, accept);
    if (!p) continue;
    const sc = spawnScore(minDistTo(p, others), opts);
    if (sc > bestScore) {
      bestScore = sc;
      best = p;
    }
  }
  if (best) return best;
  if (accept) return pickSpawn(world, rng, { fallback, opts, accept });
  return streetNear(world, rng, cx, cz, 0, opts.ring[1], 80) ?? { x: cx, y: world.sample(cx, cz).h, z: cz };
}

// vários jogadores de uma vez (começo da partida): cada ponto escolhido conta como ocupado para os
// próximos, então ninguém nasce em cima de ninguém. center = em volta de onde o grupo estava.
export function spawnGroup(world, rng, ids, center, opts = SPAWN, accept = null) {
  const out = new Map();
  const taken = [];
  for (const id of ids) {
    const p = taken.length
      ? pickSpawn(world, rng, { others: taken, opts: { ...opts, ideal: Math.min(opts.ideal, 200), ring: [60, 420] }, accept })
      : streetNear(world, rng, center.x, center.z, 0, 200, 40, accept) ?? pickSpawn(world, rng, { fallback: center, opts, accept });
    out.set(id, p);
    taken.push(p);
  }
  return out;
}
