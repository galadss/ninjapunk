import {
  BoxGeometry, CapsuleGeometry, CylinderGeometry, Euler, Group, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, Quaternion, SphereGeometry, TorusGeometry,
} from 'three';

// Esqueleto procedural do ninja: ~20 juntas (Object3D) com segmentos low-poly feitos em código.
// Convenção: o corpo olha para +Z, +Y é cima; ossos de membro "pendem" ao longo de -Y local.
// Cada junta tem limites anatômicos (Euler local) aplicados depois da animação e do IK.
export const DIM = {
  pelvis: 0.98, // altura da pelve em pé (raiz nos pés)
  thigh: 0.44,
  shin: 0.42,
  ankle: 0.075, // altura do tornozelo acima da sola
  heel: 0.06, // calcanhar atrás do tornozelo
  ball: 0.12, // base dos dedos à frente do tornozelo
  hipW: 0.1,
  upperArm: 0.29,
  foreArm: 0.27,
  shoulderW: 0.2,
};
DIM.leg = DIM.thigh + DIM.shin;
DIM.arm = DIM.upperArm + DIM.foreArm;

// [ordem, [xmin,xmax], [ymin,ymax], [zmin,zmax]] em radianos. z dos lados é espelhado (s).
// +x num membro = gira a ponta para trás (-Z).
const LIMITS = {
  spine0: ['XYZ', [-0.45, 0.6], [-0.4, 0.4], [-0.3, 0.3]],
  spine1: ['XYZ', [-0.45, 0.6], [-0.4, 0.4], [-0.3, 0.3]],
  chest: ['XYZ', [-0.45, 0.6], [-0.4, 0.4], [-0.3, 0.3]],
  neck: ['XYZ', [-0.6, 0.7], [-0.7, 0.7], [-0.4, 0.4]],
  head: ['XYZ', [-0.6, 0.6], [-0.7, 0.7], [-0.35, 0.35]],
  thigh: ['XZY', [-2.2, 0.7], [-0.7, 0.7], [-0.35, 1.1]], // z: + = abre para fora (lado +X)
  shin: ['XZY', [0, 2.6], [-0.15, 0.15], [-0.08, 0.08]],
  foot: ['XZY', [-0.95, 0.85], [-0.35, 0.35], [-0.35, 0.35]],
  toe: ['XZY', [-1.0, 0.35], [-0.05, 0.05], [-0.05, 0.05]], // − = dedos dobram para cima (impulso)
  upperArm: ['XZY', [-3.1, 1.4], [-1.6, 1.6], [-0.6, 3.0]], // x: − = braço à frente; z: + = abre
  foreArm: ['XZY', [-2.65, 0], [-1.4, 1.4], [-0.08, 0.08]],
  hand: ['XZY', [-1.2, 1.2], [-0.4, 0.4], [-0.5, 0.5]],
};

const _e = new Euler();
const _q = new Quaternion();

export class Rig {
  constructor() {
    const suit = new MeshStandardMaterial({ color: 0x24243a, roughness: 0.42, metalness: 0.45, emissive: 0x070914 });
    const trim = new MeshStandardMaterial({ color: 0x3a3a52, roughness: 0.3, metalness: 0.75, emissive: 0x0a0a16 });
    const visorMat = new MeshBasicMaterial({ color: 0x00e5ff });
    visorMat.color.multiplyScalar(4); // HDR -> bloom
    const glow = new MeshBasicMaterial({ color: 0xff1fc4 });
    glow.color.multiplyScalar(2.2);
    const blade = new MeshBasicMaterial({ color: 0x00e5ff });
    blade.color.multiplyScalar(3);
    const amber = new MeshBasicMaterial({ color: 0xffa020 });
    amber.color.multiplyScalar(2.5);
    this.materials = { suit, trim, visorMat, glow, blade, amber };

    const j = (name, parent, x, y, z) => {
      const g = new Group();
      g.name = name;
      g.position.set(x, y, z);
      parent.add(g);
      g.userData.rest = g.position.clone();
      return g;
    };
    // segmento afunilado pendendo de -Y a partir da junta
    const seg = (parent, len, r0, r1, mat, sx = 1, sz = 1) => {
      const geo = new CylinderGeometry(r0, r1, len, 8, 1);
      geo.translate(0, -len / 2, 0);
      geo.scale(sx, 1, sz);
      const m = new Mesh(geo, mat);
      parent.add(m);
      return m;
    };

    this.root = new Group(); // nos pés, orientada pelo animador
    this.pivot = j('pivot', this.root, 0, 1, 0); // centro de giros (mortal, rolamento, saca-rolha)
    this.hips = j('hips', this.pivot, 0, DIM.pelvis - 1, 0);
    const pelvisMesh = new Mesh(new CapsuleGeometry(0.13, 0.12, 4, 8), suit);
    pelvisMesh.rotation.z = Math.PI / 2;
    pelvisMesh.scale.set(1, 1.05, 0.8);
    this.hips.add(pelvisMesh);
    const belt = new Mesh(new TorusGeometry(0.17, 0.025, 6, 18), trim);
    belt.rotation.x = Math.PI / 2;
    belt.position.y = 0.06;
    belt.scale.set(1, 0.75, 1);
    this.hips.add(belt);

    // coluna: abdômen -> peito
    this.spine0 = j('spine0', this.hips, 0, 0.1, 0);
    const abs = new Mesh(new CapsuleGeometry(0.13, 0.08, 4, 8), suit);
    abs.position.y = 0.08;
    abs.scale.set(1.05, 1, 0.75);
    this.spine0.add(abs);
    this.spine1 = j('spine1', this.spine0, 0, 0.14, 0);
    this.chest = j('chest', this.spine1, 0, 0.14, 0);
    const torso = new Mesh(new CapsuleGeometry(0.16, 0.14, 4, 10), suit);
    torso.position.y = 0.1;
    torso.scale.set(1.25, 1, 0.78);
    this.chest.add(torso);
    const plate = new Mesh(new BoxGeometry(0.26, 0.14, 0.05), trim);
    plate.position.set(0, 0.14, 0.12);
    plate.rotation.x = -0.12;
    this.chest.add(plate);
    const core = new Mesh(new BoxGeometry(0.05, 0.05, 0.02), visorMat);
    core.position.set(0, 0.13, 0.15);
    this.chest.add(core);
    this.defaultDecor = { torso: [plate, core], head: [], weapon: [] };
    // katana nas costas
    const sword = new Group();
    const hilt = new Mesh(new BoxGeometry(0.04, 0.22, 0.04), trim);
    hilt.position.y = 0.52;
    const sb = new Mesh(new BoxGeometry(0.025, 0.85, 0.05), blade);
    sword.add(hilt, sb);
    sword.position.set(0, 0.05, -0.17);
    sword.rotation.z = 0.7;
    this.chest.add(sword);
    this.defaultDecor.weapon.push(sword);

    this.neck = j('neck', this.chest, 0, 0.26, 0);
    seg(this.neck, 0.1, 0.05, 0.055, suit).rotation.x = Math.PI; // pescoço para cima
    const band = new Mesh(new TorusGeometry(0.075, 0.025, 6, 16), glow);
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.04;
    this.neck.add(band);
    this.head = j('head', this.neck, 0, 0.1, 0);
    const skull = new Mesh(new SphereGeometry(0.115, 16, 12), suit);
    skull.position.set(0, 0.1, 0.01);
    skull.scale.set(0.95, 1.1, 1.05);
    this.head.add(skull);
    const visor = new Mesh(new BoxGeometry(0.19, 0.04, 0.07), visorMat);
    visor.position.set(0, 0.12, 0.09);
    this.head.add(visor);
    const fin = new Mesh(new BoxGeometry(0.02, 0.06, 0.16), trim);
    fin.position.set(0, 0.22, -0.01);
    this.head.add(fin);
    this.defaultDecor.head.push(skull, visor, fin);
    this.scarfAnchor = j('scarfAnchor', this.neck, 0, 0.05, -0.08);

    // braços
    this.arms = [];
    this.legs = [];
    for (const s of [1, -1]) {
      const clav = j('clav', this.chest, s * 0.07, 0.2, 0);
      const upper = j('upperArm', clav, s * (DIM.shoulderW - 0.07), 0, 0);
      const pad = new Mesh(new SphereGeometry(0.07, 10, 8), trim);
      pad.scale.set(1.1, 0.8, 1);
      upper.add(pad);
      seg(upper, DIM.upperArm, 0.05, 0.04, suit);
      const fore = j('foreArm', upper, 0, -DIM.upperArm, 0);
      seg(fore, DIM.foreArm, 0.04, 0.032, trim);
      const launcher = new Mesh(new BoxGeometry(0.06, 0.08, 0.07), trim);
      launcher.position.set(0, -DIM.foreArm + 0.06, 0);
      fore.add(launcher);
      const ledA = new Mesh(new BoxGeometry(0.015, 0.05, 0.075), s > 0 ? visorMat : glow);
      ledA.position.set(s * 0.032, -DIM.foreArm + 0.06, 0);
      fore.add(ledA);
      const hand = j('hand', fore, 0, -DIM.foreArm, 0);
      const palm = new Mesh(new BoxGeometry(0.06, 0.09, 0.03), suit);
      palm.position.y = -0.05;
      hand.add(palm);
      this.arms.push({ s, clav, upper, fore, hand });

      const thigh = j('thigh', this.hips, s * DIM.hipW, -0.05, 0);
      seg(thigh, DIM.thigh, 0.085, 0.058, suit, 1, 0.95);
      const shin = j('shin', thigh, 0, -DIM.thigh, 0);
      const knee = new Mesh(new BoxGeometry(0.08, 0.09, 0.05), trim);
      knee.position.set(0, -0.02, 0.05);
      shin.add(knee);
      seg(shin, DIM.shin, 0.056, 0.038, suit, 1, 1.05);
      const stripe = new Mesh(new BoxGeometry(0.012, 0.22, 0.012), amber);
      stripe.position.set(s * 0.05, -0.2, 0.0);
      shin.add(stripe);
      const foot = j('foot', shin, 0, -DIM.shin, 0);
      // sola do calcanhar à base dos dedos; os dedos têm junta própria (rolagem no impulso)
      const sole = new Mesh(new BoxGeometry(0.085, 0.06, 0.18), trim);
      sole.position.set(0, -DIM.ankle + 0.03, DIM.ball - 0.09);
      foot.add(sole);
      const toe = j('toe', foot, 0, -DIM.ankle, DIM.ball);
      const toeMesh = new Mesh(new BoxGeometry(0.08, 0.045, 0.065), trim);
      toeMesh.position.set(0, 0.0225, 0.032);
      toe.add(toeMesh);
      this.legs.push({ s, thigh, shin, foot, toe });
    }

    // dispositivos de gancho na cintura (de onde saem os cabos)
    this.gear = [];
    for (const s of [1, -1]) {
      const g = j('gear', this.hips, s * 0.2, 0.0, -0.02);
      const box = new Mesh(new BoxGeometry(0.07, 0.1, 0.16), trim);
      g.add(box);
      const led = new Mesh(new BoxGeometry(0.075, 0.02, 0.1), s > 0 ? glow : visorMat);
      led.position.y = 0.035;
      g.add(led);
      this.gear.push(g);
    }

    this.joints = [];
    this.root.traverse((o) => {
      if (o.isGroup && o !== this.root) {
        o.userData.restQ = o.quaternion.clone();
        this.joints.push(o);
      }
    });
    this.root.traverse((o) => {
      if (o.isMesh) o.castShadow = false;
    });
  }

  // aplica os limites anatômicos; devolve a maior violação corrigida (rad)
  // armIk[i]: braço guiado por IK (cabo, alça, parede) fica fora do limite do ombro, para a mão não sair do alvo
  clampAll(armIk = null) {
    this._armIk = armIk;
    let worst = 0;
    const chk = (o, key, s = 1) => {
      const L = LIMITS[key];
      _e.setFromQuaternion(o.quaternion, L[0]);
      let bad = 0;
      const zr = s > 0 ? L[3] : [-L[3][1], -L[3][0]];
      const cx = Math.min(L[1][1], Math.max(L[1][0], _e.x));
      const cy = Math.min(L[2][1], Math.max(L[2][0], _e.y));
      const cz = Math.min(zr[1], Math.max(zr[0], _e.z));
      bad = Math.max(Math.abs(cx - _e.x), Math.abs(cy - _e.y), Math.abs(cz - _e.z));
      if (bad > 1e-5) {
        _e.set(cx, cy, cz, L[0]);
        o.quaternion.setFromEuler(_e);
      }
      worst = Math.max(worst, bad);
    };
    chk(this.spine0, 'spine0');
    chk(this.spine1, 'spine1');
    chk(this.chest, 'chest');
    chk(this.neck, 'neck');
    chk(this.head, 'head');
    for (const l of this.legs) {
      chk(l.thigh, 'thigh', l.s);
      chk(l.shin, 'shin', l.s);
      chk(l.foot, 'foot', l.s);
      chk(l.toe, 'toe', l.s);
    }
    for (let i = 0; i < this.arms.length; i++) {
      const a = this.arms[i];
      if (!armIk || !armIk[i]) chk(a.upper, 'upperArm', a.s);
      chk(a.fore, 'foreArm', a.s);
      chk(a.hand, 'hand', a.s);
    }
    return worst;
  }

  // maior violação atual sem corrigir (para os testes)
  limitViolation() {
    const saved = this.joints.map((o) => _q.copy(o.quaternion).clone());
    const w = this.clampAll(this._armIk);
    this.joints.forEach((o, i) => o.quaternion.copy(saved[i]));
    return w;
  }
}

export { LIMITS };
