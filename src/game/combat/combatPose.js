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
  //  pistola: postura isósceles, braços quase estendidos na linha do queixo, mão de apoio por baixo
  //  arma longa: coronha no "bolso" do ombro direito, tronco de lado (ombro esquerdo à frente),
  //  linha de visada na altura da bochecha, mão esquerda no guarda-mão
  // Recuo: a arma volta pelo eixo do cano e a boca sobe; os projéteis saem da boca do cano.
  aim(rig, dt, mode) {
    const a = this.a;
    const f = a.fighter;
    const slot = f.slot;
    const w = rig.weapons?.[slot];
    const gunIn = (slot === 'sidearm' || slot === 'longgun') && rig.activeWeapon === slot && w?.main;
    const modeOk = mode === 'ground' || mode === 'air' || mode === 'slide' || mode === 'ballistic' || mode === 'glide';
    const reloading = f.reload && f.reload.slot === slot;
    let want = gunIn && modeOk && !f.dead && !reloading && a.aim.lengthSq() > 0 ? 1 : 0;
    // alvo muito atrás (além do giro do tronco) e sem atirar: a arma fica em guarda baixa
    if (want) {
      rig.hips.getWorldQuaternion(_q);
      _F.set(0, 0, 1).applyQuaternion(_q);
      _D.subVectors(a.aim, a.player.position);
      const ang = Math.abs(Math.atan2(_F.x * _D.z - _F.z * _D.x, _F.x * _D.x + _F.z * _D.z));
      want *= 1 - clamp((ang - 1.9) / 0.6, 0, 1);
    }
    this.aimW += (want - this.aimW) * Math.min(1, dt * 10);
    const long = slot === 'longgun';
    if (gunIn) this._storeMuzzle(w.main);
    else this.muzzleOk = false;
    if (this.aimW < 0.01) return;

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
    _F.copy(_D).addScaledVector(_R, long ? 0.45 : 0.12).normalize(); // de lado com a arma longa
    const spine = [rig.spine0, rig.spine1, rig.chest];
    const yawErr = clamp(signedAngle(chestFwd(rig.chest, _v), _F, _Uh), -1.15, 1.15);
    for (const [i, b] of spine.entries()) rotateWorld(b, _Uh, yawErr * [0.3, 0.3, 0.4][i]);
    // inclinação: o tronco faz parte do ângulo vertical, os braços o resto
    rig.chest.getWorldQuaternion(_q);
    _S.set(1, 0, 0).applyQuaternion(_q);
    const pitchErr = clamp(signedAngle(chestFwd(rig.chest, _v), _F, _S), -0.9, 0.9) * 0.55;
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
    if (long) {
      // coronha no bolso do ombro, linha de visada 7 cm acima (bochecha)
      _P.copy(_S).lerp(_S2, 0.14).addScaledVector(_Y, -0.03);
      _v.copy(_P).addScaledVector(_Y, 0.07);
      _D.subVectors(_T, _v).normalize();
      _G.copy(_P).addScaledVector(_D, Math.max(0.12, -info.minY));
    } else {
      // isósceles: entre os ombros, na altura do queixo; braços a ~85% do alcance
      _P.copy(_S).lerp(_S2, 0.38).addScaledVector(_Y, 0.07);
      _D.subVectors(_T, _P).normalize();
      // pulso do braço da arma a 93% do alcance (braço quase estendido, cotovelo destravado)
      _v.subVectors(_P, _S);
      const qd = _v.dot(_D);
      const r = DIM.arm * 0.93;
      const sR = -qd + Math.sqrt(Math.max(0, qd * qd - _v.lengthSq() + r * r));
      _G.copy(_P).addScaledVector(_D, Math.max(0.25, sR + 0.08));
    }
    // direção final: da boca (estimada) até o alvo
    _v.copy(_G).addScaledVector(_D, info.maxY);
    _D.subVectors(_T, _v).normalize();
    _R.crossVectors(_D, _Y);
    if (_R.lengthSq() < 1e-6) _R.set(1, 0, 0);
    _R.normalize();
    _U.crossVectors(_R, _D).normalize(); // "cima" da arma
    // recuo: volta pelo cano e a boca sobe
    const rk = this.recoil;
    _G.addScaledVector(_D, -rk * (long ? 0.05 : 0.07));
    const vis = _F.copy(_D).applyAxisAngle(_R, rk * (long ? 0.12 : 0.28));
    _U.crossVectors(_R, vis).normalize();
    // punho = encaixe da mão (0,-0.08,0.01 no osso da mão) -> alvo do pulso
    _W.copy(_G).addScaledVector(vis, -0.08).addScaledVector(_U, -0.01);
    _pole.copy(_Y).multiplyScalar(-1).addScaledVector(_R, long ? 0.9 : 0.5);
    solveTwoBone(R.upper, R.fore, DIM.upperArm, DIM.foreArm, _W, _pole, -1);
    aimBone(R.hand, vis, _U);
    // mão de apoio
    if (!f.shieldUp) {
      if (long) _W.copy(_G).addScaledVector(vis, clamp(info.maxY * 0.4, 0.16, 0.3)).addScaledVector(_U, -0.07);
      else _W.copy(_G).addScaledVector(_R, -0.05).addScaledVector(_U, -0.05).addScaledVector(vis, -0.05);
      _pole.copy(_Y).multiplyScalar(-1).addScaledVector(_R, long ? -0.7 : -0.6);
      solveTwoBone(L.upper, L.fore, DIM.upperArm, DIM.foreArm, _W, _pole, -1);
      _v.copy(vis).addScaledVector(_R, long ? 0 : 0.5).normalize();
      aimBone(L.hand, _v, long ? _S.copy(_R).negate() : _U);
    }

    // mistura com a pose de baixo pelo peso da camada
    const k = smooth(this.aimW);
    if (k < 0.999) bones.forEach((b, i) => b.quaternion.copy(saved[i].slerp(b.quaternion, k)));
    rig.root.updateMatrixWorld(true);
    this._storeMuzzle(w.main);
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
