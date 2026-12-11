// Web Worker: toda a pipeline procedural roda fora da thread principal.
// A primeira mensagem traz a escala (?scale/?gap da página), definida antes de carregar a
// geração, porque config.js lê esses valores ao ser importado.
let gen = null;
let pending = [];

function run({ id, cx, cz, seed }) {
  try {
    const data = gen.generateChunk(cx, cz, seed);
    const t = data.terrain;
    self.postMessage({ id, data }, [t.positions.buffer, t.normals.buffer, t.surf.buffer, t.road.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.stack ? err.stack : err) });
  }
}

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.init) {
    globalThis.__NP_SCALE = msg.scale;
    globalThis.__NP_GAP = msg.gap;
    globalThis.__NP_STREET = msg.street;
    import('./chunkGenerator.js').then((m) => {
      gen = m;
      for (const q of pending) run(q);
      pending = null;
    });
    return;
  }
  if (!gen) pending.push(msg);
  else run(msg);
};
