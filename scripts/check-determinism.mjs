// Garante que a pipeline é determinística (mesma seed + chunk => mesmo layout), que as
// capacidades por slot bastam e mede o tempo médio de geração por chunk.
import { CONFIG } from '../src/config.js';
import { generateChunk, getWorld } from '../src/world/chunkGenerator.js';

const strip = (d) => JSON.stringify({ ...d, terrain: Array.from(d.terrain.positions), stats: null });
const seed = 12345;
const a = strip(generateChunk(3, -7, seed));
for (let i = -4; i < 4; i++) for (let j = -4; j < 4; j++) generateChunk(i, j, seed); // mexe nos caches
const b = strip(generateChunk(3, -7, seed));
const c = strip(generateChunk(3, -7, seed + 1));
const det = a === b && a !== c;

const max = { buildings: 0, structures: 0, cylinders: 0, neons: 0 };
const archetypes = {};
const t0 = performance.now();
let n = 0;
for (const s of [1, 12345, 777]) {
  const w = getWorld(s);
  for (let i = -6; i < 6; i++) {
    for (let j = -6; j < 6; j++) {
      const d = generateChunk(i * 4, j * 4, s);
      n++;
      for (const k of Object.keys(max)) max[k] = Math.max(max[k], d[k].length);
      const arch = w.atlas.sample((i * 4 + 0.5) * CONFIG.chunkSize, (j * 4 + 0.5) * CONFIG.chunkSize).city.archetype;
      archetypes[arch] = (archetypes[arch] || 0) + 1;
    }
  }
}
const ms = (performance.now() - t0) / n;
const over = Object.keys(max).filter((k) => max[k] > CONFIG.perSlot[k]);
console.log(`determinismo: ${det ? 'OK' : 'FALHOU'}`);
console.log('máx por chunk:', Object.keys(max).map((k) => `${k} ${max[k]}/${CONFIG.perSlot[k]}`).join(', '));
console.log('chunks por arquétipo:', archetypes);
console.log(`geração média: ${ms.toFixed(1)} ms/chunk (no worker, fora da thread principal)`);
if (!det || over.length) process.exit(1);
