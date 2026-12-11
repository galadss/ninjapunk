// Métricas de "sensação" de uma escala (NP_SCALE=25 NP_GAP=1 node scripts/scale-metrics.mjs):
// tamanho de ruas/prédios/vãos e quanto tempo o ninja leva para passar por eles.
import { CONFIG } from '../src/config.js';
import { generateChunk, getWorld } from '../src/world/chunkGenerator.js';
import { mulberry32 } from '../src/core/prng.js';

const SEED = 12345, K = CONFIG.worldScale / 5, SIZE = CONFIG.chunkSize;
const world = getWorld(SEED);
const rng = mulberry32(7);
const med = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : NaN; };
const roads = [], widths = [], heights = [], gaps = [], hookNear = [];
let free = 0, tot = 0, ms = 0, n = 0;
const counts = { buildings: 0, structures: 0, neons: 0 };
const R = CONFIG.cables.hookRange;
for (let k = 0; k < 40; k++) {
  const cx = Math.floor(((rng.next() - 0.5) * 30000 * K) / SIZE), cz = Math.floor(((rng.next() - 0.5) * 30000 * K) / SIZE);
  const t0 = performance.now();
  const d = generateChunk(cx, cz, SEED);
  ms += performance.now() - t0; n++;
  for (const c of Object.keys(counts)) counts[c] = Math.max(counts[c], d[c].length);
  const solids = d.colliders.filter((o) => o.kind === 'solid' && o.y1 - o.y0 > 12 * K);
  for (const o of solids) { widths.push(2 * Math.min(o.hx, o.hz)); heights.push(o.y1 - o.y0); }
  // vão até o prédio vizinho mais próximo (centro a centro menos meias larguras, aproximado)
  for (const a of solids) {
    let best = Infinity;
    for (const b of solids) {
      if (a === b) continue;
      const dist = Math.hypot(a.x - b.x, a.z - b.z) - Math.max(a.hx, a.hz) * 0.85 - Math.max(b.hx, b.hz) * 0.85;
      if (dist > 0.5) best = Math.min(best, dist);
    }
    if (best < Infinity) gaps.push(best);
  }
  // amostras: espaço livre e prédio alto ao alcance do gancho
  for (let s = 0; s < 60; s++) {
    const x = cx * SIZE + rng.next() * SIZE, z = cz * SIZE + rng.next() * SIZE;
    const inside = solids.some((o) => { const dx = x - o.x, dz = z - o.z; const lx = dx * o.c - dz * o.s, lz = dx * o.s + dz * o.c; return Math.abs(lx) < o.hx && Math.abs(lz) < o.hz; });
    tot++;
    if (inside) continue;
    free++;
    let best = Infinity;
    for (const o of solids) { const dx = x - o.x, dz = z - o.z; const lx = dx * o.c - dz * o.s, lz = dx * o.s + dz * o.c; best = Math.min(best, Math.hypot(Math.max(0, Math.abs(lx) - o.hx), Math.max(0, Math.abs(lz) - o.hz))); }
    hookNear.push(best);
    const sm = world.sample(x, z);
    if (sm.road.d < sm.road.hw) roads.push(2 * sm.road.hw);
  }
}
const v = 42;
const hookOk = hookNear.filter((d) => d < R * 0.8).length / hookNear.length;
const out = {
  escala: `${CONFIG.worldScale}x`, ruas: `${CONFIG.streetScale}x`, becos: `${CONFIG.gapScale}x`, chunk: SIZE,
  rua_m: Math.round(med(roads)), predio_largura_m: Math.round(med(widths)), predio_altura_m: Math.round(med(heights)), predio_altura_max_m: Math.round(Math.max(...heights)),
  vao_entre_predios_m: Math.round(med(gaps)), espaco_livre_pct: Math.round((100 * free) / tot),
  s_para_passar_um_predio: +(med(widths) / v).toFixed(1), s_para_cruzar_rua: +(med(roads) / v).toFixed(1),
  alcance_gancho_m: Math.round(R), pontos_com_predio_no_alcance_pct: Math.round(100 * hookOk),
  ms_por_chunk: +(ms / n).toFixed(1), max_instancias: counts,
};
console.log(JSON.stringify(out));
