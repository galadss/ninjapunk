import { Euler, Quaternion } from 'three';

// Camada de combate da animação: só tronco e braços, por cima da pose que o animador já montou
// (as pernas e a passada continuam as mesmas). Cada pose é dada em termos anatômicos por braço:
// flex (− = braço à frente), abd (+ = abre para o lado), twist; o lado (s) espelha.
// Golpes são curvas por fase: preparação -> golpe -> recuperação.
const _e = new Euler();
const _q = new Quaternion();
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
    const ok = (mode === 'ground' || mode === 'air' || mode === 'slide') && !f.dead;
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
