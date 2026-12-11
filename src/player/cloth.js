import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshStandardMaterial, Vector3 } from 'three';

// Tecido em verlet (capa e pontas do cachecol), em espaço de mundo.
//  - grade cols x rows de partículas; a linha 0 é presa a pontos de âncora num osso
//  - restrições: estrutura (vizinhos), cisalhamento (diagonais) e flexão (pula um), resolvidas
//    com rigidez por tipo; a flexão baixa deixa o pano dobrar sem virar "papel"
//  - inércia parcial: uma fração do deslocamento da âncora é aplicada a todas as partículas
//    (como simular em espaço local), o resto vira arrasto; assim a 42 m/s o pano não estica até
//    o infinito, mas ainda tremula para trás
//  - ar: arrasto pela velocidade relativa projetada na normal (o pano "pega vento") + rajadas
//  - colisão com esferas do corpo (tronco, quadril, coxas, panturrilhas)
const _a = new Vector3();
const _d = new Vector3();
const _w = new Vector3();

// ponto de vista para o nível de detalhe (main.js aponta para a posição da câmera)
export const CLOTH_VIEW = { pos: null };

export class Cloth {
  /**
   * @param {object} o
   *  cols, rows: partículas; width, length: tamanho (m)
   *  pins(i, out): ponto da âncora i (0..cols-1) em mundo
   *  inertia: 0..1, fração do movimento da âncora aplicada direto às partículas
   *  taper: largura relativa na ponta (1 = retangular)
   *  material: material three (dupla face)
   */
  constructor(o) {
    this.cols = o.cols;
    this.rows = o.rows;
    this.width = o.width;
    this.length = o.length;
    this.taper = o.taper ?? 1;
    this.inertia = o.inertia ?? 0.8;
    this.drag = o.drag ?? 1.6;
    this.gravity = o.gravity ?? 9.8;
    this.damping = o.damping ?? 0.985;
    this.iterations = o.iterations ?? 6;
    this.flutter = o.flutter ?? 1;
    this.pins = o.pins;
    const n = this.cols * this.rows;
    this.p = new Float32Array(n * 3);
    this.o = new Float32Array(n * 3);
    this.inv = new Float32Array(n).fill(1); // 0 = presa
    for (let c = 0; c < this.cols; c++) this.inv[c] = 0;
    this.anchor = new Vector3();
    this.prevAnchor = new Vector3();
    this.init = false;
    this.spheres = []; // [{c: Vector3, r}]
    this.t = Math.random() * 100;

    // restrições: [i, j, comprimento, rigidez]
    const cons = [];
    const dx = this.width / (this.cols - 1);
    const dy = this.length / (this.rows - 1);
    const id = (c, r) => r * this.cols + c;
    const wAt = (r) => 1 + (this.taper - 1) * (r / (this.rows - 1));
    const rest = (c0, r0, c1, r1) => {
      const x0 = (c0 - (this.cols - 1) / 2) * dx * wAt(r0);
      const x1 = (c1 - (this.cols - 1) / 2) * dx * wAt(r1);
      return Math.hypot(x1 - x0, (r1 - r0) * dy);
    };
    const add = (c0, r0, c1, r1, k) => {
      if (c1 < 0 || c1 >= this.cols || r1 >= this.rows) return;
      cons.push(id(c0, r0), id(c1, r1), rest(c0, r0, c1, r1), k);
    };
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        add(c, r, c + 1, r, 1);
        add(c, r, c, r + 1, 1);
        add(c, r, c + 1, r + 1, 0.6);
        add(c, r, c - 1, r + 1, 0.6);
        add(c, r, c + 2, r, 0.18);
        add(c, r, c, r + 2, 0.18);
      }
    }
    this.cons = new Float32Array(cons);

    // malha
    const geo = new BufferGeometry();
    this.pos = new BufferAttribute(new Float32Array(n * 3), 3);
    geo.setAttribute('position', this.pos);
    const uv = new Float32Array(n * 2);
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        uv[id(c, r) * 2] = c / (this.cols - 1);
        uv[id(c, r) * 2 + 1] = 1 - r / (this.rows - 1);
      }
    }
    geo.setAttribute('uv', new BufferAttribute(uv, 2));
    const idx = [];
    for (let r = 0; r < this.rows - 1; r++) {
      for (let c = 0; c < this.cols - 1; c++) {
        const a = id(c, r);
        const b = id(c + 1, r);
        const d = id(c, r + 1);
        const e = id(c + 1, r + 1);
        idx.push(a, d, b, b, d, e);
      }
    }
    geo.setIndex(idx);
    this.geo = geo;
    this.mesh = new Mesh(geo, o.material ?? new MeshStandardMaterial({ color: 0x2a3050, side: DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.normals = new Float32Array(n * 3);
  }

  get triangles() {
    return (this.cols - 1) * (this.rows - 1) * 2;
  }

  // posição de repouso: pende da âncora
  reset() {
    const { cols, rows, p, o } = this;
    for (let c = 0; c < cols; c++) {
      this.pins(c, _a);
      for (let r = 0; r < rows; r++) {
        const i = (r * cols + c) * 3;
        p[i] = _a.x;
        p[i + 1] = _a.y - (r / (rows - 1)) * this.length;
        p[i + 2] = _a.z;
        o[i] = p[i];
        o[i + 1] = p[i + 1];
        o[i + 2] = p[i + 2];
      }
    }
    this.pins((cols - 1) >> 1, this.anchor);
    this.prevAnchor.copy(this.anchor);
    this.init = true;
  }

  /**
   * dt: passo do quadro; vel: velocidade do corpo (m/s), para o vento relativo; wind: vento do mundo
   */
  update(dt, vel, wind = null, lod = 0) {
    if (!this.init) this.reset();
    const { cols, rows, p, o, inv } = this;
    const n = cols * rows;
    this.pins((cols - 1) >> 1, this.anchor);
    _d.subVectors(this.anchor, this.prevAnchor);
    if (_d.lengthSq() > 25) {
      this.reset();
      return;
    }
    // inércia parcial (o resto do movimento vira arrasto do pano)
    const k = this.inertia;
    for (let i = 0; i < n; i++) {
      if (!inv[i]) continue;
      const j = i * 3;
      p[j] += _d.x * k;
      p[j + 1] += _d.y * k;
      p[j + 2] += _d.z * k;
      o[j] += _d.x * k;
      o[j + 1] += _d.y * k;
      o[j + 2] += _d.z * k;
    }
    this.prevAnchor.copy(this.anchor);

    dt = Math.min(dt, 1 / 30);
    const sub = lod ? 2 : 3;
    const iters = lod ? Math.max(2, this.iterations >> 1) : this.iterations;
    const h = dt / sub;
    this.t += dt;
    // vento relativo: o ar "parado" bate no pano com a velocidade do corpo, menos o que a inércia levou
    _w.set(0, 0, 0);
    if (wind) _w.copy(wind);
    _w.addScaledVector(vel, -k);
    const gust = 1 + 0.35 * Math.sin(this.t * 7.3) * Math.sin(this.t * 2.9 + 1.3);
    const nrm = this.normals;
    for (let s = 0; s < sub; s++) {
      for (let c = 0; c < cols; c++) {
        this.pins(c, _a);
        const j = c * 3;
        p[j] = o[j] = _a.x;
        p[j + 1] = o[j + 1] = _a.y;
        p[j + 2] = o[j + 2] = _a.z;
      }
      for (let i = cols; i < n; i++) {
        const j = i * 3;
        // velocidade da partícula
        const vx = (p[j] - o[j]) / h;
        const vy = (p[j + 1] - o[j + 1]) / h;
        const vz = (p[j + 2] - o[j + 2]) / h;
        // ar: velocidade relativa projetada na normal (+ um pouco tangencial)
        const rx = _w.x * gust - vx;
        const ry = _w.y * gust - vy;
        const rz = _w.z * gust - vz;
        const nx = nrm[j];
        const ny = nrm[j + 1];
        const nz = nrm[j + 2];
        const dn = rx * nx + ry * ny + rz * nz;
        let ax = (nx * dn) * this.drag + rx * 0.08;
        let ay = (ny * dn) * this.drag + ry * 0.08 - this.gravity;
        let az = (nz * dn) * this.drag + rz * 0.08;
        // tremulação: ruído barato por partícula, maior na ponta
        const r = Math.floor(i / cols) / (rows - 1);
        const fl = this.flutter * r * (2 + Math.hypot(rx, rz) * 0.25);
        ax += Math.sin(this.t * 11 + i * 1.7) * fl;
        az += Math.cos(this.t * 9 + i * 2.3) * fl;
        ay += Math.sin(this.t * 13 + i) * fl * 0.5;
        const px = p[j];
        const py = p[j + 1];
        const pz = p[j + 2];
        const dmp = this.damping;
        p[j] += (px - o[j]) * dmp + ax * h * h;
        p[j + 1] += (py - o[j + 1]) * dmp + ay * h * h;
        p[j + 2] += (pz - o[j + 2]) * dmp + az * h * h;
        o[j] = px;
        o[j + 1] = py;
        o[j + 2] = pz;
      }
      this._solve(iters);
    }
    this._mesh();
  }

  _solve(iters) {
    const { p, inv, cons } = this;
    const nc = cons.length;
    for (let it = 0; it < iters; it++) {
      for (let q = 0; q < nc; q += 4) {
        const i = cons[q] * 3;
        const j = cons[q + 1] * 3;
        const wi = inv[cons[q]];
        const wj = inv[cons[q + 1]];
        const ws = wi + wj;
        if (!ws) continue;
        const dx = p[j] - p[i];
        const dy = p[j + 1] - p[i + 1];
        const dz = p[j + 2] - p[i + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        const L = cons[q + 2];
        let diff = (d - L) / d;
        diff *= cons[q + 3];
        const ci = (diff * wi) / ws;
        const cj = (diff * wj) / ws;
        p[i] += dx * ci;
        p[i + 1] += dy * ci;
        p[i + 2] += dz * ci;
        p[j] -= dx * cj;
        p[j + 1] -= dy * cj;
        p[j + 2] -= dz * cj;
      }
      // colisão com o corpo
      for (const s of this.spheres) {
        const r2 = s.r * s.r;
        for (let i = this.cols; i < inv.length; i++) {
          const j = i * 3;
          const dx = p[j] - s.c.x;
          const dy = p[j + 1] - s.c.y;
          const dz = p[j + 2] - s.c.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < r2 && d2 > 1e-10) {
            const f = s.r / Math.sqrt(d2);
            p[j] = s.c.x + dx * f;
            p[j + 1] = s.c.y + dy * f;
            p[j + 2] = s.c.z + dz * f;
          }
        }
      }
    }
    // limite duro de estiramento das linhas verticais (evita a capa "derreter" em velocidade)
    const { cols, rows } = this;
    const seg = this.length / (rows - 1);
    for (let r = 1; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = (r * cols + c) * 3;
        const j = ((r - 1) * cols + c) * 3;
        const dx = p[i] - p[j];
        const dy = p[i + 1] - p[j + 1];
        const dz = p[i + 2] - p[j + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const max = seg * 1.06;
        if (d > max) {
          const f = max / d;
          p[i] = p[j] + dx * f;
          p[i + 1] = p[j + 1] + dy * f;
          p[i + 2] = p[j + 2] + dz * f;
        }
      }
    }
  }

  _mesh() {
    const arr = this.pos.array;
    arr.set(this.p);
    this.pos.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.normals.set(this.geo.attributes.normal.array);
    this.geo.computeBoundingSphere();
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geo.dispose();
  }
}

