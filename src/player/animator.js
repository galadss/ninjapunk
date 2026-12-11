import {
  AdditiveBlending, DataTexture, DoubleSide, BufferAttribute, BufferGeometry, CylinderGeometry, Euler, Group, Matrix4,
  Mesh, MeshBasicMaterial, Points, PointsMaterial, Quaternion, SphereGeometry, Vector3,
} from 'three';
import { CONFIG } from '../config.js';
import { HOOK_OFF, SWING_OFF } from './cables.js';
import { CLOTH_VIEW, Cloth } from './cloth.js';
import { setWorldQuaternion, solveTwoBone } from './ik.js';
import { DIM } from './rig.js';
import { D2R, gaitParams, gaitWeights, legAngles, legFK, mix } from './gait.js';
import { sfx } from '../audio/bus.js';

// Animação procedural em camadas sobre o esqueleto:
//  1. orientação da raiz por modo (chão, parede, balanço, gancho...) + giros no pivô
//  2. pose FK por modo, misturada por slerp (crossfade)
//  3. passada guiada pela distância percorrida: pé de apoio fica cravado no mundo, pé em
//     balanço faz um arco até o ponto previsto de pouso (sem deslizar)
//  4. IK de duas juntas nos pés (chão, rampas, escadas, parede) e nas mãos (cabo, parede)
//  5. molas: altura da pelve, inclinação por aceleração e curva, cabeça segue a câmera
//  6. limites anatômicos aplicados por último; cachecol em verlet; cabos e partículas
const P = CONFIG.player;
const TAU = Math.PI * 2;
const _Y = new Vector3(0, 1, 0);
const _X = new Vector3(1, 0, 0);
const _fk = { y: 0, z: 0 };
const _fk0 = new Vector3();
const _fk1 = new Vector3();
const _sw = new Vector3();
const _e = new Euler();
const _m = new Matrix4();
const _q = new Quaternion();
const _q2 = new Quaternion();
const _qTarget = new Quaternion();
const _qBal = new Quaternion();
const _qMix = new Quaternion();
const _up = new Vector3();
const _fwd = new Vector3();
const _right = new Vector3();
const _v = new Vector3();
const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _t = new Vector3();
const _pole = new Vector3();
const _n = new Vector3();
const _off = new Vector3();
const _vel = new Vector3();
const _fu = new Vector3();
const _ff = new Vector3();
const _fr = new Vector3();
// poses-chave do voo (graus): [quadril, joelho, flexão plantar] x 2 pernas, [ombro, cotovelo,
// abdução] x 2 braços, coluna, pescoço. Ver a seção "Pulo" do estudo de biomecânica.
const AIR = {
  takeoff: [0, 5, 40, 0, 5, 40, 160, 30, 15, 160, 30, 15, -3, -10],
  rise: [35, 50, 20, 35, 50, 20, 90, 40, 35, 90, 40, 35, 7, 0],
  apex: [45, 70, 15, 45, 70, 15, 75, 45, 50, 75, 45, 50, 9, 5],
  fall: [25, 25, 25, 25, 25, 25, 55, 35, 45, 55, 35, 45, 3, 0],
  land: [40, 25, 20, 40, 25, 20, 50, 40, 35, 50, 40, 35, 10, 0],
  // pulo correndo: perna/braço 0 = lado da perna de impulso, 1 = lado da perna livre
  runTakeoff: [-10, 5, 40, 90, 90, 10, 120, 90, 10, -50, 40, 10, 3, -5],
  runMid: [10, 75, 25, 60, 55, 15, 60, 70, 30, -10, 50, 30, 8, 0],
};
const _pose = new Float32Array(14);
const _pose2 = new Float32Array(14);
function lerpPose(out, a, b, t) {
  for (let i = 0; i < 14; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}
// troca os lados para que o índice 0 seja a perna de impulso j
function remap(out, src, j) {
  out.set(src);
  if (j === 1) {
    for (const o of [0, 6]) for (let k = 0; k < 3; k++) [out[o + k], out[o + 3 + k]] = [src[o + 3 + k], src[o + k]];
  }
  return out;
}
const smooth = (t) => t * t * (3 - 2 * t);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// ciclo da passada (cadência, fração de apoio) e curvas das juntas: ver gait.js
export { gaitParams };

class Limb {
  constructor(side, off) {
    this.side = side;
    this.off = off;
    this.pos = new Vector3();
    this.from = new Vector3();
    this.fromL = new Vector3();
    this.to = new Vector3();
    this.n = new Vector3(0, 1, 0);
    this.planted = true;
    this.settle = -1;
    this.t = 0;
    this.pitch = 0; // inclinação do pé (graus, + = ponta para cima)
    this.ik = new Vector3(); // alvo do tornozelo (com a rolagem calcanhar -> dedos)
  }
}

export class Animator {
  constructor(rig, player) {
    this.rig = rig;
    this.player = player;
    this.targets = new Map(rig.joints.map((j) => [j, new Quaternion()]));
    this.feet = rig.legs.map((l, i) => new Limb(l.s, i * 0.5));
    this.hands = rig.arms.map((a, i) => new Limb(a.s, i * 0.5 + 0.25));
    this.mode = 'ground';
    this.prevMode = '';
    this.phase = 0;
    this.climbPhase = 0;
    this.ikW = 0;
    this.handW = [0, 0];
    this.pelvisY = DIM.pelvis;
    this.pelvisV = 0;
    this.offset = new Vector3();
    this.lean = 0;
    this.leanV = 0;
    this.bank = 0;
    this.spin = 0;
    this.back = 0; // 0..1: andando de costas (mirando)
    this.prevHeading = 0;
    this.grade = 0;
    this.gaitW = gaitWeights(0);
    this.lateral = 0.11;
    this.hipShift = 0;
    this.hipShiftT = 0;
    this.jumpKick = false; // saiu do chão por um pulo (decolagem com extensão tripla)
    this.jumpRun = false; // pulo correndo (um pé) ou parado (dois pés)
    this.jumpLeg = 0; // perna de impulso no pulo correndo
    this.wallFwd = new Vector3(0, 1, 0);
    this.prevVel = new Vector3();
    this.initialized = false;
    this.stats = { footErr: 0, stanceSlip: 0, limit: 0 };
    this._prevFoot = [new Vector3(), new Vector3()];
    this._wasPlanted = [false, false];
    this._prevPitch = [0, 0];
    this.fx = new Group();
    this._buildFx();
  }

  // ---------------- efeitos em espaço de mundo ----------------
  _buildFx() {
    const mats = this.rig.materials;
    // cachecol: duas fitas de tecido (3 x 18 partículas cada, afinando na ponta)
    const scarfMat = mats.glow; // a aparência pinta este material com o neon do perfil
    scarfMat.side = DoubleSide;
    this.scarf = [-1, 1].map((s) => {
      const cloth = new Cloth({
        cols: 3, rows: 18, width: 0.075, length: 0.78, taper: 0.55, inertia: 0.72, drag: 2.2, flutter: 1.4,
        iterations: 5, material: scarfMat,
        pins: (c, out) => out.copy(this._scarfBase).addScaledVector(this._scarfRight, s * 0.045 + (c - 1) * 0.034),
      });
      this.fx.add(cloth.mesh);
      // segs: o que a aparência mostra/esconde (antes eram caixinhas; agora a malha do tecido)
      return { s, cloth, segs: [cloth.mesh] };
    });
    this._scarfBase = new Vector3();
    this._scarfRight = new Vector3();
    this.cloak = null;
    this.cloakSpec = null;
    // cabos: balanço (punho) e dois ganchos (cintura)
    const cableMat = (hex, k) => {
      const m = new MeshBasicMaterial({ color: hex });
      m.color.multiplyScalar(k);
      return m;
    };
    const cgeo = new CylinderGeometry(0.014, 0.014, 1, 5, 1);
    cgeo.rotateX(Math.PI / 2);
    const dot = new SphereGeometry(0.09, 8, 6);
    this.cables = [cableMat(0xbff8ff, 3), cableMat(0xff1fc4, 3), cableMat(0xffa020, 3)].map((mat) => {
      const line = new Mesh(cgeo, mat);
      const tip = new Mesh(dot, mat);
      line.visible = tip.visible = false;
      line.frustumCulled = tip.frustumCulled = false;
      this.fx.add(line, tip);
      return { line, tip };
    });
    // partículas: jatos de gás e faíscas do slide
    const N = 160;
    this.parts = { n: N, pos: new Float32Array(N * 3), col: new Float32Array(N * 3), vel: new Float32Array(N * 3), life: new Float32Array(N), next: 0 };
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.parts.pos, 3));
    geo.setAttribute('color', new BufferAttribute(this.parts.col, 3));
    // sprite redondo com borda suave (gerado em código)
    const S = 32;
    const px = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const d = Math.hypot(x - S / 2 + 0.5, y - S / 2 + 0.5) / (S / 2);
        const a = Math.max(0, 1 - d) ** 2;
        px.set([255, 255, 255, Math.round(a * 255)], (y * S + x) * 4);
      }
    }
    const tex = new DataTexture(px, S, S);
    tex.needsUpdate = true;
    const pts = new Points(geo, new PointsMaterial({ size: 0.22, map: tex, vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending }));
    pts.frustumCulled = false;
    this.fx.add(pts);
    this.partsMesh = pts;
  }

  // ---------------- quadro ----------------
  update(dt, physics, cam) {
    const pl = this.player;
    const s = pl.state;
    const rig = this.rig;
    const v = pl.velocity;
    const p = pl.position;
    const cab = pl.cables;
    const hs = Math.hypot(v.x, v.z);
    dt = Math.max(dt, 1e-4);

    // ---- modo ----
    let mode;
    if (cab.swing.attached) mode = 'swing';
    else if (cab.anyHook) mode = 'hook';
    else if (s.crawl) mode = 'crawl';
    else if (s.latch) mode = 'latch';
    else if (s.wallRun) mode = 'wall';
    else if (s.slide) mode = 'slide';
    else if (s.roll > 0 && pl.onGround) mode = 'roll';
    else if (pl.onGround) mode = 'ground';
    else if (s.bullet > 0.25) mode = 'bullet'; // saca-rolha no começo; depois o voo balístico assume
    else if (s.flip > 0) mode = 'flip';
    else if (s.glide) mode = 'glide';
    else mode = this._isBallistic(hs, cab) ? 'ballistic' : 'air';
    if (mode !== 'ballistic' && mode !== 'air') this.ballistic = false;
    if (mode !== this.mode) {
      this.prevMode = this.mode;
      this.mode = mode;
      this.modeTime = 0;
      this.modeChanged = true;
      if (mode === 'ground' && ['air', 'flip', 'bullet', 'glide', 'ballistic'].includes(this.prevMode)) {
        // pouso: a pelve desce com a velocidade do impacto e a mola segura (joelho dobra até ~90°)
        this.pelvisV = Math.min(this.pelvisV, -clamp(s.impact, 0, 30) * 0.22);
      }
      if (mode === 'ballistic') this.balLeg = Math.random() < 0.5 ? 0 : 1;
      if (mode === 'air' && this.prevMode !== 'ballistic') {
        // saiu do chão (ou da parede) por um pulo: decolagem com extensão tripla
        const fromFeet = ['ground', 'wall', 'slide', 'crawl', 'latch', 'roll'].includes(this.prevMode);
        this.jumpKick = fromFeet && v.y > 4;
        this.jumpRun = this.jumpKick && hs > 5 && this.prevMode !== 'wall';
        const [f0, f1] = this.feet;
        this.jumpLeg = f0.planted && !f1.planted ? 0 : f1.planted && !f0.planted ? 1 : (f0.t ?? 0) < (f1.t ?? 0) ? 0 : 1;
      }
    } else this.modeChanged = false;
    this.modeTime = (this.modeTime ?? 0) + dt;

    // ---- heading (para onde o corpo olha no chão / ar) ----
    const k = damp(14, dt);
    // faceYaw (combate: mira, alvo travado) manda no corpo; senão o corpo segue a velocidade
    const faceable = mode !== 'wall' && mode !== 'crawl' && mode !== 'latch' && mode !== 'swing' && mode !== 'hook' && mode !== 'slide';
    let back = 0;
    if (pl.faceYaw != null && faceable) {
      // mirando e andando: o tronco fica na mira e o quadril vira até 60° para o lado do movimento;
      // para trás o quadril volta para a mira e as pernas andam de costas
      let target = pl.faceYaw;
      if (mode === 'ground' && hs > 0.8) {
        const d = wrap(Math.atan2(v.x, v.z) - pl.faceYaw);
        const k2 = clamp((hs - 0.8) / 2, 0, 1);
        if (Math.abs(d) <= 1.95) target += clamp(d, -1.05, 1.05) * k2;
        else {
          back = k2;
          target += clamp(wrap(d - Math.PI), -1.05, 1.05) * k2;
        }
      }
      pl.heading += wrap(target - pl.heading) * damp(18, dt);
    } else if (hs > 0.5 && mode !== 'wall' && mode !== 'crawl' && mode !== 'latch') {
      const diff = wrap(Math.atan2(v.x, v.z) - pl.heading);
      pl.heading += diff * damp(mode === 'slide' || mode === 'roll' ? 20 : 12, dt);
    }
    this.back += (back - (this.back ?? 0)) * damp(10, dt);
    const yawRate = wrap(pl.heading - this.prevHeading) / dt;
    this.prevHeading = pl.heading;

    // ---- 1. orientação e posição da raiz ----
    const n = s.wallN;
    let cableH = 0;
    _off.set(0, 0, 0);
    _fwd.set(Math.sin(pl.heading), 0, Math.cos(pl.heading));
    _up.copy(_Y);
    if (mode === 'wall') {
      _up.set(n.x, 0, n.z);
      // frente = direção do movimento no plano da parede (parado, mantém a última)
      _v.set(v.x, v.y, v.z).addScaledVector(_up, -v.dot(_up));
      if (_v.lengthSq() > 0.5) this.wallFwd.copy(_v).normalize();
      else if (this.modeChanged) this.wallFwd.set(0, 1, 0);
      _fwd.copy(this.wallFwd);
      _off.set(-n.x, 0, -n.z).multiplyScalar(P.radius * 0.95);
    } else if (mode === 'crawl' || mode === 'latch') {
      _fwd.set(-n.x, 0, -n.z);
      _off.set(-n.x, 0, -n.z).multiplyScalar(0.2);
    } else if (mode === 'swing') {
      cableH = SWING_OFF;
      _up.set(cab.swing.anchor.x - p.x, cab.swing.anchor.y - p.y - SWING_OFF, cab.swing.anchor.z - p.z).normalize();
      _up.lerp(_Y, 0.15).normalize();
      if (v.lengthSq() > 1) _fwd.copy(v).normalize();
    } else if (mode === 'hook') {
      cableH = HOOK_OFF;
      _a.set(0, 0, 0);
      let cnt = 0;
      for (const h of cab.hooks) if (h.attached) (_a.add(h.anchor), cnt++);
      _a.divideScalar(cnt);
      _up.set(_a.x - p.x, _a.y - p.y - HOOK_OFF, _a.z - p.z).normalize().lerp(_Y, 0.5).normalize();
      if (v.lengthSq() > 4) _fwd.copy(v).normalize();
      else _fwd.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
    } else if (mode === 'slide' && hs > 0.5) {
      _fwd.set(v.x / hs, 0, v.z / hs);
    }
    _fwd.addScaledVector(_up, -_fwd.dot(_up));
    if (_fwd.lengthSq() < 1e-6) _fwd.set(0, 0, 1).addScaledVector(_up, -_up.z);
    _fwd.normalize();
    _right.crossVectors(_up, _fwd);
    _m.makeBasis(_right, _up, _fwd);
    _qTarget.setFromRotationMatrix(_m);
    // inclina para dentro da curva (chão e planando)
    const bankT = mode === 'ground' || mode === 'glide' || mode === 'slide' || mode === 'ballistic' ? clamp(-Math.atan((hs * yawRate) / 26) * 0.7, -0.45, 0.45) : 0;
    this.bank += (bankT - this.bank) * damp(8, dt);
    _q.setFromAxisAngle(_fwd, -this.bank);
    _qTarget.premultiply(_q);
    if (cableH) _off.addScaledVector(_Y, cableH).addScaledVector(_up, -cableH);
    if (!this.initialized) {
      rig.root.quaternion.copy(_qTarget);
      this.offset.copy(_off);
    }
    const rk = mode === 'wall' || mode === 'crawl' || mode === 'latch' || mode === 'swing' || mode === 'hook' ? damp(16, dt) : k;
    rig.root.quaternion.slerp(_qTarget, rk);
    this.offset.lerp(_off, damp(14, dt));
    rig.root.position.copy(p).add(this.offset);
    rig.root.updateMatrixWorld(true);

    // ---- 2. pose FK do modo ----
    for (const j of rig.joints) this.targets.get(j).copy(j.userData.restQ);
    let pivotH = 1;
    let pelvisT = DIM.pelvis;
    let poseRate = 14;
    _q2.identity(); // rotação alvo do pivô
    let pivotSnap = false;
    const runF = clamp((hs - P.walk * 0.6) / (P.run - P.walk * 0.6), 0, 1);
    const L = rig.legs;
    const A = rig.arms;
    const set = (j, x, y = 0, z = 0, order = 'XZY') => this.targets.get(j).setFromEuler(_e.set(x, y, z, order));
    const spine = (x, y = 0, z = 0) => {
      set(rig.spine0, x, y, z, 'XYZ');
      set(rig.spine1, x, y, z, 'XYZ');
      set(rig.chest, x, y, z, 'XYZ');
    };
    // braços relaxados por padrão
    for (const a of A) {
      set(a.upper, 0.05, 0, a.s * 0.12);
      set(a.fore, -0.3);
    }

    // aceleração para frente -> inclinação do tronco (mola)
    _vel.copy(v).sub(this.prevVel).divideScalar(dt);
    this.prevVel.copy(v);
    const accF = _vel.x * _fwd.x + _vel.z * _fwd.z;
    const leanT = clamp(accF * 0.012, -0.25, 0.3);
    this.leanV += ((leanT - this.lean) * 120 - this.leanV * 18) * dt;
    this.lean += this.leanV * dt;

    let feetIk = 0;
    const handT = [0, 0];
    const surf = { kind: 'none' };
    let stepParams = null;

    switch (mode) {
      case 'ground':
      case 'wall': {
        feetIk = 1;
        if (mode === 'ground') {
          surf.kind = 'ground';
          _vel.set(v.x, 0, v.z);
        } else {
          surf.kind = 'plane';
          surf.n = _n.set(n.x, 0, n.z);
          surf.p0 = _c.copy(p).addScaledVector(_n, -P.radius);
          _vel.copy(v).addScaledVector(_n, -v.dot(_n));
        }
        const sp = _vel.length();
        stepParams = { sp };
        // o ciclo chega a 6 passos/s: depois da transição a pose segue a fase sem atraso
        poseRate = 14 + (Math.max(14, 25 / gaitParams(sp, this.grade).T) - 14) * smooth(clamp(this.modeTime / 0.3, 0, 1));
        const w = gaitWeights(sp);
        this.gaitW = w;
        this.lateral = mix(w, (g) => g.lateral);
        const mf = clamp((sp - 0.2) / 1.2, 0, 1); // 0 parado -> 1 em movimento
        // tronco: inclina com a velocidade, a aceleração e a ladeira
        let slopeLean = 0;
        if (mode === 'ground' && pl.surface === 'terrain') {
          const g = physics.world.groundGradient(p.x, p.z, 0.6);
          slopeLean = clamp(g.x * _fwd.x + g.z * _fwd.z, -0.6, 0.6) * 0.35;
        }
        // aterrissagem: absorve com quadril, joelho e tornozelo; tronco e braços vão à frente
        let land = 0;
        if (s.landed > 0 && mode === 'ground') {
          land = clamp(s.impact / 20, 0, 1) * smooth(clamp(s.landed / 0.25, 0, 1));
          pelvisT -= clamp(s.impact * 0.016, 0, 0.36) * smooth(clamp(s.landed / 0.25, 0, 1));
        }
        // fase da perna 0 (contato do pé em u = 0); a perna 1 está meio ciclo à frente
        const cyc = TAU * this.phase;
        const tilt = mix(w, (g) => g.tilt) * D2R * mf;
        const pYaw = -mix(w, (g) => g.pelvis.yaw) * D2R * mf * Math.cos(cyc); // lado da perna que avança vai à frente
        const pRoll = mix(w, (g) => g.pelvis.roll) * D2R * mf * Math.cos(TAU * (this.phase - mix(w, (g) => g.pelvis.rollAt))); // lado do balanço cai
        const tYaw = mix(w, (g) => g.thorax.yaw) * D2R * mf * Math.cos(cyc); // tórax gira ao contrário
        this.hipShiftT = mix(w, (g) => g.pelvis.shift) * mf * Math.cos(TAU * (this.phase - 0.25)); // peso sobre o pé de apoio
        set(rig.hips, tilt, pYaw, pRoll, 'XYZ');
        const lean = mix(w, (g) => g.lean) * D2R * mf * (1 - 1.5 * this.back) + this.lean + slopeLean + land * 0.55;
        const sy = (tYaw - pYaw) / 3;
        const sz = (-pRoll * 0.85) / 3;
        set(rig.spine0, lean * 0.4 - tilt, sy, sz, 'XYZ');
        set(rig.spine1, lean * 0.3, sy, sz, 'XYZ');
        set(rig.chest, lean * 0.3, sy, sz, 'XYZ');
        // cabeça estável: o pescoço desfaz a inclinação e a torção do tórax
        set(rig.neck, -lean * 0.65, -tYaw * 0.6, pRoll * 0.15, 'XYZ');
        set(rig.head, -lean * 0.25, -tYaw * 0.4, 0, 'XYZ');
        if (mode === 'wall' && s.wallMode === 'vertical') set(rig.neck, 0.3, 0, 0, 'XYZ');
        // braços: cada um acompanha a perna do lado oposto (no extremo à frente quando ela pousa)
        const am = mix(w, (g) => g.arm.mid);
        const aa = mix(w, (g) => g.arm.amp);
        const em = mix(w, (g) => g.arm.elbowMid);
        const ea = mix(w, (g) => g.arm.elbowAmp);
        const abd = mix(w, (g) => g.arm.abd);
        const lag = mix(w, (g) => g.arm.lag);
        const bankArm = this.bank;
        for (const a of A) {
          const opp = this.feet[a.s === L[0].s ? 1 : 0];
          const c = Math.cos(TAU * (this.phase + opp.off - lag));
          const S = (am + aa * c) * mf + land * 45;
          const E = 15 + (em + ea * c - 15) * mf + land * 15;
          // na curva o braço de fora abre mais
          const out = abd * D2R + 0.04 + Math.max(0, -a.s * bankArm) * 0.5;
          set(a.upper, -S * D2R, 0, a.s * out);
          set(a.fore, -E * D2R);
          set(a.hand, 0.12 * mf * w.walk * Math.sin(TAU * (this.phase + opp.off - lag - 0.15)));
          set(a.clav, 0, -a.s * 0.06 * c * mf, 0, 'XYZ');
        }
        break;
      }
      case 'slide': {
        pelvisT = 0.42;
        poseRate = 18;
        set(rig.spine0, -0.35, 0, 0, 'XYZ');
        set(rig.spine1, -0.3, 0, 0, 'XYZ');
        set(rig.chest, -0.25, 0.15, 0, 'XYZ');
        set(rig.neck, 0.55, 0, 0, 'XYZ');
        set(rig.head, 0.3, 0, 0, 'XYZ');
        for (const l of L) {
          if (l.s > 0) {
            set(l.thigh, -1.3, 0, 0.08);
            set(l.shin, 0.15);
            set(l.foot, 0.55);
          } else {
            set(l.thigh, -0.15, 0.3, -0.5);
            set(l.shin, 2.3);
            set(l.foot, 0.4);
          }
        }
        set(A[0].upper, -1.0, 0, 0.5);
        set(A[0].fore, -0.5);
        handT[1] = 1; // mão de trás encosta no chão
        break;
      }
      case 'roll': {
        const t = 1 - s.roll / 0.55;
        pivotH = 0.5;
        pelvisT = 0.5;
        pivotSnap = true;
        _q2.setFromAxisAngle(_a.set(1, 0, 0), smooth(t) * TAU);
        this._tuck(set, spine);
        poseRate = 30;
        break;
      }
      case 'flip': {
        const t = 1 - s.flip / 0.45;
        pivotSnap = true;
        _q2.setFromAxisAngle(_a.set(1, 0, 0), smooth(clamp(t, 0, 1)) * TAU);
        this._tuck(set, spine);
        poseRate = 30;
        break;
      }
      case 'bullet': {
        // saca-rolha: corpo alinhado à velocidade, girando no próprio eixo
        const el = Math.atan2(v.y, Math.max(hs, 0.01));
        this.spin += dt * 21 * clamp(s.bullet / 0.6 + 0.2, 0, 1);
        _q2.setFromAxisAngle(_a.set(1, 0, 0), Math.PI / 2 - el);
        _q.setFromAxisAngle(_Y, this.spin);
        _q2.multiply(_q);
        for (const a of A) {
          set(a.upper, 0.35, 0, a.s * 0.12);
          set(a.fore, -0.15);
        }
        for (const l of L) {
          set(l.thigh, 0.08, 0, l.s * 0.04);
          set(l.shin, 0.2);
          set(l.foot, 0.7);
        }
        poseRate = 20;
        break;
      }
      case 'ballistic': {
        // voo balístico (depois do bullet jump, de soltar o balanço/gancho ou de um pulo correndo
        // muito rápido): o corpo deita ao longo da trajetória, como um mergulhador/super-herói
        poseRate = 9;
        _q2.copy(this._ballisticPose(set, spine, v, hs, p, physics));
        break;
      }
      case 'glide': {
        _q2.setFromAxisAngle(_a.set(1, 0, 0), 1.05);
        for (const a of A) {
          set(a.upper, -0.15, 0, a.s * 1.45);
          set(a.fore, -0.15);
        }
        for (const l of L) {
          set(l.thigh, 0.15, 0, l.s * 0.18);
          set(l.shin, 0.35);
          set(l.foot, 0.6);
        }
        set(rig.neck, -0.55, 0, 0, 'XYZ');
        set(rig.head, -0.3, 0, 0, 'XYZ');
        break;
      }
      case 'air': {
        // a decolagem dura poucos quadros: a pose responde bem mais rápido nela
        poseRate = this._airPose(set, spine, v, p, physics) > 0 ? 45 : 16;
        break;
      }
      case 'crawl':
      case 'latch': {
        feetIk = 1;
        handT[0] = handT[1] = 1;
        surf.kind = 'plane';
        surf.n = _n.set(n.x, 0, n.z);
        surf.p0 = _c.copy(p).addScaledVector(_n, -P.radius);
        pelvisT = mode === 'latch' ? 0.78 : 0.9;
        set(rig.neck, -0.35, 0, 0, 'XYZ');
        spine(-0.08);
        break;
      }
      case 'swing': {
        const up = clamp(v.y / 6 * 0.5 + 0.5, 0, 1); // subindo encolhe as pernas
        for (const l of L) {
          set(l.thigh, -0.2 - 1.0 * up + l.s * 0.1, 0, l.s * 0.08);
          set(l.shin, 0.3 + 1.3 * up - l.s * 0.15);
          set(l.foot, 0.4);
        }
        spine(0.05 - 0.1 * up);
        // mão do lado da âncora segura a linha; a outra abre para equilíbrio
        _a.copy(cab.swing.anchor).sub(p);
        // com a arma na mão direita, o cabo fica na esquerda
        const side = pl.gunHand ? 0 : _a.dot(_right) >= 0 ? 0 : 1;
        this.swingHand = side;
        handT[side] = 1;
        const o = A[1 - side];
        set(o.upper, -0.4, 0, o.s * 1.2);
        set(o.fore, -0.6);
        break;
      }
      case 'hook': {
        handT[0] = handT[1] = 1;
        for (const l of L) {
          set(l.thigh, -0.35 + l.s * 0.15, 0, l.s * 0.06);
          set(l.shin, 0.6 - l.s * 0.2);
          set(l.foot, 0.45);
        }
        spine(0.1);
        break;
      }
    }

    // cabeça acompanha a câmera (só quando o corpo está "de pé")
    if (mode === 'ground' || mode === 'air' || mode === 'hook') {
      const camHeading = cam.yaw + Math.PI;
      const d = clamp(wrap(camHeading - pl.heading), -1.3, 1.3);
      const tq = this.targets.get(rig.neck);
      _e.setFromQuaternion(tq, 'XYZ');
      set(rig.neck, _e.x, _e.y + d * 0.45, _e.z, 'XYZ');
      _e.setFromQuaternion(this.targets.get(rig.head), 'XYZ');
      set(rig.head, _e.x - 0.15 * Math.max(0, cam.pitch - 0.3), _e.y + d * 0.45, _e.z, 'XYZ');
    }

    // crossfade das juntas
    const pk = this.initialized ? damp(poseRate, dt) : 1;
    for (const j of rig.joints) {
      if (j === rig.pivot) continue;
      j.quaternion.slerp(this.targets.get(j), pk);
    }
    // camada de combate (golpes, escudo, mira): só braços e tronco, por cima da pose do modo
    if (pl.combatPose) pl.combatPose(rig, dt, mode);
    if (pivotSnap) rig.pivot.quaternion.copy(_q2);
    else rig.pivot.quaternion.slerp(_q2, damp(mode === 'bullet' ? 25 : mode === 'ballistic' ? 7 : 10, dt));
    if (mode !== 'bullet') this.spin = 0;
    rig.pivot.position.y += (pivotH - rig.pivot.position.y) * (pivotSnap ? 1 : damp(14, dt));

    // ---- 3. passada (pés) e alvos dos membros ----
    // saindo do chão o IK solta rápido (os pés acompanham o corpo); voltando, entra suave
    const ikk = damp(feetIk ? 12 : 40, dt);
    this.ikW += (feetIk - this.ikW) * (this.initialized ? ikk : 1);
    if (feetIk && (this.prevIkOff || !this.initialized || this.surfKind !== surf.kind || (this.modeChanged && (mode === 'wall' || this.prevMode === 'wall')))) {
      this._resetLimbs(this.feet, surf, physics, p);
    }
    if (this.modeChanged && (mode === 'crawl' || mode === 'latch')) for (const l of [...this.feet, ...this.hands]) l.init = false;
    this.prevIkOff = !feetIk;
    this.surfKind = surf.kind;

    if (mode === 'ground' || mode === 'wall') this._gait(dt, stepParams.sp, surf, physics, p);
    else if (mode === 'crawl' || mode === 'latch') this._climb(dt, mode, surf, physics, p);
    // alvo do tornozelo: no apoio o pé rola em torno do calcanhar (ponta para cima) ou da base dos dedos
    for (const f of this.feet) this._footTarget(f, mode);

    // pelve: altura com mola e limite de alcance das pernas
    let bobOff = 0;
    if (mode === 'ground' || mode === 'wall') {
      // centro de massa: andando fica mais alto no meio do apoio (pêndulo invertido);
      // correndo fica mais baixo no meio do apoio e sobe no voo (mola)
      const sp = stepParams.sp;
      const w = this.gaitW;
      const { duty } = gaitParams(sp, this.grade);
      const mf = clamp((sp - 0.2) / 1.2, 0, 1);
      const bob = mix(w, (g) => g.pelvis.bob) * mf;
      const walkBob = Math.cos(2 * TAU * (this.phase - 0.3));
      const runBob = -Math.cos(2 * TAU * (this.phase - duty / 2));
      const crouch = mix(w, (g) => g.crouch) * mf + 0.03 * clamp((sp - 20) / 20, 0, 1);
      // a oscilação entra direto (a mola atrasaria a fase em cadência alta); a mola leva o resto
      bobOff = bob * (w.walk * walkBob + (1 - w.walk) * runBob);
      pelvisT -= crouch + 0.03;
    }
    this.pelvisV += ((pelvisT - this.pelvisY) * 300 - this.pelvisV * 30) * dt;
    this.pelvisY += this.pelvisV * dt;
    if (!this.initialized) this.pelvisY = pelvisT;
    let py = this.pelvisY + bobOff;
    if (this.ikW > 0.01 && (mode === 'ground' || mode === 'wall' || mode === 'crawl' || mode === 'latch')) {
      for (const f of this.feet) {
        rig.root.worldToLocal(_a.copy(f.ik));
        const dx = _a.x - f.side * DIM.hipW;
        const dz = _a.z;
        const reach = DIM.leg * 0.975;
        const h2 = reach * reach - dx * dx - dz * dz;
        const maxY = _a.y + Math.sqrt(Math.max(0, h2)) + 0.05;
        py = Math.min(py, maxY);
      }
      if (py < this.pelvisY + bobOff) {
        this.pelvisY = py - bobOff;
        this.pelvisV = Math.min(this.pelvisV, 0);
      }
    }
    rig.hips.position.y = py - rig.pivot.position.y;
    if (mode !== 'ground' && mode !== 'wall') this.hipShiftT = 0;
    this.hipShift += (this.hipShiftT - this.hipShift) * damp(20, dt);
    rig.hips.position.x = this.hipShift;
    rig.root.updateMatrixWorld(true);

    // ---- 4. IK ----
    let err = 0;
    for (let i = 0; i < 2; i++) {
      const l = L[i];
      const f = this.feet[i];
      if (this.ikW < 0.01) continue;
      l.foot.getWorldPosition(_a);
      _t.copy(_a).lerp(f.ik, this.ikW);
      // joelho aponta para frente (e um pouco para fora); escalando, abre como sapo
      _pole.copy(_fwd).multiplyScalar(1).addScaledVector(_right, f.side * 0.15);
      if (mode === 'crawl' || mode === 'latch') _pole.copy(_fwd).multiplyScalar(-0.2).addScaledVector(_right, f.side * 0.9).addScaledVector(_Y, 0.3);
      if (mode === 'wall') _pole.copy(_fwd).addScaledVector(_up, 0.3);
      solveTwoBone(l.thigh, l.shin, DIM.thigh, DIM.shin, _t, _pole, 1);
      // pé alinhado à superfície
      if (this.ikW > 0.5) this._alignFoot(l, f, mode);
    }
    // mãos
    for (let i = 0; i < 2; i++) {
      this.handW[i] += (handT[i] - this.handW[i]) * damp(handT[i] ? 14 : 8, dt);
      if (this.handW[i] < 0.01) continue;
      const a = A[i];
      a.upper.getWorldPosition(_b);
      a.hand.getWorldPosition(_a);
      _pole.set(0, -1, 0);
      if (mode === 'swing') {
        _t.copy(cab.swing.anchor).sub(_b).normalize();
        _pole.copy(_fwd).multiplyScalar(-1).addScaledVector(_right, a.s * 0.5);
        _t.multiplyScalar(DIM.arm * 0.98).add(_b);
      } else if (mode === 'hook') {
        rig.hips.getWorldPosition(_t);
        _t.addScaledVector(_fwd, 0.28).addScaledVector(_right, a.s * 0.14).addScaledVector(_up, 0.12);
        _pole.copy(_fwd).multiplyScalar(-1).addScaledVector(_right, a.s);
      } else if (mode === 'slide') {
        _t.copy(rig.root.position).addScaledVector(_right, a.s * 0.42).addScaledVector(_fwd, -0.15);
        _t.y = physics.floorAt(_t.x, _t.z, p.y + 0.4).y + 0.04;
        _pole.copy(_fwd).multiplyScalar(-1).addScaledVector(_Y, 0.4);
      } else if (mode === 'crawl' || mode === 'latch') {
        _t.copy(this.hands[i].pos);
        _pole.set(n.x, -0.6, n.z).addScaledVector(_right, a.s * 0.8);
      } else continue;
      _a.lerp(_t, this.handW[i]);
      solveTwoBone(a.upper, a.fore, DIM.upperArm, DIM.foreArm, _a, _pole, -1);
    }

    // ---- 5. limites anatômicos (por último) ----
    this.stats.limit = rig.clampAll([this.handW[0] > 0.01, this.handW[1] > 0.01]);
    rig.root.updateMatrixWorld(true);
    // mira (IK do tronco e dos braços para o cano apontar para o alvo): depois dos limites
    if (pl.combatAim) pl.combatAim(rig, dt, mode);

    // métricas para os testes: erro do pé em relação ao alvo e escorregão no apoio
    let slip = 0;
    if (this.ikW > 0.99 && (mode === 'ground' || mode === 'wall')) {
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        L[i].foot.getWorldPosition(_a);
        err = Math.max(err, _a.distanceTo(f.ik));
        // escorregão medido no ponto de contato (calcanhar ou base dos dedos), que não pode sair do lugar
        L[i].foot.localToWorld(_a.set(0, -DIM.ankle, f.pitch >= 0 ? -DIM.heel : DIM.ball));
        if (f.planted && this._wasPlanted[i] && (f.pitch >= 0) === (this._prevPitch[i] >= 0)) slip = Math.max(slip, _a.distanceTo(this._prevFoot[i]));
        this._prevPitch[i] = f.pitch;
        this._prevFoot[i].copy(_a);
        this._wasPlanted[i] = this.feet[i].planted;
      }
    } else this._wasPlanted[0] = this._wasPlanted[1] = false;
    this.stats.footErr = err;
    this.stats.stanceSlip = slip;

    this._updateFx(dt, mode, physics);
    this.initialized = true;
  }

  // voo: subida, ápice e queda pela velocidade vertical; decolagem com extensão tripla nos primeiros
  // quadros; pulo correndo com o joelho livre alto e o braço oposto; em voos longos as pernas
  // "pedalam" (hitch-kick); perto do chão as pernas vêm à frente para o pouso
  _airPose(set, spine, v, p, physics) {
    const rig = this.rig;
    const at = this.modeTime;
    const j = this.jumpLeg;
    const r = clamp(v.y / 12, -1, 1);
    const P = _pose;
    lerpPose(P, AIR.apex, r >= 0 ? AIR.rise : AIR.fall, smooth(Math.abs(r)));
    if (this.jumpRun) {
      // pernas e braços indexados: [impulso, livre]
      remap(_pose2, AIR.runMid, j);
      lerpPose(P, P, _pose2, 0.75);
      const hk = clamp((at - 0.4) / 0.3, 0, 1);
      if (hk > 0) {
        const ph = TAU * 1.4 * (at - 0.4);
        for (let i = 0; i < 2; i++) {
          const sn = Math.sin(ph + i * Math.PI);
          P[i * 3] += 28 * sn * hk;
          P[i * 3 + 1] -= 22 * sn * hk;
          P[6 + i * 3] -= 40 * sn * hk;
        }
      }
    }
    const kick = this.jumpKick ? 1 - smooth(clamp(at / 0.14, 0, 1)) : 0;
    if (kick > 0) {
      if (this.jumpRun) remap(_pose2, AIR.runTakeoff, j);
      else _pose2.set(AIR.takeoff);
      lerpPose(P, P, _pose2, kick);
    }
    const below = p.y - physics.floorAt(p.x, p.z, p.y + 0.2).y;
    const prep = v.y < 0 ? clamp(1 - below / Math.max(1.2, -v.y * 0.28), 0, 1) : 0;
    if (prep > 0) lerpPose(P, P, AIR.land, smooth(prep));
    for (let i = 0; i < 2; i++) {
      const l = rig.legs[i];
      set(l.thigh, -P[i * 3] * D2R, 0, l.s * 0.06);
      set(l.shin, P[i * 3 + 1] * D2R);
      set(l.foot, P[i * 3 + 2] * D2R);
      const a = rig.arms[i];
      set(a.upper, -P[6 + i * 3] * D2R, 0, a.s * P[8 + i * 3] * D2R);
      set(a.fore, -P[7 + i * 3] * D2R);
    }
    spine(P[12] * D2R);
    set(rig.neck, P[13] * D2R, 0, 0, 'XYZ');
    return kick;
  }

  // ---------------- tecidos ----------------
  _bodySpheres() {
    const rig = this.rig;
    const b = rig.clothBulk ?? 1;
    const S = (this._spheres ??= Array.from({ length: 7 }, () => ({ c: new Vector3(), r: 0.1 })));
    const at = (k, bone, x, y, z, r) => {
      bone.localToWorld(S[k].c.set(x, y, z));
      S[k].r = r * b;
    };
    at(0, rig.chest, 0, 0.13, 0.0, 0.22);
    at(1, rig.spine1, 0, 0.04, 0, 0.18);
    at(2, rig.hips, 0, -0.03, 0, 0.18);
    at(3, rig.legs[0].thigh, 0, -0.22, 0, 0.11);
    at(4, rig.legs[1].thigh, 0, -0.22, 0, 0.11);
    at(5, rig.legs[0].shin, 0, -0.18, 0, 0.09);
    at(6, rig.legs[1].shin, 0, -0.18, 0, 0.09);
    return S;
  }

  _cloth(dt) {
    const rig = this.rig;
    const vel = this.player.velocity;
    // nível de detalhe pela distância da câmera: longe simula mais barato; muito longe congela
    const view = CLOTH_VIEW.pos;
    const dist = view ? view.distanceTo(rig.root.position) : 0;
    if (dist > 80 && this.clothInit) return;
    this.clothInit = true;
    const lod = dist > 22 ? 1 : 0;
    const spheres = this._bodySpheres();
    // cachecol
    if (rig.scarfVisible !== false) {
      rig.scarfAnchor.getWorldPosition(this._scarfBase);
      this._scarfRight.set(1, 0, 0).applyQuaternion(rig.root.quaternion);
      for (const sc of this.scarf) {
        sc.cloth.spheres = spheres.slice(0, 3);
        sc.cloth.update(dt, vel, null, lod);
      }
    }
    // capa: a aparência deixa em rig.clothSpec onde prender (contêiner no peito) e o material
    const spec = rig.clothSpec ?? null;
    if (spec !== this.cloakSpec) {
      this.cloak?.dispose();
      this.cloak = null;
      this.cloakSpec = spec;
      if (spec) {
        const w = spec.width * (rig.clothBulk ?? 1);
        const holder = spec.holder;
        this.cloak = new Cloth({
          cols: 13, rows: 22, width: w, length: spec.length, taper: 1.3, inertia: 0.74, drag: 1.5, flutter: 0.8,
          iterations: 4, material: spec.material,
          // linha dos ombros, curvada para a frente nas pontas (abraça os ombros)
          pins: (c, out) => {
            const u = (c / 12) * 2 - 1;
            return holder.localToWorld(out.set(u * w * 0.5, 0, 0.07 * u * u));
          },
        });
        this.fx.add(this.cloak.mesh);
      }
    }
    if (this.cloak) {
      // some junto com a peça do tronco (destruída/oculta) e com o personagem
      let vis = true;
      for (let o = spec.holder; o && vis; o = o.parent) vis = o.visible;
      this.cloak.mesh.visible = vis;
      if (vis) {
        this.cloak.spheres = spheres;
        this.cloak.update(dt, vel, null, lod);
      }
    }
  }

  // histerese pela velocidade horizontal: entra acima de 18 m/s, sai abaixo de 12 m/s
  _isBallistic(hs, cab) {
    if (cab.active) this.ballistic = false;
    else if (!this.ballistic && hs > 18) this.ballistic = true;
    else if (this.ballistic && hs < 12) this.ballistic = false;
    return this.ballistic;
  }

  // pose do voo balístico. Devolve a rotação do pivô (inclinação do corpo).
  //  subindo: corpo alinhado ao vetor velocidade, braços colados para trás, um joelho dobrado
  //  no alto: quase horizontal, peito aberto, braços abertos, uma perna estendida para trás
  //  caindo: mergulho (cabeça um pouco abaixo), braços à frente; perto do chão desdobra para o pouso
  _ballisticPose(set, spine, v, hs, p, physics) {
    const rig = this.rig;
    const el = Math.atan2(v.y, Math.max(hs, 0.01));
    const aligned = Math.PI / 2 - el; // 0 = de pé, PI/2 = deitado na horizontal
    const sp = clamp((hs - 12) / 20, 0, 1);
    let pitch = v.y >= 0 ? clamp(aligned, 0.96, 1.48) : clamp(1.48 + (aligned - Math.PI / 2) * 0.55, 1.2, 1.9);
    pitch *= 0.8 + 0.2 * sp;
    // previsão do pouso: tempo até o chão com a gravidade
    const below = p.y - physics.floorAt(p.x, p.z, p.y + 0.2).y;
    const g = Math.abs(P.gravity ?? 26);
    const tg = (v.y + Math.sqrt(Math.max(0, v.y * v.y + 2 * g * Math.max(0, below)))) / g;
    const land = 1 - smooth(clamp((tg - 0.1) / 0.3, 0, 1));
    pitch *= 1 - land;
    this.balLand = land;

    // mistura das três poses pela velocidade vertical
    const r = clamp(v.y / 14, -1, 1);
    const up = Math.max(0, r);
    const dn = Math.max(0, -r);
    const lv = 1 - up - dn;
    const t = this.modeTime;
    const j = this.balLeg ?? 0;
    const wob = Math.sin(t * 3.1);
    for (let i = 0; i < 2; i++) {
      const l = rig.legs[i];
      const tuck = i === j;
      // [coxa, joelho, pé] por pose
      const th = up * (tuck ? -1.25 : 0.12) + lv * (tuck ? -0.75 : 0.28) + dn * (tuck ? -0.35 : 0.18);
      const sh = up * (tuck ? 1.75 : 0.25) + lv * (tuck ? 1.35 : 0.45) + dn * (tuck ? 0.75 : 0.3);
      set(l.thigh, th + wob * 0.06 * (tuck ? 1 : -1), 0, l.s * (0.08 + lv * 0.1));
      set(l.shin, sh);
      set(l.foot, 0.75);
      const a = rig.arms[i];
      const lead = i !== j; // braço do lado da perna estendida vai à frente no mergulho
      const fl = up * 0.5 + lv * -0.35 + dn * (lead ? -2.5 : 0.35);
      const ab = up * 0.22 + lv * 1.15 + dn * (lead ? 0.25 : 0.5);
      const fo = up * -0.15 + lv * -0.45 + dn * (lead ? -0.2 : -0.5);
      set(a.upper, fl, 0, a.s * ab);
      set(a.fore, fo);
      set(a.hand, up * 0.3);
    }
    // costas arqueadas (peito aberto) no alto; cabeça olhando para onde vai
    spine(up * -0.05 + lv * -0.2 + dn * -0.08);
    const look = -clamp(pitch - 0.6, 0, 1.2);
    set(rig.neck, look * 0.55, 0, 0, 'XYZ');
    set(rig.head, look * 0.45, 0, 0, 'XYZ');
    // pouso: pernas à frente e tronco sobe (a mesma pose do pulo comum)
    if (land > 0) {
      for (let i = 0; i < 2; i++) {
        const l = rig.legs[i];
        const a = rig.arms[i];
        const k = AIR.land;
        this._mixJoint(l.thigh, -k[i * 3] * D2R, 0, l.s * 0.06, land);
        this._mixJoint(l.shin, k[i * 3 + 1] * D2R, 0, 0, land);
        this._mixJoint(l.foot, k[i * 3 + 2] * D2R, 0, 0, land);
        this._mixJoint(a.upper, -k[6 + i * 3] * D2R, 0, a.s * k[8 + i * 3] * D2R, land);
        this._mixJoint(a.fore, -k[7 + i * 3] * D2R, 0, 0, land);
      }
      for (const b of [rig.spine0, rig.spine1, rig.chest, rig.neck, rig.head]) this.targets.get(b).slerp(b.userData.restQ, land);
    }
    // inclinação para a frente ao longo da trajetória (o rolamento na curva vem do bank da raiz)
    return _qBal.setFromAxisAngle(_X, pitch);
  }

  _mixJoint(j, x, y, z, w) {
    _qMix.setFromEuler(_e.set(x, y, z, 'XZY'));
    this.targets.get(j).slerp(_qMix, w);
  }

  _tuck(set, spine) {
    const rig = this.rig;
    spine(0.5);
    set(rig.neck, 0.5, 0, 0, 'XYZ');
    for (const l of rig.legs) {
      set(l.thigh, -2.0, 0, l.s * 0.12);
      set(l.shin, 2.4);
      set(l.foot, 0.3);
    }
    for (const a of rig.arms) {
      set(a.upper, -1.1, 0, a.s * 0.25);
      set(a.fore, -1.7);
    }
  }

  // ponto de descanso de um membro em coordenadas locais da raiz -> mundo, projetado
  _project(pt, surf, physics, p, outN) {
    if (surf.kind === 'ground') {
      const y = physics.floorAt(pt.x, pt.z, p.y + 0.7).y;
      // normal por diferenças finitas, ignorando quinas de degraus
      const e = 0.14;
      const hx0 = physics.floorAt(pt.x - e, pt.z, p.y + 0.7).y;
      const hx1 = physics.floorAt(pt.x + e, pt.z, p.y + 0.7).y;
      const hz0 = physics.floorAt(pt.x, pt.z - e, p.y + 0.7).y;
      const hz1 = physics.floorAt(pt.x, pt.z + e, p.y + 0.7).y;
      let gx = (hx1 - hx0) / (2 * e);
      let gz = (hz1 - hz0) / (2 * e);
      if (Math.abs(hx1 - y) > 0.12 || Math.abs(hx0 - y) > 0.12) gx = 0;
      if (Math.abs(hz1 - y) > 0.12 || Math.abs(hz0 - y) > 0.12) gz = 0;
      outN.set(-clamp(gx, -1, 1), 1, -clamp(gz, -1, 1)).normalize();
      pt.y = y;
      pt.addScaledVector(outN, DIM.ankle);
    } else {
      const d = _v.copy(pt).sub(surf.p0).dot(surf.n);
      pt.addScaledVector(surf.n, -d + DIM.ankle);
      outN.copy(surf.n);
    }
    return pt;
  }

  _rest(limb, out, lateral, fwd = 0, up = 0) {
    return this.rig.root.localToWorld(out.set(limb.side * lateral, up, fwd));
  }

  _resetLimbs(limbs, surf, physics, p) {
    for (const f of limbs) {
      this._rest(f, f.pos, this.lateral);
      this._project(f.pos, surf, physics, p, f.n);
      f.to.copy(f.pos);
      f.from.copy(f.pos);
      f.ik.copy(f.pos);
      f.planted = true;
      f.settle = -1;
      f.pitch = 0;
    }
  }

  // tornozelo da trajetória de balanço humana (FK das curvas), em coordenadas da raiz
  _swingFK(f, w, u, duty, tilt, out) {
    const la = legAngles(w, u, duty);
    legFK(la.hip - tilt, la.knee, DIM.thigh, DIM.shin, _fk);
    out.set(f.side * this.lateral, this.pelvisY - 0.05 + _fk.y, _fk.z);
    return la;
  }

  _gait(dt, sp, surf, physics, p) {
    // inclinação do piso na direção do movimento (terreno, rampas e escadas)
    let grade = 0;
    if (surf.kind === 'ground' && sp > 0.4) {
      const dx = _vel.x / sp;
      const dz = _vel.z / sp;
      const h1 = physics.floorAt(p.x + dx * 0.6, p.z + dz * 0.6, p.y + 0.7).y;
      const h0 = physics.floorAt(p.x - dx * 0.6, p.z - dz * 0.6, p.y + 0.7).y;
      grade = clamp((h1 - h0) / 1.2, -1, 1);
    }
    this.grade += (grade - (this.grade ?? 0)) * Math.min(1, dt * 10) || 0;
    const { T, duty } = gaitParams(sp, this.grade);
    const w = this.gaitW;
    const tilt = mix(w, (g) => g.tilt);
    // passos lentos: arco simples; rápidos: trajetória humana (de costas, sempre o arco simples)
    const shape = clamp((sp - 0.4) / 1.6, 0, 1) * (1 - (this.back ?? 0));
    const up = surf.kind === 'ground' ? _Y : surf.n;
    const root = this.rig.root;
    if (sp > 0.4) {
      this.phase = (this.phase + dt / T) % 1;
      const cycle = T;
      for (const f of this.feet) {
        f.settle = -1;
        const u = (this.phase + f.off) % 1;
        if (u < duty) {
          if (!f.planted) {
            f.planted = true;
            f.pos.copy(f.to);
            sfx.emit('step', { pl: this.player, wall: surf.kind !== 'ground' });
          }
          f.pitch = legAngles(w, u, duty).pitch * shape;
          // apoio longe demais (teleporte, queda) -> recoloca
          this._rest(f, _a, this.lateral);
          if (_a.distanceTo(f.pos) > 2.2) this._project(f.pos.copy(_a), surf, physics, p, f.n);
        } else {
          const t = (u - duty) / (1 - duty);
          if (f.planted) {
            f.planted = false;
            f.from.copy(f.ik); // tornozelo já rolado sobre os dedos
            root.worldToLocal(f.fromL.copy(f.ik));
            // em velocidade muito alta o quadro pode passar do ponto ideal de decolagem;
            // o pé sai de no máximo 0.5 m atrás (o quadril não estende além do limite)
            f.fromL.z = Math.max(f.fromL.z, -0.5);
          }
          const rem = (1 - t) * (1 - duty) * cycle;
          this._rest(f, f.to, this.lateral).addScaledVector(_vel, rem + duty * cycle * 0.5);
          this._project(f.to, surf, physics, p, f.n);
          // o pé em balanço viaja no referencial do corpo: alvo local = ponto de pouso menos o
          // quanto o corpo ainda vai andar até lá
          // (em ladeira o corpo também sobe/desce até lá)
          _a.copy(_vel);
          if (surf.kind === 'ground') _a.y += this.grade * sp;
          root.worldToLocal(_b.copy(f.to).addScaledVector(_a, -rem));
          const sm = smooth(t);
          // arco simples (passos lentos)
          _sw.lerpVectors(f.fromL, _b, sm);
          _sw.y += Math.sin(Math.PI * t) * 0.07;
          // trajetória humana: calcanhar sobe atrás, joelho lidera, a perna "pateia" para trás antes
          // do pouso; corrigida para sair de onde o pé saiu e chegar exatamente no ponto de pouso
          this._swingFK(f, w, duty + 1e-4, duty, tilt, _fk0);
          this._swingFK(f, w, 1 - 1e-4, duty, tilt, _fk1);
          const la = this._swingFK(f, w, u, duty, tilt, _v);
          _v.addScaledVector(_fk0.sub(f.fromL), -(1 - sm)).addScaledVector(_fk1.sub(_b), -sm);
          _sw.lerp(_v, shape);
          // o joelho não dobra além de ~140°: o tornozelo fica a pelo menos 0.3 m do quadril
          _v.set(f.side * DIM.hipW, this.pelvisY - 0.05, 0);
          _a.subVectors(_sw, _v);
          const dh = _a.length();
          if (dh < 0.3) _sw.copy(_v).addScaledVector(dh > 1e-4 ? _a.divideScalar(dh) : _a.set(0, -1, 0), 0.3);
          root.localToWorld(f.pos.copy(_sw));
          // o pé em balanço nunca entra no chão / na parede
          if (surf.kind === 'ground') {
            const fy = physics.floorAt(f.pos.x, f.pos.z, p.y + 0.7).y + DIM.ankle;
            if (f.pos.y < fy) f.pos.y = fy;
          } else {
            const d = _a.copy(f.pos).sub(surf.p0).dot(surf.n);
            if (d < DIM.ankle) f.pos.addScaledVector(surf.n, DIM.ankle - d);
          }
          // inclinação do pé no ar: coxa - joelho + tornozelo
          f.pitch = (la.hip - tilt - la.knee + la.ankle) * shape;
          f.t = t;
        }
      }
    } else {
      // parado: pés cravados; se um ficou longe do descanso, dá um passinho de ajuste
      let stepping = this.feet.some((f) => f.settle >= 0);
      for (const f of this.feet) {
        f.pitch *= 0.85;
        if (!f.planted && f.settle < 0) {
          f.planted = true;
          f.pos.copy(f.to);
        }
        if (f.settle >= 0) {
          f.settle = Math.min(1, f.settle + dt / 0.22);
          f.pos.lerpVectors(f.from, f.to, smooth(f.settle)).addScaledVector(up, Math.sin(Math.PI * f.settle) * 0.07);
          if (f.settle >= 1) {
            f.settle = -1;
            f.pos.copy(f.to);
          }
          continue;
        }
        if (stepping) continue;
        this._rest(f, _a, this.lateral);
        this._project(_a, surf, physics, p, _b);
        if (_a.distanceTo(f.pos) > 0.2) {
          f.from.copy(f.pos);
          f.to.copy(_a);
          f.n.copy(_b);
          f.settle = 0;
          stepping = true;
        }
      }
    }
  }

  // alvo do tornozelo com a rolagem do pé: ponta para cima gira no calcanhar, calcanhar para cima
  // gira na base dos dedos; o ponto de contato fica parado no chão
  _footTarget(f, mode) {
    f.ik.copy(f.pos);
    if (!(mode === 'ground' || mode === 'wall') || !f.planted || Math.abs(f.pitch) < 0.05) return;
    _fu.copy(f.n);
    _ff.set(0, 0, 1).applyQuaternion(this.rig.root.quaternion);
    _ff.addScaledVector(_fu, -_ff.dot(_fu));
    if (_ff.lengthSq() < 1e-6) return;
    _ff.normalize();
    _fr.crossVectors(_fu, _ff);
    _q.setFromAxisAngle(_fr, -f.pitch * D2R);
    const pivot = f.pitch > 0 ? -DIM.heel : DIM.ball;
    // ponto de contato (no chão) e o tornozelo relativo a ele, girado
    _a.copy(f.pos).addScaledVector(_ff, pivot).addScaledVector(_fu, -DIM.ankle);
    _b.copy(_fu).multiplyScalar(DIM.ankle).addScaledVector(_ff, -pivot).applyQuaternion(_q);
    f.ik.copy(_a).add(_b);
  }

  // escalada: mãos e pés na parede, pares diagonais alternados
  _climb(dt, mode, surf, physics, p) {
    const pl = this.player;
    const v = pl.velocity;
    const sp = Math.hypot(v.y, v.x * pl.state.wallT.x + v.z * pl.state.wallT.z);
    const stride = 0.42;
    const latch = mode === 'latch';
    if (sp > 0.3 && !latch) this.climbPhase = (this.climbPhase + (sp * dt) / (2 * stride)) % 1;
    const cycle = sp > 0.3 ? (2 * stride) / sp : 1;
    const duty = 0.55;
    // descanso: pés baixos e abertos, mãos acima dos ombros
    const limbs = [
      ...this.feet.map((f) => [f, 0.2, latch ? 0.32 : 0.22]),
      ...this.hands.map((h, i) => [h, 0.3, (latch && i === 0 ? 2.05 : 1.75)]),
    ];
    _vel.copy(v).addScaledVector(surf.n, -v.dot(surf.n));
    for (const [l, lat, hgt] of limbs) {
      const off = l === this.feet[0] || l === this.hands[1] ? 0 : 0.5;
      this._rest(l, _a, lat, 0.3, hgt);
      if (!l.init) {
        this._project(l.pos.copy(_a), surf, physics, p, l.n);
        if (this.hands.includes(l)) l.pos.addScaledVector(surf.n, -DIM.ankle + 0.03);
        l.to.copy(l.pos);
        l.init = true;
        l.planted = true;
      }
      if (sp <= 0.3 || latch) {
        if (_a.distanceTo(l.pos) > 0.45) {
          this._project(l.pos.copy(_a), surf, physics, p, l.n);
          if (this.hands.includes(l)) l.pos.addScaledVector(surf.n, -DIM.ankle + 0.03);
        }
        l.planted = true;
        continue;
      }
      const u = (this.climbPhase + off) % 1;
      if (u < duty) {
        if (!l.planted) {
          l.planted = true;
          l.pos.copy(l.to);
        }
        if (_a.distanceTo(l.pos) > 1.2) this._project(l.pos.copy(_a), surf, physics, p, l.n);
      } else {
        const t = (u - duty) / (1 - duty);
        if (l.planted) {
          l.planted = false;
          l.from.copy(l.pos);
        }
        l.to.copy(_a).addScaledVector(_vel, (1 - t) * (1 - duty) * cycle + duty * cycle * 0.5);
        this._project(l.to, surf, physics, p, l.n);
        if (this.hands.includes(l)) l.to.addScaledVector(surf.n, -DIM.ankle + 0.03);
        l.pos.lerpVectors(l.from, l.to, smooth(t)).addScaledVector(surf.n, Math.sin(Math.PI * t) * 0.1);
      }
    }
  }

  _alignFoot(leg, limb, mode) {
    _fu.copy(limb.n);
    _ff.set(0, 0, 1).applyQuaternion(this.rig.root.quaternion);
    if (mode === 'crawl' || mode === 'latch') _ff.set(0, 1, 0);
    _ff.addScaledVector(_fu, -_ff.dot(_fu));
    if (_ff.lengthSq() < 1e-6) return;
    _ff.normalize();
    _fr.crossVectors(_fu, _ff);
    _m.makeBasis(_fr, _fu, _ff);
    _q.setFromRotationMatrix(_m);
    let toe = 0;
    if (mode === 'ground' || mode === 'wall') {
      // inclinação do pé pelas curvas (rolagem no apoio, ponta caída/levantada no balanço)
      _q2.setFromAxisAngle(_fr, -limb.pitch * D2R);
      _q.premultiply(_q2);
      // no apoio com o calcanhar no ar os dedos ficam no chão; no início do balanço ainda dobrados
      if (limb.pitch < 0) toe = limb.planted ? limb.pitch * D2R : limb.pitch * D2R * 0.3 * (1 - (limb.t ?? 1));
    }
    setWorldQuaternion(leg.foot, _q);
    leg.toe.quaternion.setFromAxisAngle(_X, clamp(toe, -1, 0));
  }

  // ---------------- cachecol, cabos e partículas ----------------
  _updateFx(dt, mode, physics) {
    const rig = this.rig;
    const pl = this.player;
    // tecidos: cachecol e capa (verlet com vento relativo e colisão com o corpo)
    this._cloth(dt);

    // cabos
    const cab = pl.cables;
    const show = (c, from, to) => {
      c.line.visible = c.tip.visible = true;
      c.line.position.addVectors(from, to).multiplyScalar(0.5);
      c.line.scale.set(1, 1, Math.max(0.01, from.distanceTo(to)));
      c.line.lookAt(to);
      c.tip.position.copy(to);
    };
    for (const c of this.cables) c.line.visible = c.tip.visible = false;
    if (cab.swing.attached) {
      rig.arms[this.swingHand ?? 0].hand.getWorldPosition(_a);
      show(this.cables[0], _a, cab.swing.anchor);
    }
    cab.hooks.forEach((hk, i) => {
      if (!hk.attached) return;
      rig.gear[i].getWorldPosition(_a);
      show(this.cables[1 + i], _a, hk.anchor);
    });

    // partículas
    const P_ = this.parts;
    const emit = (pos, vx, vy, vz, r, g, b, life) => {
      const i = P_.next;
      P_.next = (P_.next + 1) % P_.n;
      P_.pos.set([pos.x, pos.y, pos.z], i * 3);
      P_.vel.set([vx, vy, vz], i * 3);
      P_.col.set([r, g, b], i * 3);
      P_.life[i] = life;
    };
    const rnd = () => Math.random() - 0.5;
    if (cab.gassing) {
      for (let gi = 0; gi < 2; gi++) {
        rig.gear[gi].getWorldPosition(_a);
        for (let k = 0; k < 3; k++) emit(_a, -pl.velocity.x * 0.3 + rnd() * 3, -2 + rnd() * 3, -pl.velocity.z * 0.3 + rnd() * 3, 0.7, 0.9, 1.0, 0.45);
      }
    }
    if (mode === 'slide' && Math.hypot(pl.velocity.x, pl.velocity.z) > 8) {
      rig.legs[1].foot.getWorldPosition(_a);
      for (let k = 0; k < 2; k++) emit(_a, rnd() * 3, 1.5 + Math.random() * 2, rnd() * 3, 2.5, 1.2, 0.3, 0.3);
    }
    for (let i = 0; i < P_.n; i++) {
      if (P_.life[i] <= 0) {
        P_.pos[i * 3 + 1] = -1e5;
        continue;
      }
      P_.life[i] -= dt;
      P_.vel[i * 3 + 1] -= 4 * dt;
      for (let c = 0; c < 3; c++) P_.pos[i * 3 + c] += P_.vel[i * 3 + c] * dt;
      const fade = Math.max(0, P_.life[i] * 2.2);
      for (let c = 0; c < 3; c++) P_.col[i * 3 + c] *= fade < 1 ? 0.92 : 1;
    }
    this.partsMesh.geometry.attributes.position.needsUpdate = true;
    this.partsMesh.geometry.attributes.color.needsUpdate = true;
    void physics;
  }
}
