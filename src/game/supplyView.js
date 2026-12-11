import { AdditiveBlending, BoxGeometry, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, OctahedronGeometry, TorusGeometry, Vector3 } from 'three';
import { SUPPLY_KINDS, partInfo } from './supply.js';
import { PART_NAMES } from './catalog.js';

// Desenho das caixas de suprimento: caixote escuro com faixas de neon da cor do tipo, um ícone
// girando em cima, feixe de luz nos lançamentos aéreos (que caem do céu) e marcadores na tela.
const _v = new Vector3();
const crateGeo = new BoxGeometry(1, 1, 1);
const stripGeo = new BoxGeometry(1.02, 0.08, 1.02);
const darkMat = new MeshStandardMaterial({ color: 0x1a1a24, roughness: 0.5, metalness: 0.6 });

function iconFor(kind, mat) {
  const g = new Group();
  if (kind === 'ammo') {
    for (let i = -1; i <= 1; i++) {
      const c = new Mesh(new CylinderGeometry(0.05, 0.05, 0.3, 6), mat);
      c.position.x = i * 0.12;
      g.add(c);
    }
  } else if (kind === 'heal') {
    g.add(new Mesh(new BoxGeometry(0.34, 0.1, 0.1), mat), new Mesh(new BoxGeometry(0.1, 0.34, 0.1), mat));
  } else if (kind === 'shield') {
    g.add(new Mesh(new TorusGeometry(0.16, 0.035, 6, 6), mat));
  } else if (kind === 'part:head') {
    g.add(new Mesh(new BoxGeometry(0.26, 0.22, 0.24), mat));
    const v = new Mesh(new BoxGeometry(0.28, 0.05, 0.05), mat);
    v.position.set(0, 0.02, 0.13);
    g.add(v);
  } else if (kind === 'part:armL' || kind === 'part:armR') {
    const u = new Mesh(new BoxGeometry(0.12, 0.26, 0.12), mat);
    u.position.y = 0.14;
    const f = new Mesh(new BoxGeometry(0.15, 0.24, 0.15), mat);
    f.position.y = -0.12;
    g.add(u, f);
    g.rotation.z = kind === 'part:armL' ? 0.35 : -0.35;
  } else if (kind === 'part:legs') {
    for (const x of [-0.09, 0.09]) {
      const l = new Mesh(new BoxGeometry(0.1, 0.44, 0.12), mat);
      l.position.x = x;
      g.add(l);
    }
  } else {
    g.add(new Mesh(new OctahedronGeometry(0.2), mat));
  }
  return g;
}

export class SupplyView {
  constructor(scene, camera, groundAt) {
    this.scene = scene;
    this.camera = camera;
    this.groundAt = groundAt;
    this.items = new Map();
    this.root = new Group();
    scene.add(this.root);
    this.layer = document.createElement('div');
    this.layer.className = 'supply-marks';
    document.body.appendChild(this.layer);
    this.visible = true;
  }

  apply(events) {
    for (const e of events) {
      if (e.type === 'spawn') this._spawn(e.box);
      else this._remove(e.box.id);
    }
  }

  _spawn(b) {
    if (this.items.has(b.id)) return;
    const k = SUPPLY_KINDS[b.kind];
    const big = b.kind === 'drop';
    const small = b.kind === 'loot';
    const s = big ? 1.3 : small ? 0.55 : 0.85;
    const g = new Group();
    const glow = new MeshBasicMaterial({ color: new Color(k.color).multiplyScalar(3), toneMapped: false });
    const crate = new Mesh(crateGeo, darkMat);
    crate.scale.setScalar(s);
    crate.position.y = s / 2;
    g.add(crate);
    for (const y of [0.15, 0.85]) {
      const st = new Mesh(stripGeo, glow);
      st.scale.setScalar(s);
      st.position.y = s * y;
      g.add(st);
    }
    const part = b.kind === 'part';
    if (part) {
      crate.scale.set(0.7, 0.18, 0.7); // peça: base baixa com o holograma da peça girando em cima
      crate.position.y = 0.09;
      for (const c of g.children.slice(1)) c.visible = false;
    }
    const icon = iconFor(b.kind === 'drop' || b.kind === 'loot' ? 'drop' : part ? `part:${b.part?.slot}` : b.kind, glow);
    if (part) icon.scale.setScalar(1.8);
    icon.position.y = s + 0.45;
    g.add(icon);
    let beam = null;
    if (big) {
      beam = new Mesh(new CylinderGeometry(0.25, 0.25, 120, 8, 1, true), new MeshBasicMaterial({ color: new Color(k.color), transparent: true, opacity: 0.35, blending: AdditiveBlending, depthWrite: false, toneMapped: false }));
      beam.position.y = 60;
      g.add(beam);
    }
    const y = this.groundAt(b.x, b.z);
    g.position.set(b.x, y, b.z);
    this.root.add(g);
    const mark = document.createElement('div');
    mark.className = `smark ${b.kind}`;
    mark.style.setProperty('--c', `#${k.color.toString(16).padStart(6, '0')}`);
    const info = part ? partInfo(b.part) : null;
    mark.innerHTML = info ? `<i></i><b>${PART_NAMES[b.part.slot]}: ${info.name}</b><span></span>` : `<i></i><span></span>`;
    this.layer.appendChild(mark);
    this.items.set(b.id, { b, g, icon, beam, y, mark, dist: mark.querySelector('span'), t: Math.random() * 6 });
  }

  _remove(id) {
    const it = this.items.get(id);
    if (!it) return;
    this.root.remove(it.g);
    it.mark.remove();
    this.items.delete(id);
  }

  clear() {
    for (const id of [...this.items.keys()]) this._remove(id);
  }

  update(dt, playerPos, show = true) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.layer.style.display = show ? '' : 'none';
    for (const it of this.items.values()) {
      it.t += dt;
      it.icon.rotation.y = it.t * 2;
      it.icon.position.y = (it.b.kind === 'drop' ? 1.3 : it.b.kind === 'loot' ? 0.55 : it.b.kind === 'part' ? 0.5 : 0.85) + 0.45 + Math.sin(it.t * 3) * 0.08;
      // lançamento aéreo: cai do céu (b.fall s até o chão)
      const fall = it.b.fall ?? 0;
      it.g.position.y = it.y + fall * fall * 4;
      if (it.beam) it.beam.material.opacity = 0.25 + 0.1 * Math.sin(it.t * 4);
      if (!show) continue;
      _v.set(it.b.x, it.g.position.y + 1.6, it.b.z);
      const d = _v.distanceTo(playerPos);
      const far = it.b.kind === 'drop' ? 600 : it.b.kind === 'part' ? 45 : 70;
      if (d > far) {
        it.mark.style.display = 'none';
        continue;
      }
      _v.project(this.camera);
      if (_v.z > 1) {
        it.mark.style.display = 'none';
        continue;
      }
      it.mark.style.display = 'block';
      it.mark.style.transform = `translate(${((_v.x + 1) / 2) * w}px, ${((1 - _v.y) / 2) * h}px) translate(-50%, -100%)`;
      it.mark.style.opacity = String(Math.min(1, 1.6 - d / far));
      const txt = `${Math.round(d)} m`;
      if (it.dist.textContent !== txt) it.dist.textContent = txt;
    }
  }
}
