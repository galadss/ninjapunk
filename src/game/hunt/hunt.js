import { AdditiveBlending, BufferGeometry, Color, CylinderGeometry, DynamicDrawUsage, Float32BufferAttribute, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { CONFIG } from '../../config.js';

// Hunt: escolhe um jogador como alvo e mostra uma trilha de neon com o menor caminho até ele.
// O caminho sai do A* do worker de navegação (navWorker.js) sobre o campo de distância das ruas e
// é refeito sozinho quando o alvo se afasta da ponta da trilha ou você sai dela, então a trilha se
// adapta enquanto os dois se mexem. A trilha são setas no chão que "correm" na direção do alvo,
// mais um feixe vertical sobre o alvo.
const MAX_ARROWS = 160;
const SPACING = 2.6;
const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _c = new Color();
const UP = new Vector3(0, 1, 0);
const FWD = new Vector3(0, 0, 1);

// cliente do worker: pedidos com id e promessa
export class NavClient {
  constructor(seed) {
    this.seq = 0;
    this.waiting = new Map();
    this.worker = new Worker(new URL('./navWorker.js', import.meta.url), { type: 'module' });
    this.worker.postMessage({ init: true, seed, scale: CONFIG.worldScale, gap: CONFIG.gapScale, street: CONFIG.streetScale });
    this.worker.onmessage = (e) => {
      const r = e.data;
      const w = this.waiting.get(r.id);
      if (!w) return;
      this.waiting.delete(r.id);
      if (r.type === 'error') w.reject(new Error(r.error));
      else w.resolve(r);
    };
  }
  request(msg) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ ...msg, id });
    });
  }
  path(from, to) {
    return this.request({ type: 'path', from: { x: from.x, z: from.z }, to: { x: to.x, z: to.z } });
  }
  tile(x0, z0, size, res) {
    return this.request({ type: 'tile', x0, z0, size, res });
  }
}

function arrowGeometry() {
  // seta achatada apontando para +Z
  const g = new BufferGeometry();
  const v = [-0.45, 0, -0.3, 0, 0, 0.45, 0.45, 0, -0.3, -0.45, 0, -0.3, 0, 0, 0.05, 0.45, 0, -0.3];
  g.setAttribute('position', new Float32BufferAttribute([v[0], v[1], v[2], v[3], v[4], v[5], v[12], v[13], v[14], v[12], v[13], v[14], v[3], v[4], v[5], v[6], v[7], v[8]], 3));
  g.computeVertexNormals();
  return g;
}

export class Hunt {
  constructor({ scene, nav, physics, hud }) {
    this.nav = nav;
    this.physics = physics;
    this.hud = hud;
    this.target = null; // Actor
    this.path = []; // [x, z, x, z...]
    this.pathLen = 0;
    this.busy = false;
    this.replanT = 0;
    this.lastGoal = new Vector3();
    this.t = 0;
    this.color = new Color(0xff2bd6);
    const mat = new MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.95, depthWrite: false, side: 2 });
    this.arrows = new InstancedMesh(arrowGeometry(), mat, MAX_ARROWS);
    this.arrows.instanceMatrix.setUsage(DynamicDrawUsage);
    this.arrows.setColorAt(0, _c.set(1, 1, 1));
    this.arrows.frustumCulled = false;
    this.arrows.count = 0;
    scene.add(this.arrows);
    this.beam = new Mesh(new CylinderGeometry(0.35, 0.35, 160, 8, 1, true), new MeshBasicMaterial({ color: new Color(0xff2bd6).multiplyScalar(1.4), transparent: true, opacity: 0.4, blending: AdditiveBlending, depthWrite: false, depthTest: false, toneMapped: false }));
    this.beam.visible = false;
    this.beam.renderOrder = 10;
    scene.add(this.beam);
    this.stats = { plans: 0, ms: 0, cells: 0 };
  }

  setTarget(actor) {
    if (actor === this.target) actor = null;
    this.target = actor;
    this.path = [];
    this.replanT = 0;
    this.arrows.count = 0;
    this.beam.visible = !!actor;
    if (this.hud) this.hud.toast(actor ? `CAÇANDO ${actor.fighter.name.toUpperCase()}` : 'HUNT DESLIGADO');
  }

  _plan(from) {
    const goal = this.target.pos;
    this.busy = true;
    this.lastGoal.copy(goal);
    const t0 = performance.now();
    const tgt = this.target;
    this.nav.path(from, goal).then((r) => {
      this.busy = false;
      if (this.target !== tgt) return;
      this.stats.plans++;
      this.stats.ms = performance.now() - t0;
      this.stats.cells = r.cells;
      if (!r.found) {
        // sem caminho: linha reta
        this.path = [from.x, from.z, goal.x, goal.z];
      } else this.path = Array.from(r.data);
      this.found = r.found;
    }).catch(() => {
      this.busy = false;
    });
  }

  // distância do ponto (x, z) até a polilinha e o índice do segmento mais perto
  _closest(x, z) {
    const p = this.path;
    let best = Infinity;
    let bi = 0;
    let bt = 0;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3];
      const dx = bx - ax, dz = bz - az;
      const l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
      if (d < best) {
        best = d;
        bi = i;
        bt = t;
      }
    }
    return { d: best, i: bi, t: bt };
  }

  update(dt, me) {
    const tg = this.target;
    if (tg && (tg.fighter.dead || !tg.player.group.parent)) {
      if (tg.fighter.dead) this.hud?.toast(`${tg.fighter.name.toUpperCase()} CAIU`);
      this.setTarget(null);
    }
    if (!this.target) return;
    this.t += dt;
    const pos = me.pos;
    const goal = this.target.pos;
    this.replanT -= dt;
    // refaz: alvo andou desde o último plano, você saiu da trilha, ou a cada 2 s
    const off = this.path.length ? this._closest(pos.x, pos.z).d : Infinity;
    const moved = goal.distanceTo(this.lastGoal);
    if (!this.busy && (this.replanT <= 0 || off > 12 || moved > Math.max(10, goal.distanceTo(pos) * 0.15))) {
      this.replanT = 2;
      this._plan(pos);
    }
    this.beam.position.set(goal.x, goal.y + 80, goal.z);
    this.beam.material.opacity = 0.3 + 0.12 * Math.sin(this.t * 5);
    this._drawArrows(pos, goal);
  }

  _drawArrows(pos, goal) {
    const p = this.path;
    if (p.length < 4) {
      this.arrows.count = 0;
      return;
    }
    // começa no ponto da trilha mais perto de você
    const c = this._closest(pos.x, pos.z);
    let i = c.i;
    let x = p[i] + (p[i + 2] - p[i]) * c.t;
    let z = p[i + 1] + (p[i + 3] - p[i + 1]) * c.t;
    const phase = (this.t * 9) % SPACING;
    let carry = SPACING - phase;
    let n = 0;
    let along = 0;
    while (i + 3 < p.length && n < MAX_ARROWS) {
      const bx = p[i + 2], bz = p[i + 3];
      const dx = bx - x, dz = bz - z;
      const len = Math.hypot(dx, dz);
      if (carry <= len) {
        x += (dx / len) * carry;
        z += (dz / len) * carry;
        along += carry;
        carry = SPACING;
        const y = Math.max(this.physics.terrain(x, z), Math.min(pos.y, goal.y) - 40) + 0.25;
        _p.set(x, y, z);
        _q.setFromUnitVectors(FWD, _s.set(dx / len, 0, dz / len));
        const fade = Math.min(1, along / 4) * Math.max(0.15, 1 - along / (MAX_ARROWS * SPACING));
        _m.compose(_p, _q, _s.set(1, 1, 1).multiplyScalar(1.1));
        this.arrows.setMatrixAt(n, _m);
        this.arrows.setColorAt(n, _c.copy(this.color).multiplyScalar(2.5 * fade));
        n++;
      } else {
        carry -= len;
        along += len;
        x = bx;
        z = bz;
        i += 2;
      }
    }
    this.arrows.count = n;
    this.arrows.instanceMatrix.needsUpdate = true;
    if (this.arrows.instanceColor) this.arrows.instanceColor.needsUpdate = true;
  }

  // comprimento que falta da trilha (m), para o HUD
  remaining(pos) {
    const p = this.path;
    if (p.length < 4) return this.target ? this.target.pos.distanceTo(pos) : 0;
    const c = this._closest(pos.x, pos.z);
    let L = Math.hypot(p[c.i + 2] - p[c.i], p[c.i + 3] - p[c.i + 1]) * (1 - c.t);
    for (let i = c.i + 2; i + 3 < p.length; i += 2) L += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
    return L;
  }
}
