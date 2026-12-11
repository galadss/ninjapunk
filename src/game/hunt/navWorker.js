// Worker de navegação: amostra o campo de distância das ruas numa grade e faz duas coisas fora da
// thread principal: (1) blocos do minimapa (ruas, calçadas, quarteirões, canais) e (2) o menor
// caminho até o alvo do hunt com A* em 8 direções. Na rua o custo é 1; quarteirões custam mais
// (dá para passar por cima com parkour e ganchos, mas é mais lento), canais e fronteiras também.
let world = null;
let pending = [];
const cache = new Map(); // célula quantizada -> classe

// classes: 0 quarteirão, 1 rua, 2 calçada, 3 canal, 4 fronteira/energia
const COST = [5, 1, 1.3, 4, 3];

function classify(x, z) {
  const s = world.sample(x, z);
  const r = s.road;
  if (s.canal > 0.3) return 3;
  if (r.d < r.hw - 3) return 1;
  if (r.d < r.hw + 1.5) return 2;
  if (s.energy > 0.3 || s.atlas.borderDist < 0) return 4;
  return 0;
}

function cell(x, z, size) {
  const key = `${size}|${Math.round(x / size)}|${Math.round(z / size)}`;
  let c = cache.get(key);
  if (c === undefined) {
    c = classify(Math.round(x / size) * size, Math.round(z / size) * size);
    if (cache.size > 1500000) cache.clear();
    cache.set(key, c);
  }
  return c;
}

function tile({ id, x0, z0, size, res }) {
  const out = new Uint8Array(res * res);
  const step = size / res;
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) out[j * res + i] = classify(x0 + (i + 0.5) * step, z0 + (j + 0.5) * step);
  self.postMessage({ id, type: 'tile', data: out }, [out.buffer]);
}

// heap binário simples de [f, índice]
class Heap {
  constructor() { this.f = []; this.i = []; }
  get size() { return this.f.length; }
  push(f, i) {
    const F = this.f, I = this.i;
    let n = F.length;
    F.push(f); I.push(i);
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (F[p] <= f) break;
      F[n] = F[p]; I[n] = I[p];
      n = p;
    }
    F[n] = f; I[n] = i;
  }
  pop() {
    const F = this.f, I = this.i;
    const top = I[0];
    const lf = F.pop(), li = I.pop();
    const n = F.length;
    if (n) {
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= n) break;
        if (c + 1 < n && F[c + 1] < F[c]) c++;
        if (F[c] >= lf) break;
        F[k] = F[c]; I[k] = I[c];
        k = c;
      }
      F[k] = lf; I[k] = li;
    }
    return top;
  }
}

function path({ id, from, to }) {
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  const size = Math.min(24, Math.max(4, dist / 200));
  const margin = Math.max(60, dist * 0.35);
  const minX = Math.min(from.x, to.x) - margin;
  const minZ = Math.min(from.z, to.z) - margin;
  const W = Math.ceil((Math.abs(to.x - from.x) + 2 * margin) / size) + 1;
  const H = Math.ceil((Math.abs(to.z - from.z) + 2 * margin) / size) + 1;
  const N = W * H;
  const cls = new Int8Array(N).fill(-1);
  const g = new Float32Array(N).fill(Infinity);
  const came = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const idx = (x, z) => Math.round((z - minZ) / size) * W + Math.round((x - minX) / size);
  const s = idx(from.x, from.z);
  const t = idx(to.x, to.z);
  const tx = t % W, tz = (t / W) | 0;
  const getC = (k) => {
    if (cls[k] < 0) cls[k] = cell(minX + (k % W) * size, minZ + ((k / W) | 0) * size, size);
    return cls[k];
  };
  const h = (k) => {
    const dx = Math.abs((k % W) - tx), dz = Math.abs(((k / W) | 0) - tz);
    return (Math.max(dx, dz) + 0.414 * Math.min(dx, dz)) * size;
  };
  const heap = new Heap();
  g[s] = 0;
  heap.push(h(s), s);
  let found = false;
  let iter = 0;
  const D = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
  while (heap.size && iter++ < 400000) {
    const k = heap.pop();
    if (closed[k]) continue;
    if (k === t) { found = true; break; }
    closed[k] = 1;
    const kx = k % W, kz = (k / W) | 0;
    for (const [dx, dz, m] of D) {
      const nx = kx + dx, nz = kz + dz;
      if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
      const n = nz * W + nx;
      if (closed[n]) continue;
      const c = (COST[getC(n)] + COST[getC(k)]) * 0.5;
      const ng = g[k] + m * size * c;
      if (ng < g[n]) {
        g[n] = ng;
        came[n] = k;
        heap.push(ng + h(n), n);
      }
    }
  }
  const pts = [];
  if (found) {
    for (let k = t; k >= 0; k = came[k]) pts.push(minX + (k % W) * size, minZ + ((k / W) | 0) * size);
    pts.reverse(); // [z, x, z, x...] invertido -> corrige abaixo
    for (let i = 0; i < pts.length; i += 2) [pts[i], pts[i + 1]] = [pts[i + 1], pts[i]];
    pts[0] = from.x; pts[1] = from.z;
    pts[pts.length - 2] = to.x; pts[pts.length - 1] = to.z;
  }
  const out = new Float32Array(simplify(pts));
  self.postMessage({ id, type: 'path', found, data: out, cost: found ? g[t] : 0, cells: N, size }, [out.buffer]);
}

// tira pontos colineares (mantém as curvas)
function simplify(p) {
  if (p.length <= 4) return p;
  const out = [p[0], p[1]];
  for (let i = 2; i < p.length - 2; i += 2) {
    const ax = p[i] - out[out.length - 2], az = p[i + 1] - out[out.length - 1];
    const bx = p[i + 2] - p[i], bz = p[i + 3] - p[i + 1];
    const cr = Math.abs(ax * bz - az * bx) / ((Math.hypot(ax, az) * Math.hypot(bx, bz)) || 1);
    if (cr > 0.05) out.push(p[i], p[i + 1]);
  }
  out.push(p[p.length - 2], p[p.length - 1]);
  return out;
}

function run(msg) {
  try {
    if (msg.type === 'tile') tile(msg);
    else if (msg.type === 'path') path(msg);
  } catch (err) {
    self.postMessage({ id: msg.id, type: 'error', error: String(err && err.stack ? err.stack : err) });
  }
}

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.init) {
    globalThis.__NP_SCALE = msg.scale;
    globalThis.__NP_GAP = msg.gap;
    globalThis.__NP_STREET = msg.street;
    import('../../world/terrain/world.js').then((m) => {
      world = new m.World(msg.seed);
      for (const q of pending) run(q);
      pending = null;
    });
    return;
  }
  if (!world) pending.push(msg);
  else run(msg);
};
