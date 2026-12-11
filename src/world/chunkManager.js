import { CONFIG } from '../config.js';
import { generateChunk } from './chunkGenerator.js';

// Mantém (2R+1)² chunks ao redor do jogador. Cada chunk ocupa um "slot" fixo em todos os
// pools (terreno, prédios, estruturas, cilindros, neons). Ao sair do raio o slot é liberado e
// reciclado. A geração roda num Web Worker (pedidos do mais próximo ao mais distante) e o
// envio para a GPU é limitado por frame.
export class ChunkManager {
  constructor({ seed, systems, radius = CONFIG.viewRadius }) {
    this.seed = seed;
    this.systems = systems; // [{ key, system: { fill(slot, data), clear(slot) } }]
    this.radius = radius;
    this.size = CONFIG.chunkSize;
    this.slotCount = (2 * radius + 1) ** 2;
    this.free = Array.from({ length: this.slotCount }, (_, i) => this.slotCount - 1 - i);
    this.active = new Map();
    this.queue = [];
    this.inflight = new Map(); // key -> id
    this.ready = [];
    this.center = null;
    this.stats = { generated: 0, recycled: 0, workerMs: 0, uploadMs: 0, discarded: 0 };
    this.nextId = 1;
    this.worker = null;
    try {
      this.worker = new Worker(new URL('./chunkWorker.js', import.meta.url), { type: 'module' });
      this.worker.postMessage({ init: true, scale: CONFIG.worldScale, gap: CONFIG.gapScale, street: CONFIG.streetScale });
      this.worker.onmessage = (e) => this._onResult(e.data);
      this.worker.onerror = (e) => {
        console.error('Worker de chunks falhou, gerando na thread principal:', e.message);
        this.worker = null;
      };
    } catch {
      this.worker = null;
    }
    this._t0 = new Map();
  }

  static key(cx, cz) {
    return `${cx},${cz}`;
  }

  chunkCoord(v) {
    return Math.floor(v / this.size);
  }

  get pending() {
    return this.queue.length + this.inflight.size + this.ready.length;
  }

  // skip(cx, cz) => true: chunk que não precisa existir (mapa finito: longe da cúpula)
  setSkip(fn) {
    this.skip = fn;
    this.center = null; // refaz a lista na próxima atualização
  }

  update(px, pz) {
    const cx = this.chunkCoord(px);
    const cz = this.chunkCoord(pz);
    if (!this.center || this.center.cx !== cx || this.center.cz !== cz) {
      this.center = { cx, cz };
      this._recenter(cx, cz);
    }
    // pedidos ao worker
    while (this.queue.length && this.inflight.size < CONFIG.maxInflight) {
      const q = this.queue.shift();
      const key = ChunkManager.key(q.cx, q.cz);
      if (this.active.has(key) || this.inflight.has(key)) continue;
      const id = this.nextId++;
      this.inflight.set(key, id);
      this._t0.set(id, performance.now());
      if (this.worker) this.worker.postMessage({ id, cx: q.cx, cz: q.cz, seed: this.seed });
      else this._onResult({ id, data: generateChunk(q.cx, q.cz, this.seed) });
    }
    // uploads limitados por frame
    let n = 0;
    while (this.ready.length && n < CONFIG.uploadsPerFrame) {
      this._install(this.ready.shift());
      n++;
    }
  }

  _recenter(cx, cz) {
    const R = this.radius;
    const far = (x, z) => Math.abs(x - cx) > R || Math.abs(z - cz) > R || !!this.skip?.(x, z);
    for (const [key, chunk] of this.active) {
      if (far(chunk.cx, chunk.cz)) {
        for (const s of this.systems) s.system.clear(chunk.slot);
        this.free.push(chunk.slot);
        this.active.delete(key);
        this.stats.recycled++;
      }
    }
    this.ready = this.ready.filter((d) => !far(d.cx, d.cz));
    const wanted = [];
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const k = ChunkManager.key(cx + dx, cz + dz);
        if (this.skip?.(cx + dx, cz + dz)) continue;
        if (!this.active.has(k) && !this.inflight.has(k)) wanted.push({ cx: cx + dx, cz: cz + dz, d: dx * dx + dz * dz });
      }
    }
    wanted.sort((a, b) => a.d - b.d);
    this.queue = wanted;
  }

  _onResult(msg) {
    if (msg.error) {
      console.error('Erro gerando chunk:', msg.error);
      return;
    }
    const d = msg.data;
    const key = ChunkManager.key(d.cx, d.cz);
    if (this.inflight.get(key) !== msg.id) return;
    this.inflight.delete(key);
    this.stats.workerMs = performance.now() - (this._t0.get(msg.id) ?? performance.now());
    this._t0.delete(msg.id);
    const c = this.center;
    if (!c || Math.abs(d.cx - c.cx) > this.radius || Math.abs(d.cz - c.cz) > this.radius) {
      this.stats.discarded++;
      return;
    }
    this.ready.push(d);
  }

  _install(d) {
    const key = ChunkManager.key(d.cx, d.cz);
    if (this.active.has(key) || this.free.length === 0) return;
    const t0 = performance.now();
    const slot = this.free.pop();
    for (const s of this.systems) s.system.fill(slot, d[s.key]);
    this.active.set(key, { slot, cx: d.cx, cz: d.cz, data: d });
    this.stats.generated++;
    this.stats.uploadMs = performance.now() - t0;
  }

  isLoaded(x, z) {
    return this.active.has(ChunkManager.key(this.chunkCoord(x), this.chunkCoord(z)));
  }

  // Colisores (OBB) dos chunks num raio ao redor do ponto
  collidersNear(x, z, r = 1, out = []) {
    out.length = 0;
    const cx = this.chunkCoord(x);
    const cz = this.chunkCoord(z);
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const c = this.active.get(ChunkManager.key(cx + dx, cz + dz));
        if (c) for (const col of c.data.colliders) out.push(col);
      }
    }
    return out;
  }
}
