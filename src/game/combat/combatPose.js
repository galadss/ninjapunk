import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { aimBone, solveTwoBone } from '../../player/ik.js';
import { DIM } from '../../player/rig.js';

// Camada de combate da animação: só tronco e braços, por cima da pose que o animador já montou
// (as pernas e a passada continuam as mesmas). Cada pose é dada em termos anatômicos por braço:
// flex (− = braço à frente), abd (+ = abre para o lado), twist; o lado (s) espelha.
// Golpes são curvas por fase: preparação -> golpe -> recuperação.
const _e = new Euler();
const _q = new Quaternion();
const _qa = new Quaternion();
const _m = new Matrix4();
const _v = new Vector3();
const _T = new Vector3();
const _C = new Vector3();
const _D = new Vector3();
const _F = new Vector3();
const _U = new Vector3();
const _Uh = new Vector3();
const _R = new Vector3();
const _G = new Vector3();
const _W = new Vector3();
const _P = new Vector3();
const _S = new Vector3();
const _S2 = new Vector3();
const _pole = new Vector3();
const _Y = new Vector3(0, 1, 0);

// postura por arma (id do catálogo); as outras: pistolas 'iso', armas longas 'shoulder'
export const STANCE = {
  revolver: 'weaver', flare: 'weaver', crossbow: 'weaver', disc: 'weaver',
  taser: 'onehand', needler: 'onehand',
  minigun: 'hip', flamer: 'hip', laser: 'hip',
};
// giro extra do tronco para o lado (rad aprox.) e quanto a boca sobe no recuo
const BLADE = { iso: 0, weaver: 0.3, onehand: -0.6, shoulder: 0.45, hip: 0.5 };
const RISE = { iso: 0.28, weaver: 0.34, onehand: 0.42, shoulder: 0.12, hip: 0.06 };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);

// mistura de keyframes [fase, valores...] com interpolação suave
function keys(table, p) {
  if (p <= table[0][0]) return table[0].slice(1);
  for (let i = 1; i < table.length; i++) {
    const a = table[i - 1];
    const b = table[i];
    if (p <= b[0]) {
      const t = smooth((p - a[0]) / (b[0] - a[0]));
      return a.slice(1).map((v, k) => lerp(v, b[k + 1], t));
    }
  }
  return table[table.length - 1].slice(1);
}

// [fase, R.flex, R.abd, R.fore, L.flex, L.abd, L.fore, chestYaw, chestPitch]
const SWINGS = {
  light1: [ // corte horizontal da direita para a esquerda
    [0, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
    [0.3, -0.7, 1.3, -0.5, -0.3, 0.3, -1.0, -0.55, 0.05],
    [0.55, -1.5, 0.1, -0.15, -0.2, 0.4, -0.8, 0.6, 0.1],
    [1, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
  ],
  light2: [ // revés da esquerda para a direita
    [0, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
    [0.3, -1.2, -0.4, -1.6, -0.4, 0.5, -0.8, 0.6, 0.05],
    [0.55, -1.3, 1.1, -0.2, -0.3, 0.3, -1.0, -0.55, 0.1],
    [1, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
  ],
  light3: [ // corte de cima para baixo
    [0, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
    [0.35, -2.7, 0.3, -0.9, -2.4, 0.3, -1.0, 0, -0.25],
    [0.6, -0.9, 0.1, -0.1, -0.8, 0.2, -0.3, 0, 0.35],
    [1, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
  ],
  heavy: [ // pancada pesada por cima, com o corpo
    [0, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
    [0.45, -2.9, 0.5, -1.2, -2.7, 0.4, -1.2, -0.3, -0.35],
    [0.62, -0.7, 0.1, -0.05, -0.6, 0.1, -0.2, 0.2, 0.5],
    [1, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
  ],
  thrust: [ // estocada (lança, corrente)
    [0, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
    [0.35, -0.5, 0.3, -2.0, -0.6, 0.2, -1.6, -0.4, 0],
    [0.55, -1.55, 0.05, 0, -1.3, -0.1, -0.4, 0.35, 0.15],
    [1, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
  ],
  spin: [ // giro (habilidades em área)
    [0, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
    [0.3, -1.3, 1.4, -0.2, -1.3, 1.4, -0.2, -0.4, 0],
    [1, -1.3, 1.4, -0.2, -1.3, 1.4, -0.2, 0.4, 0],
  ],
  cast: [ // braço estendido (disparo de habilidade)
    [0, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
    [0.25, -1.5, 0.1, -0.05, -0.5, 0.3, -1.0, 0.15, 0],
    [1, -0.6, 0.3, -1.1, -0.3, 0.2, -0.9, 0, 0],
  ],
};

export class CombatPose {
  constructor(actor) {
    this.a = actor;
    this.w = 0; // peso da camada
    this.recoil = 0;
    this.castT = 1;
    this.cast = 'cast';
    this.aimW = 0; // peso da camada de mira (IK)
    this.muzzle = new Vector3(); // boca do cano em mundo (atualizada a cada quadro com a arma na mão)
    this.muzzleOk = false;
    this._saved = null;
  }

  kick(k = 1) {
    this.recoil = Math.min(1.5, this.recoil + k);
  }

  playCast(kind = 'cast') {
    this.cast = kind;
    this.castT = 0;
  }

  apply(rig, dt, mode, pitch) {
    const a = this.a;
    const f = a.fighter;
    const ok = (mode === 'ground' || mode === 'air' || mode === 'slide' || (mode === 'ballistic' && f.slot !== 'melee')) && !f.dead;
    const active = ok && (f.slot !== 'melee' || a.atk || f.shieldUp || f.reload || this.castT < 1 || f.inCombat);
    this.w += ((active ? 1 : 0) - this.w) * Math.min(1, dt * 12);
    this.recoil = Math.max(0, this.recoil - dt * 8);
    this.castT = Math.min(1, this.castT + dt * 2.2);
    if (this.w < 0.01) return;

    let R; // [flex, abd, fore]
    let L;
    let chestYaw = 0;
    let chestPitch = 0;
    const aimFlex = clamp(pitch, -0.8, 1.0) * 0.9; // olhar para baixo abaixa os braços
    if (this.castT < 1) {
      const v = keys(SWINGS[this.cast], this.castT);
      R = v.slice(0, 3);
      L = v.slice(3, 6);
      chestYaw = v[6];
      chestPitch = v[7];
    } else if (a.atk && f.slot === 'melee') {
      const v = keys(SWINGS[a.atk.anim], a.atk.t / a.atk.dur);
      R = v.slice(0, 3);
      L = v.slice(3, 6);
      chestYaw = v[6];
      chestPitch = v[7];
    } else if (f.slot === 'melee') {
      R = [-0.6, 0.3, -1.1];
      L = [-0.3, 0.2, -0.9];
      if (a.chargeT > 0) {
        const c = clamp(a.chargeT / 0.3, 0, 1);
        R = [lerp(-0.6, -2.6, c), 0.4, lerp(-1.1, -1.2, c)];
        L = [lerp(-0.3, -2.4, c), 0.3, -1.1];
        chestPitch = -0.2 * c;
      }
    } else {
      const long = f.slot === 'longgun';
      const rk = this.recoil * (long ? 0.12 : 0.25);
      if (long) {
        R = [-1.0 + aimFlex + rk, 0.25, -1.35];
        L = [-1.25 + aimFlex + rk, -0.35, -0.55];
      } else {
        R = [-1.5 + aimFlex - rk, -0.1, -0.05 - rk];
        L = [-1.25 + aimFlex, -0.45, -0.6];
      }
      chestYaw = long ? 0.3 : 0.15;
      const rl = f.reload;
      if (rl && rl.slot === f.slot) {
        const p = rl.t / rl.dur;
        if (rl.kind === 'vent') {
          // ergue a arma e sacode a célula quente
          R = [-1.9 + 0.15 * Math.sin(p * 30), 0.2, -1.2];
          L = [-0.4, 0.3, -0.6];
        } else {
          // mão de apoio vai à arma e volta (pente ou cartucho)
          const s = Math.sin(Math.min(1, p) * Math.PI);
          R = [-0.7, 0.1, -1.5];
          L = [lerp(-1.2, -0.5, s), lerp(-0.3, 0.2, s), lerp(-0.7, -1.8, s)];
          chestPitch = 0.15;
        }
      }
    }
    if (f.shieldUp) {
      // antebraço esquerdo cruza na frente do peito (o escudo de energia sai dele)
      L = [-1.35, -0.15, -1.45];
    }

    const w = this.w;
    const arms = rig.arms; // [0] esquerdo (+X), [1] direito (−X)
    setArm(arms[1], R, w);
    setArm(arms[0], L, w);
    if (chestYaw || chestPitch) {
      _e.setFromQuaternion(rig.chest.quaternion, 'XYZ');
      _q.setFromEuler(_e.set(_e.x + chestPitch * 0.6, _e.y + chestYaw * 0.6, _e.z, 'XYZ'));
      rig.chest.quaternion.slerp(_q, w);
      _e.setFromQuaternion(rig.spine1.quaternion, 'XYZ');
      _q.setFromEuler(_e.set(_e.x + chestPitch * 0.4, _e.y + chestYaw * 0.4, _e.z, 'XYZ'));
      rig.spine1.quaternion.slerp(_q, w);
    }
  }

  // ---------- mira (IK, roda depois dos limites anatômicos) ----------
  // Arma de fogo na mão: o tronco gira (coluna em três partes) e inclina para o alvo, a cabeça olha
  // para ele e os braços são resolvidos por IK para que o CANO aponte exatamente para o ponto mirado.
  // Postura por arma (STANCE): isósceles, Weaver, uma mão, coronha no ombro ou no quadril.
  // Recarga: a arma vem para perto do peito, inclinada, e a mão de apoio vai ao pente (ou à célula,
  // nas armas de energia), ao bolso do cinto e volta. Pendurado no cabo, a arma vai numa mão só.
  // Recuo: a arma volta pelo eixo do cano e a boca sobe; os projéteis saem da boca do cano.
  aim(rig, dt, mode) {
    const a = this.a;
    const f = a.fighter;
    const slot = f.slot;
    const w = rig.weapons?.[slot];
    const gunIn = (slot === 'sidearm' || slot === 'longgun') && rig.activeWeapon === slot && w?.main;
    const cable = mode === 'swing' || mode === 'hook';
    const modeOk = cable || mode === 'wall' || mode === 'ground' || mode === 'air' || mode === 'slide' || mode === 'ballistic' || mode === 'glide';
    const rl = f.reload && f.reload.slot === slot ? f.reload : null;
    let want = gunIn && modeOk && !f.dead && a.aim.lengthSq() > 0 ? 1 : 0;
    // alvo muito atrás (além do giro do tronco) e sem atirar: a arma fica em guarda baixa
    if (want && a.player.faceYaw == null) {
      rig.hips.getWorldQuaternion(_q);
      _F.set(0, 0, 1).applyQuaternion(_q);
      rig.chest.getWorldPosition(_C);
      _D.subVectors(a.aim, _C).normalize();
      const ang = Math.acos(clamp(_F.dot(_D), -1, 1));
      want *= 1 - clamp((ang - 1.9) / 0.6, 0, 1);
    }
    this.aimW += (want - this.aimW) * Math.min(1, dt * 10);
    a.player.gunHand = this.aimW > 0.3; // o balanço passa a segurar o cabo com a mão esquerda
    if (gunIn) this._storeMuzzle(w.main);
    else this.muzzleOk = false;
    if (this.aimW < 0.01) return;

    const long = slot === 'longgun';
    let stance = STANCE[w.main.userData.weaponId] ?? (long ? 'shoulder' : 'iso');
    if (cable) stance = long ? 'hip' : 'onehand';
    const support = !f.shieldUp && stance !== 'onehand' && !(cable && long);

    const bones = this._bones(rig);
    const saved = (this._saved ??= bones.map(() => new Quaternion()));
    bones.forEach((b, i) => saved[i].copy(b.quaternion));
    const info = gunInfo(w.main);

    // alvo (não deixa ficar perto demais do peito, senão os braços dobram)
    rig.chest.updateMatrixWorld(true);
    rig.chest.localToWorld(_C.set(0, 0.2, 0));
    _T.copy(a.aim);
    _D.subVectors(_T, _C);
    if (_D.length() < 1.5) _T.copy(_C).addScaledVector(_D.normalize(), 1.5);
    _D.subVectors(_T, _C).normalize();

    // ---- tronco: giro em torno do "cima" do quadril, dividido entre as três vértebras ----
    rig.hips.getWorldQuaternion(_q);
    _Uh.set(0, 1, 0).applyQuaternion(_q);
    _R.crossVectors(_D, _Y);
    if (_R.lengthSq() < 1e-6) _R.set(1, 0, 0);
    _R.normalize(); // direita anatômica de quem olha para o alvo
    // de lado: + = ombro esquerdo à frente (arma longa, Weaver); − = ombro da arma à frente (uma mão)
    _F.copy(_D).addScaledVector(_R, BLADE[stance]).normalize();
    const spine = [rig.spine0, rig.spine1, rig.chest];
    const maxYaw = cable || mode === 'wall' ? 0.7 : 1.15;
    const yawErr = clamp(signedAngle(chestFwd(rig.chest, _v), _F, _Uh), -maxYaw, maxYaw);
    for (const [i, b] of spine.entries()) rotateWorld(b, _Uh, yawErr * [0.3, 0.3, 0.4][i]);
    // inclinação: o tronco faz parte do ângulo vertical, os braços o resto (no quadril, quase nada)
    rig.chest.getWorldQuaternion(_q);
    _S.set(1, 0, 0).applyQuaternion(_q);
    const pitchErr = clamp(signedAngle(chestFwd(rig.chest, _v), _F, _S), -0.9, 0.9) * (stance === 'hip' ? 0.25 : 0.55);
    rotateWorld(rig.spine1, _S, pitchErr * 0.45);
    rotateWorld(rig.chest, _S, pitchErr * 0.55);
    // cabeça olha para o alvo
    for (const [b, k] of [[rig.neck, 0.55], [rig.head, 1]]) {
      b.getWorldPosition(_P);
      _v.subVectors(_T, _P).normalize();
      b.getWorldQuaternion(_q);
      _S2.set(0, 0, 1).applyQuaternion(_q);
      _qa.setFromUnitVectors(_S2, _v);
      _q.set(0, 0, 0, 1).slerp(_qa, k * 0.5);
      b.getWorldQuaternion(_qa);
      _qa.premultiply(_q);
      setWorld(b, _qa);
    }
    rig.chest.updateMatrixWorld(true);

    // ---- arma: onde fica a empunhadura e para onde aponta o cano ----
    const R = rig.arms[1];
    const L = rig.arms[0];
    R.upper.getWorldPosition(_S);
    L.upper.getWorldPosition(_S2);
    // pulso a uma fração do alcance a partir do ombro da arma, ao longo da linha P -> alvo
    const reachFrom = (P, frac) => {
      _v.subVectors(P, _S);
      const qd = _v.dot(_D);
      const r = DIM.arm * frac;
      const sR = -qd + Math.sqrt(Math.max(0, qd * qd - _v.lengthSq() + r * r));
      return Math.max(0.25, sR + 0.08);
    };
    if (stance === 'shoulder') {
      // coronha no bolso do ombro, linha de visada 7 cm acima (bochecha)
      _P.copy(_S).lerp(_S2, 0.14).addScaledVector(_Y, -0.03);
      _v.copy(_P).addScaledVector(_Y, 0.07);
      _D.subVectors(_T, _v).normalize();
      _G.copy(_P).addScaledVector(_D, Math.max(0.12, -info.minY));
    } else if (stance === 'hip') {
      // no quadril: empunhadura na altura da cintura, à frente do quadril direito
      _v.set(_D.x, 0, _D.z).normalize();
      _P.copy(_S).addScaledVector(_Y, -0.42).addScaledVector(_v, 0.22).addScaledVector(_R, 0.02);
      _D.subVectors(_T, _P).normalize();
      _G.copy(_P);
    } else {
      // isósceles: entre os ombros, na altura do queixo, braços a 93% do alcance; Weaver: mais para o
      // lado da arma e braço reto; uma mão: na frente do ombro da arma
      const k = stance === 'iso' ? 0.38 : stance === 'weaver' ? 0.22 : 0.04;
      _P.copy(_S).lerp(_S2, k).addScaledVector(_Y, stance === 'onehand' ? 0.03 : 0.07);
      _D.subVectors(_T, _P).normalize();
      _G.copy(_P).addScaledVector(_D, reachFrom(_P, stance === 'iso' ? 0.93 : 0.97));
    }
    // direção final: da boca (estimada) até o alvo
    _v.copy(_G).addScaledVector(_D, info.maxY);
    _D.subVectors(_T, _v).normalize();
    _R.crossVectors(_D, _Y);
    if (_R.lengthSq() < 1e-6) _R.set(1, 0, 0);
    _R.normalize();
    // recuo: volta pelo cano e a boca sobe (uma mão e Weaver sobem mais; no quadril, menos)
    const rk = this.recoil;
    _G.addScaledVector(_D, -rk * (long ? 0.05 : 0.07));
    const vis = _F.copy(_D).applyAxisAngle(_R, rk * RISE[stance]);
    _U.crossVectors(_R, vis).normalize(); // "cima" da arma

    // ---- recarga: arma perto do peito, cano para cima e inclinada ----
    let rb = 0;
    let rp = 0;
    if (rl) {
      rp = clamp(rl.t / rl.dur, 0, 1);
      rb = smooth(clamp(rp / 0.12, 0, 1)) * smooth(clamp((1 - rp) / 0.12, 0, 1));
    }
    if (rb > 0) {
      rig.chest.localToWorld(_P.set(0, 0.12, 0));
      chestFwd(rig.chest, _v);
      _P.addScaledVector(_v, 0.3).addScaledVector(_R, 0.05);
      _G.lerp(_P, rb);
      _v.set(_v.x, 0, _v.z).normalize().multiplyScalar(0.82).addScaledVector(_Y, 0.57);
      vis.lerp(_v, rb).normalize();
      _R.crossVectors(vis, _Y).normalize();
      _U.crossVectors(_R, vis).normalize().applyAxisAngle(vis, 0.5 * rb); // inclina para mostrar o pente
      _R.crossVectors(vis, _U).normalize();
    }

    // punho = encaixe da mão (0,-0.08,0.01 no osso da mão) -> alvo do pulso
    _W.copy(_G).addScaledVector(vis, -0.08).addScaledVector(_U, -0.01);
    _pole.copy(_Y).multiplyScalar(-1).addScaledVector(_R, stance === 'shoulder' ? 0.9 : stance === 'hip' ? 0.3 : 0.5);
    solveTwoBone(R.upper, R.fore, DIM.upperArm, DIM.foreArm, _W, _pole, -1);
    aimBone(R.hand, vis, _U);

    // ---- mão de apoio ----
    if (rb > 0 && !f.shieldUp) this._reloadHand(rig, L, w.main, info, rl.kind, rp, rb, vis);
    else if (support) {
      if (stance === 'shoulder') _W.copy(_G).addScaledVector(vis, clamp(info.maxY * 0.4, 0.16, 0.3)).addScaledVector(_U, -0.07);
      else if (stance === 'hip') _W.copy(_G).addScaledVector(vis, clamp(info.maxY * 0.45, 0.2, 0.36)).addScaledVector(_U, 0.05);
      else _W.copy(_G).addScaledVector(_R, -0.05).addScaledVector(_U, -0.05).addScaledVector(vis, -0.05);
      _pole.copy(_Y).multiplyScalar(-1).addScaledVector(_R, stance === 'shoulder' ? -0.7 : stance === 'weaver' ? -0.2 : -0.6);
      solveTwoBone(L.upper, L.fore, DIM.upperArm, DIM.foreArm, _W, _pole, -1);
      _v.copy(vis).addScaledVector(_R, stance === 'shoulder' || stance === 'hip' ? 0 : 0.5).normalize();
      aimBone(L.hand, _v, stance === 'shoulder' ? _S.copy(_R).negate() : _U);
    } else if (stance === 'onehand' && !cable && !f.shieldUp) {
      // braço livre relaxado, um pouco para trás (equilíbrio)
      setArm(L, [0.2, 0.22, -0.45], 1);
    }

    // mistura com a pose de baixo pelo peso da camada
    const k = smooth(this.aimW);
    if (k < 0.999) bones.forEach((b, i) => b.quaternion.copy(saved[i].slerp(b.quaternion, k)));
    rig.root.updateMatrixWorld(true);
    this._storeMuzzle(w.main);
  }

  // mão de apoio na recarga. Pente: vai ao encaixe, desce ao bolso do cinto (pente novo) e volta.
  // Energia (vent): segura a célula atrás do cano, puxa para fora e encaixa de novo.
  _reloadHand(rig, L, gun, info, kind, p, rb, vis) {
    rig.root.updateMatrixWorld(true);
    gun.updateMatrixWorld(true);
    const vent = kind === 'vent';
    const well = gun.localToWorld(_P.set(0, vent ? info.maxY * 0.3 : clamp(info.maxY * 0.2, 0.05, 0.12), vent ? -0.08 : 0.09));
    let x;
    if (vent) {
      _S2.copy(well).addScaledVector(_U, 0.2).addScaledVector(_R, -0.1);
      x = p < 0.3 ? null : p < 0.55 ? smooth((p - 0.3) / 0.25) : p < 0.7 ? 1 : p < 0.88 ? 1 - smooth((p - 0.7) / 0.18) : 0;
    } else {
      rig.hips.localToWorld(_S2.set(0.2, -0.02, 0.07)); // bolso do cinto, lado esquerdo
      x = p < 0.25 ? null : p < 0.48 ? smooth((p - 0.25) / 0.23) : p < 0.56 ? 1 : p < 0.8 ? 1 - smooth((p - 0.56) / 0.24) : 0;
    }
    // início: da posição de apoio até o encaixe
    if (x == null) _W.copy(well);
    else _W.lerpVectors(well, _S2, x);
    _W.addScaledVector(_U, -0.04);
    _pole.copy(_Y).multiplyScalar(-1).addScaledVector(_R, -0.6);
    // entra e sai suave a partir da pose de apoio atual
    L.hand.getWorldPosition(_v);
    const arrive = smooth(clamp(p / 0.2, 0, 1)) * rb;
    _W.lerpVectors(_v, _W, arrive);
    solveTwoBone(L.upper, L.fore, DIM.upperArm, DIM.foreArm, _W, _pole, -1);
    aimBone(L.hand, _v.copy(vis).addScaledVector(_U, -0.6).normalize(), _R);
  }

  _bones(rig) {
    return (rig._aimBones ??= [rig.spine0, rig.spine1, rig.chest, rig.neck, rig.head, ...rig.arms.flatMap((a) => [a.upper, a.fore, a.hand])]);
  }

  _storeMuzzle(gun) {
    gun.updateMatrixWorld(true);
    gun.localToWorld(this.muzzle.copy(gunInfo(gun).muzzle));
    this.muzzleOk = true;
  }
}

function setArm(arm, [flex, abd, fore], w) {
  const s = arm.s;
  _q.setFromEuler(_e.set(flex, 0, abd * s, 'XZY'));
  arm.upper.quaternion.slerp(_q, w);
  _q.setFromEuler(_e.set(fore, 0, 0, 'XZY'));
  arm.fore.quaternion.slerp(_q, w);
  _q.setFromEuler(_e.set(0, 0, 0, 'XZY'));
  arm.hand.quaternion.slerp(_q, w * 0.7);
}

// boca do cano e comprimento da arma (no espaço da arma: cano em +Y, topo em -Z), medidos uma vez
export function gunInfo(gun) {
  if (gun.userData.aimInfo) return gun.userData.aimInfo;
  let minY = 0;
  let maxY = 0.2;
  const tip = [];
  gun.updateMatrixWorld(true);
  _m.copy(gun.matrixWorld).invert();
  const all = [];
  gun.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes.position) return;
    const pos = o.geometry.attributes.position;
    const mm = new Matrix4().multiplyMatrices(_m, o.matrixWorld);
    for (let i = 0; i < pos.count; i += 1) {
      const p = new Vector3().fromBufferAttribute(pos, i).applyMatrix4(mm);
      all.push(p);
      if (p.y > maxY) maxY = p.y;
      if (p.y < minY) minY = p.y;
    }
  });
  for (const p of all) if (p.y > maxY - 0.04) tip.push(p);
  const muzzle = new Vector3(0, maxY, -0.035);
  if (tip.length) {
    muzzle.set(0, 0, 0);
    for (const p of tip) muzzle.add(p);
    muzzle.divideScalar(tip.length);
    muzzle.y = maxY;
  }
  return (gun.userData.aimInfo = { muzzle, minY, maxY });
}

const chestFwd = (bone, out) => {
  bone.getWorldQuaternion(_q);
  return out.set(0, 0, 1).applyQuaternion(_q);
};

// ângulo de a para b em torno do eixo (projetados no plano perpendicular)
function signedAngle(a, b, axis) {
  const ax = a.x - axis.x * a.dot(axis);
  const ay = a.y - axis.y * a.dot(axis);
  const az = a.z - axis.z * a.dot(axis);
  const bx = b.x - axis.x * b.dot(axis);
  const by = b.y - axis.y * b.dot(axis);
  const bz = b.z - axis.z * b.dot(axis);
  const cx = ay * bz - az * by;
  const cy = az * bx - ax * bz;
  const cz = ax * by - ay * bx;
  return Math.atan2(cx * axis.x + cy * axis.y + cz * axis.z, ax * bx + ay * by + az * bz);
}

const _qw = new Quaternion();
const _qp = new Quaternion();
function setWorld(bone, qWorld) {
  bone.parent.getWorldQuaternion(_qp);
  bone.quaternion.copy(_qp.invert().multiply(qWorld));
  bone.updateMatrixWorld(true);
}
function rotateWorld(bone, axis, ang) {
  if (!ang) return;
  bone.getWorldQuaternion(_qw);
  _qw.premultiply(_qa.setFromAxisAngle(axis, ang));
  setWorld(bone, _qw);
}
