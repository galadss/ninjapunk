// Testa a movimentação no mundo REAL gerado (escala urbana CONFIG.worldScale), sem navegador:
// corrida ninja em avenidas, saltos atravessando ruas, alcance dos cabos até os prédios,
// escalada de torres e quedas em pontos aleatórios (não pode atravessar o chão nem dar NaN).
import { Vector3 } from 'three';
import { CONFIG } from '../src/config.js';
import { generateChunk, getWorld } from '../src/world/chunkGenerator.js';
import { Physics } from '../src/player/physics.js';
import { Player } from '../src/player/player.js';
import { mulberry32 } from '../src/core/prng.js';

const SEED = 12345;
const world = getWorld(SEED);
const SIZE = CONFIG.chunkSize;
const cache = new Map();
const chunk = (cx, cz) => {
  const k = `${cx},${cz}`;
  if (!cache.has(k)) {
    if (cache.size > 64) cache.delete(cache.keys().next().value);
    cache.set(k, generateChunk(cx, cz, SEED));
  }
  return cache.get(k);
};
const chunks = {
  collidersNear(x, z, r = 1, out = []) {
    out.length = 0;
    const cx = Math.floor(x / SIZE), cz = Math.floor(z / SIZE);
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) for (const c of chunk(cx + dx, cz + dz).colliders) out.push(c);
    return out;
  },
};
const phys = new Physics(world, chunks);
const input = (keys, presses = []) => {
  const q = [...presses];
  if (keys.includes('ShiftLeft')) q.push('ShiftLeft');
  return { keys, down: (...c) => c.some((k) => keys.includes(k)), takePress: (c) => { const i = q.indexOf(c); if (i < 0) return false; q.splice(i, 1); return true; }, queue: q };
};
// câmera olhando na direção (dx, dz): W anda para lá
const camFor = (dx, dz) => {
  const yaw = Math.atan2(-dx, -dz);
  return { yaw, pitch: 0.2, lookDir: (o) => o.set(dx, -0.2, dz).normalize() };
};
function sim(p, inp, cam, secs, onTick) {
  const log = { maxY: -1e9, minClear: 1e9, events: new Set(), nan: false };
  for (let t = 0; t < secs; t += 1 / 60) {
    if (onTick && onTick(t, inp, p) === false) break;
    phys.gather(p.position.x, p.position.z, 4);
    p.update(1 / 60, inp, cam, phys);
    const g = world.getGroundHeight(p.position.x, p.position.z);
    log.minClear = Math.min(log.minClear, p.position.y - g);
    log.maxY = Math.max(log.maxY, p.position.y);
    if (p.event) log.events.add(p.event);
    if (!Number.isFinite(p.position.x + p.position.y + p.position.z)) { log.nan = true; break; }
  }
  return log;
}
let fails = 0;
const check = (name, ok, info) => {
  console.log(`${ok ? '✓' : '✗'} ${name}`, info ?? '');
  if (!ok) fails++;
};
const rng = mulberry32(99);
const K = CONFIG.worldScale / 5; // áreas de amostragem acompanham a escala

// pontos no eixo de ruas, por arquétipo, com a direção da via (perpendicular ao gradiente de d)
function roadSpots(n) {
  const out = {};
  for (let tries = 0; tries < 40000; tries++) {
    const x = (rng.next() - 0.5) * 24000 * K, z = (rng.next() - 0.5) * 24000 * K;
    const s = world.sample(x, z);
    if (s.atlas.borderDist < 60 * K || s.canal > 0.02 || s.road.d > 1.5 || s.road.hw < 2.5) continue;
    const e = 2;
    const gx = world.sample(x + e, z).road.d - world.sample(x - e, z).road.d;
    const gz = world.sample(x, z + e).road.d - world.sample(x, z - e).road.d;
    const gl = Math.hypot(gx, gz);
    if (gl < 0.5) continue; // cruzamento
    const arch = s.atlas.city.archetype;
    (out[arch] ??= []);
    if (out[arch].length < n) out[arch].push({ x, z, hw: s.road.hw, nx: gx / gl, nz: gz / gl, tx: -gz / gl, tz: gx / gl });
    if (Object.values(out).every((a) => a.length >= n) && Object.keys(out).length === 4) break;
  }
  return out;
}
const spots = roadSpots(6);
console.log(`escala urbana ${CONFIG.worldScale}x (ruas ${CONFIG.streetScale}x, becos ${CONFIG.gapScale}x) · chunk ${SIZE} m · pontos de rua: ${Object.entries(spots).map(([k, v]) => `${k} ${v.length}`).join(', ')}`);

// 1. corrida ninja ao longo da via por 6 s
for (const [arch, list] of Object.entries(spots)) {
  let dist = 0, worstClear = 1e9, nan = false;
  for (const s of list.slice(0, 3)) {
    const p = new Player();
    p.position.set(s.x, world.getGroundHeight(s.x, s.z) + 0.05, s.z);
    const log = sim(p, input(['KeyW', 'ShiftLeft']), camFor(s.tx, s.tz), 6);
    dist += Math.hypot(p.position.x - s.x, p.position.z - s.z) / 3;
    worstClear = Math.min(worstClear, log.minClear);
    nan ||= log.nan;
  }
  check(`corrida ninja 6 s em ${arch}`, !nan && worstClear > -0.3 && dist > 120, `média ${dist.toFixed(0)} m (≈${(dist / 6).toFixed(0)} m/s), folga mín. ao chão ${worstClear.toFixed(2)} m`);
}

// 2. atravessar a rua: correndo no modo ninja perpendicular à via, pulo na borda (salto + duplo)
{
  let crossed = 0, total = 0;
  const widths = [];
  for (const list of Object.values(spots)) {
    for (const s of list) {
      total++;
      widths.push(2 * s.hw);
      // começa 40 m antes da borda, do lado de fora, corre atravessando
      const run = Math.min(40, s.hw * 1.5 + 6); // começa na calçada (lotes colados na rua em 1x)
      const sx = s.x - s.nx * (s.hw + run), sz = s.z - s.nz * (s.hw + run);
      const p = new Player();
      p.position.set(sx, world.getGroundHeight(sx, sz) + 0.05, sz);
      const inp = input(['KeyW', 'ShiftLeft']);
      let jumped = false, doubled = false, land = null;
      sim(p, inp, camFor(s.nx, s.nz), 6, (t, i, pl) => {
        const along = (pl.position.x - s.x) * s.nx + (pl.position.z - s.z) * s.nz; // -hw..hw dentro da via
        if (!jumped && along > -s.hw - 1) { i.queue.push('Space'); jumped = true; }
        if (jumped && !doubled && t > 0 && pl.velocity.y < 0) { i.queue.push('Space'); doubled = true; }
        if (jumped && pl.onGround && along > -s.hw + 2) { land = along; return false; }
      });
      if (land != null && land > s.hw) crossed++;
    }
  }
  const avgW = widths.reduce((a, b) => a + b, 0) / widths.length;
  check('salto correndo atravessa ruas', crossed > 0, `${crossed}/${total} ruas atravessadas num salto · largura média ${avgW.toFixed(0)} m (mín ${Math.min(...widths).toFixed(0)}, máx ${Math.max(...widths).toFixed(0)})`);
}

// 3. alcance dos cabos: do meio da rua, há fachada alta (>= 15 m acima do chão) a menos de hookRange?
{
  const R = CONFIG.cables.hookRange;
  let ok = 0, total = 0;
  const near = [];
  for (const list of Object.values(spots)) {
    for (const s of list) {
      total++;
      const g = world.getGroundHeight(s.x, s.z);
      let best = 1e9;
      for (const o of chunks.collidersNear(s.x, s.z, 1)) {
        if (o.kind === 'ramp' || o.y1 < g + 15) continue;
        // distância até a OBB no plano
        const dx = s.x - o.x, dz = s.z - o.z;
        const lx = dx * o.c - dz * o.s, lz = dx * o.s + dz * o.c;
        const qx = Math.max(0, Math.abs(lx) - o.hx), qz = Math.max(0, Math.abs(lz) - o.hz);
        best = Math.min(best, Math.hypot(qx, qz, Math.max(0, g + 15 - (g + 1.5))));
      }
      near.push(best);
      if (best < R * 0.8) ok++;
    }
  }
  near.sort((a, b) => a - b);
  check('cabos alcançam um prédio a partir da rua na maioria dos pontos', ok / total >= 0.7, `${ok}/${total} com fachada a < ${(R * 0.8).toFixed(0)} m · mediana ${near[near.length >> 1].toFixed(0)} m (alcance ${R} m)`);
}

// 4. escalada (T) no modo ninja: encosta na face de uma torre alta e sobe (tenta até 4 torres)
{
  const cands = [...(spots.metropolis || []), ...(spots.citadel || [])];
  let result = null, lastInfo = 'nenhuma torre perto';
  for (const s of cands) {
    if (result) break;
    const g = world.getGroundHeight(s.x, s.z);
    let target = null, bd = 1e9;
    for (const o of chunks.collidersNear(s.x, s.z, 1)) {
      if (o.kind !== 'solid' || o.y1 - g < 80 || o.y0 > g + 12) continue; // bloco que nasce no chão
      const d = Math.hypot(o.x - s.x, o.z - s.z);
      if (d < bd) { bd = d; target = o; }
    }
    if (!target) continue;
    const fx = Math.sin(target.ang ?? 0), fz = Math.cos(target.ang ?? 0);
    const lx0 = target.x + fx * (target.hz + 1.2), lz0 = target.z + fz * (target.hz + 1.2);
    const p = new Player();
    // a torre pode estar sobre um embasamento: começa no chão ou no topo dele
    p.position.set(lx0, Math.max(world.getGroundHeight(lx0, lz0), target.y0) + 0.05, lz0);
    const inp = input(['KeyW', 'ShiftLeft'], ['KeyT']);
    let top = null;
    const log = sim(p, inp, camFor(-fx, -fz), 90 * Math.max(1, K), (t, i, pl) => {
      if (t > 0.6 && t < 0.62) i.queue.push('KeyT');
      if (t > 1 && pl.position.y >= target.y1 - 0.2 && pl.onGround) { top = t; return false; }
    });
    const h = target.y1 - Math.max(g, target.y0);
    const ok = (top != null || log.events.has('subiu')) && !log.nan;
    lastInfo = top != null ? `${h.toFixed(0)} m em ${top.toFixed(1)} s (≈${(h / top).toFixed(0)} m/s)` : `torre de ${h.toFixed(0)} m: parou em +${(p.position.y - target.y0).toFixed(0)} m, eventos ${[...log.events].join(', ')}`;
    if (ok) result = lastInfo;
    if (cands.indexOf(s) >= 3) break;
  }
  // torres com recuos: subir até o telhado de um recuo (evento 'subiu') também vale
  check('sobe uma torre alta (topo ou telhado de recuo)', !!result, result || lastInfo);
}

// 5. quedas aleatórias: 300 pontos, 3 s com entradas aleatórias, nunca abaixo do chão nem NaN
{
  let bad = 0, nan = 0;
  const keysets = [['KeyW'], ['KeyW', 'ShiftLeft'], ['KeyA', 'KeyW'], ['KeyD'], ['KeyW', 'ControlLeft'], []];
  for (let k = 0; k < 300; k++) {
    const x = (rng.next() - 0.5) * 16000 * K, z = (rng.next() - 0.5) * 16000 * K;
    const p = new Player();
    p.position.set(x, world.getGroundHeight(x, z) + rng.next() * 60, z);
    const inp = input(keysets[k % keysets.length], ['Space']);
    const a = rng.next() * Math.PI * 2;
    const log = sim(p, inp, camFor(Math.cos(a), Math.sin(a)), 3, (t, i) => { if (rng.next() < 0.02) i.queue.push('Space'); });
    if (log.nan) nan++;
    else if (log.minClear < -0.5) bad++;
  }
  check('300 quedas aleatórias sem atravessar o chão nem NaN', bad === 0 && nan === 0, `abaixo do chão ${bad} · NaN ${nan}`);
}

console.log(fails ? `\n✗ ${fails} falha(s)` : '\n✓ movimentação ok na escala atual');
process.exit(fails ? 1 : 0);
