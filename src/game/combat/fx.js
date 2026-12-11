import {
  AdditiveBlending, BoxGeometry, Color, CylinderGeometry, DynamicDrawUsage, Group, IcosahedronGeometry,
  InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Quaternion, SphereGeometry, TorusGeometry, Vector3,
} from 'three';

// Efeitos visuais do combate, todos baratos: projéteis e feixes num único InstancedMesh de caixas
// esticadas (cor HDR -> bloom), explosões/anéis/zonas em pools de malhas aditivas, e números de dano
// em DOM projetado na tela.
const MAX_BOLTS = 600;
const _m = new Matrix4();
const _q = new Quaternion();
const _s = new Vector3();
const _p = new Vector3();
const _d = new Vector3();
const _c = new Color();
const Z = new Vector3(0, 0, 1);

export const COLORS = {
  player: 0x00e5ff,
  enemy: 0xff2050,
  fire: 0xff7a1a,
  poison: 0x7dff3a,
  ice: 0x8fd8ff,
  shock: 0xc8a0ff,
  gold: 0xffc23a,
  white: 0xffffff,
  heal: 0x40ff90,
};

export class CombatFx {
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    const mat = new MeshBasicMaterial({ toneMapped: false });
    this.bolts = new InstancedMesh(new BoxGeometry(1, 1, 1), mat, MAX_BOLTS);
    this.bolts.instanceMatrix.setUsage(DynamicDrawUsage);
    this.bolts.setColorAt(0, _c.set(1, 1, 1));
    this.bolts.frustumCulled = false;
    this.bolts.count = 0;
    scene.add(this.bolts);
    this.n = 0;
    this.beams = [];
    this.pools = { burst: [], ring: [], zone: [] };
    this.live = [];
    this.geo = {
      sphere: new IcosahedronGeometry(1, 2),
      ring: new TorusGeometry(1, 0.06, 6, 40),
      zone: new CylinderGeometry(1, 1, 1, 28, 1, true),
    };
    this.root = new Group();
    scene.add(this.root);
    this.numbers = [];
    this.numLayer = document.createElement('div');
    this.numLayer.id = 'dmg-layer';
    document.body.appendChild(this.numLayer);
  }

  // ---------- caixas esticadas (projéteis e feixes) ----------
  begin() {
    this.n = 0;
  }

  bolt(pos, dir, len, size, color, k = 3) {
    if (this.n >= MAX_BOLTS) return;
    _q.setFromUnitVectors(Z, dir);
    _s.set(size, size, len);
    _p.copy(pos).addScaledVector(dir, -len / 2);
    _m.compose(_p, _q, _s);
    this.bolts.setMatrixAt(this.n, _m);
    this.bolts.setColorAt(this.n, _c.set(color).multiplyScalar(k));
    this.n++;
  }

  // feixe de a até b que some em life s
  beam(a, b, color, width = 0.08, life = 0.12) {
    this.beams.push({ a: a.clone(), b: b.clone(), color, width, life, max: life });
  }

  end(dt) {
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const bm = this.beams[i];
      bm.life -= dt;
      if (bm.life <= 0) {
        this.beams.splice(i, 1);
        continue;
      }
      _d.subVectors(bm.b, bm.a);
      const len = _d.length();
      if (len < 1e-3) continue;
      _d.divideScalar(len);
      this.bolt(bm.b, _d, len, bm.width * (bm.life / bm.max), bm.color, 4);
    }
    this.bolts.count = this.n;
    this.bolts.instanceMatrix.needsUpdate = true;
    if (this.bolts.instanceColor) this.bolts.instanceColor.needsUpdate = true;

    for (let i = this.live.length - 1; i >= 0; i--) {
      const e = this.live[i];
      e.t += dt;
      const k = Math.min(1, e.t / e.max);
      if (e.follow) e.mesh.position.copy(e.follow).y += e.dy ?? 0;
      if (e.kind === 'burst') {
        e.mesh.scale.setScalar(e.r0 + (e.r1 - e.r0) * Math.sqrt(k));
        e.mesh.material.opacity = e.alpha * (1 - k);
      } else if (e.kind === 'ring') {
        e.mesh.scale.setScalar(e.r0 + (e.r1 - e.r0) * k);
        e.mesh.material.opacity = e.alpha * (1 - k);
      } else if (e.kind === 'zone') {
        const fade = Math.min(1, e.t / 0.2, (e.max - e.t) / 0.4);
        e.mesh.material.opacity = e.alpha * Math.max(0, fade) * (0.8 + 0.2 * Math.sin(e.t * 9));
        e.mesh.rotation.y += dt * (e.spin ?? 0.5);
      }
      if (e.t >= e.max) {
        e.mesh.visible = false;
        this.pools[e.kind].push(e.mesh);
        this.live.splice(i, 1);
      }
    }
  }

  _mesh(kind) {
    let m = this.pools[kind].pop();
    if (!m) {
      const mat = new MeshBasicMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false });
      m = new Mesh(kind === 'burst' ? this.geo.sphere : kind === 'ring' ? this.geo.ring : this.geo.zone, mat);
      if (kind === 'ring') m.rotation.x = Math.PI / 2;
      m.frustumCulled = false;
      this.root.add(m);
    }
    m.visible = true;
    return m;
  }

  burst(pos, radius, color, life = 0.35, alpha = 0.9) {
    const m = this._mesh('burst');
    m.position.copy(pos);
    m.material.color.set(color).multiplyScalar(2);
    this.live.push({ kind: 'burst', mesh: m, t: 0, max: life, r0: radius * 0.2, r1: radius, alpha });
  }

  ring(pos, radius, color, life = 0.4) {
    const m = this._mesh('ring');
    m.position.copy(pos);
    m.material.color.set(color).multiplyScalar(3);
    this.live.push({ kind: 'ring', mesh: m, t: 0, max: life, r0: 0.3, r1: radius, alpha: 1 });
  }

  // cilindro translúcido (fumaça, veneno, fogo, serra); follow: Vector3 que ele acompanha
  zone(pos, radius, color, dur, { height = 2.4, alpha = 0.22, follow = null, spin = 0.5 } = {}) {
    const m = this._mesh('zone');
    m.position.copy(pos);
    m.position.y += height / 2;
    m.scale.set(radius, height, radius);
    m.material.color.set(color);
    const e = { kind: 'zone', mesh: m, t: 0, max: dur, alpha, follow, dy: height / 2, spin };
    this.live.push(e);
    return e;
  }

  // malha simples de objeto do mundo (mina, torreta, drone, holograma)
  prop(kind, color) {
    const g = new Group();
    const glow = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(3), toneMapped: false });
    const dark = new MeshBasicMaterial({ color: 0x15151f });
    if (kind === 'mine') {
      const base = new Mesh(new CylinderGeometry(0.22, 0.26, 0.08, 10), dark);
      const led = new Mesh(new CylinderGeometry(0.07, 0.07, 0.1, 8), glow);
      led.position.y = 0.05;
      g.add(base, led);
    } else if (kind === 'turret') {
      const leg = new Mesh(new CylinderGeometry(0.05, 0.25, 0.7, 6), dark);
      leg.position.y = 0.35;
      const head = new Mesh(new BoxGeometry(0.35, 0.25, 0.45), dark);
      head.position.y = 0.8;
      const eye = new Mesh(new BoxGeometry(0.2, 0.06, 0.05), glow);
      eye.position.set(0, 0.82, 0.23);
      const barrel = new Mesh(new CylinderGeometry(0.04, 0.04, 0.5, 6), glow);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.78, 0.4);
      g.add(leg, head, eye, barrel);
      g.userData.head = head;
    } else if (kind === 'drone') {
      const body = new Mesh(new SphereGeometry(0.16, 10, 8), dark);
      const ring = new Mesh(new TorusGeometry(0.24, 0.025, 6, 20), glow);
      ring.rotation.x = Math.PI / 2;
      g.add(body, ring);
    } else if (kind === 'decoy') {
      const mat = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(1.5), transparent: true, opacity: 0.45, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
      const body = new Mesh(new CylinderGeometry(0.22, 0.18, 1.1, 10), mat);
      body.position.y = 1.15;
      const head = new Mesh(new SphereGeometry(0.15, 10, 8), mat);
      head.position.y = 1.85;
      const legs = new Mesh(new CylinderGeometry(0.16, 0.1, 0.9, 8), mat);
      legs.position.y = 0.45;
      g.add(body, head, legs);
    } else if (kind === 'bubble') {
      const mat = new MeshBasicMaterial({ color: new Color(color), transparent: true, opacity: 0.18, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
      const s = new Mesh(new IcosahedronGeometry(1.15, 2), mat);
      s.position.y = 1.05;
      s.scale.set(0.9, 1.1, 0.9);
      g.add(s);
      g.userData.mat = mat;
    }
    this.root.add(g);
    return g;
  }

  remove(obj) {
    this.root.remove(obj);
  }

  // ---------- números de dano ----------
  number(pos, text, cls = '') {
    let el = this.numbers.find((n) => n.t >= n.max)?.el;
    let n;
    if (el) n = this.numbers.find((x) => x.el === el);
    else {
      el = document.createElement('div');
      el.className = 'dmg';
      this.numLayer.appendChild(el);
      n = { el };
      this.numbers.push(n);
    }
    el.textContent = text;
    el.className = `dmg ${cls}`;
    n.pos = pos.clone();
    n.pos.x += (Math.random() - 0.5) * 0.6;
    n.t = 0;
    n.max = 0.9;
  }

  updateNumbers(dt) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (const n of this.numbers) {
      if (n.t >= n.max) {
        n.el.style.display = 'none';
        continue;
      }
      n.t += dt;
      n.pos.y += dt * 1.2;
      _p.copy(n.pos).project(this.camera);
      if (_p.z > 1) {
        n.el.style.display = 'none';
        continue;
      }
      n.el.style.display = 'block';
      n.el.style.opacity = String(Math.min(1, (n.max - n.t) * 3));
      n.el.style.transform = `translate(${((_p.x + 1) / 2) * w}px, ${((1 - _p.y) / 2) * h}px) translate(-50%, -50%)`;
    }
  }
}
