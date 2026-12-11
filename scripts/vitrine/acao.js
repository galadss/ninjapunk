// Vitrine: quadro de uma ação com o personagem animado de verdade (Player + Animator + mira IK).
import * as THREE from 'three';
import { Player } from '/src/player/player.js';
import { Physics } from '/src/player/physics.js';
import { applyAppearance, setActiveWeapon } from '/src/player/appearance.js';
import { defaultProfile } from '/src/game/stats.js';
import { CombatPose, gunInfo } from '/src/game/combat/combatPose.js';

export function acao(scene, cam, Q, C) {
  const kind = Q.get('kind') || 'pistola';
  const i = +(Q.get('i') || 0);
  const T = +(Q.get('t') || 0.6);
  const world = { getGroundHeight: () => 0, groundGradient: () => ({ x: 0, z: 0 }) };
  const phys = new Physics(world, { collidersNear: (x, z, r, out) => ((out.length = 0), out) });
  const camS = { yaw: Math.PI, pitch: 0.2, lookDir: (o) => o.set(0, -0.2, 1).normalize() };
  const pl = new Player();
  const p = defaultProfile();
  const [primary, secondary, neon, accent] = C.PAL[i];
  Object.assign(p.look, { primary, secondary, neon, accent, body: C.BODY[i], head: C.HEADS[i].id, armL: C.ARMS_L[i].id, armR: C.ARMS_R[i].id, legs: C.LEGS[i].id });
  Object.assign(p.gear, { melee: C.MELEE[i].id, sidearm: C.SIDEARMS[i].id, longgun: C.LONGGUNS[i].id, accessory: Q.get('acc') || (kind === 'capa' || kind === 'balistico' ? 'cloak' : C.ACCESSORIES[i].id) });
  applyAppearance(pl.rig, p, pl.animator);
  scene.add(pl.group);
  if (pl.fx) scene.add(pl.fx);
  const slot = kind === 'pistola' ? 'sidearm' : kind === 'longa' ? 'longgun' : null;
  if (slot && Q.get('arma')) { p.gear[slot] = Q.get('arma'); applyAppearance(pl.rig, p, pl.animator); }
  setActiveWeapon(pl.rig, slot);
  const rl = slot && Q.get('recarga') ? { slot, kind: Q.get('recarga'), t: 0, dur: 1.5 } : null; // recarga em andamento (rp = fração)
  const ay = +(Q.get('ay') || 0.5); // direção do alvo (rad, 0 = frente do corpo)
  const ap = +(Q.get('ap') || 0); // elevação do alvo
  const target = new THREE.Vector3(Math.sin(ay) * 15, 1.4 + Math.tan(ap) * 15, Math.cos(ay) * 15);
  if (slot) {
    const a = { fighter: { slot, dead: false, reload: rl, shieldUp: false, inCombat: true }, aim: target, player: pl, atk: null, chargeT: 0 };
    a.pose = new CombatPose(a);
    pl.combatPose = (rig, dt, mode) => a.pose.apply(rig, dt, mode, ap);
    pl.combatAim = (rig, dt, mode) => a.pose.aim(rig, dt, mode);
    pl.faceYaw = Q.has('noface') ? null : ay;
  }
  const DT = 1 / 120;
  const st = { y: 0, vy: 0, z: 0, t: 0 };
  const sp = kind === 'balistico' ? 39 : kind === 'corrida' || kind === 'capa' ? +(Q.get('sp') || 16) : 0;
  const steps = Math.round((kind === 'balistico' ? 2 : T) / DT);
  for (let k = 0; k < 240 + steps; k++) {
    const air = kind === 'balistico' && k >= 240;
    if (air && k === 240) {
      st.vy = 20;
      st.y = 0.01;
      st.bullet = 0.6;
    }
    Object.assign(pl.state, { slide: false, roll: 0, glide: false, latch: false, crawl: false, wallRun: false, bullet: 0, flip: 0 });
    if (st.bullet > 0) {
      pl.state.bullet = st.bullet;
      st.bullet -= DT;
    }
    if (air) {
      st.vy -= 26 * DT;
      st.y = Math.max(0, st.y + st.vy * DT);
    }
    st.z += sp * DT;
    pl.position.set(0, st.y, st.z);
    pl.velocity.set(0, st.y > 0 ? st.vy : 0, sp);
    pl.onGround = st.y <= 0;
    pl.surface = 'terrain';
    phys.gather(0, st.z, 4);
    if (rl) rl.t = +(Q.get('rp') || 0.4) * rl.dur * Math.min(1, k / 200);
    pl.animator.update(DT, phys, camS);
    if (kind === 'balistico' && k - 240 >= T / DT) break;
  }
  const c = pl.position.clone();
  const yaw = +(Q.get('yaw') || 0.9);
  const dist = +(Q.get('dist') || 4.2);
  cam.position.set(c.x + Math.sin(yaw) * dist, c.y + 1.2 + +(Q.get('cy') || 0), c.z + Math.cos(yaw) * dist);
  cam.lookAt(c.x, c.y + (kind === 'balistico' ? 0.9 : 1.05), c.z);
  if (slot) {
    // linha do cano até o alvo (verifica para onde a arma aponta)
    const gun = pl.rig.weapons[slot].main;
    const m = gun.localToWorld(gunInfo(gun).muzzle.clone());
    const g = new THREE.BufferGeometry().setFromPoints([m, m.clone().add(target.clone().sub(m).normalize().multiplyScalar(6))]);
    scene.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xff3355 })));
  }
  return { floor: new THREE.Vector3(0, 0, Math.round(c.z)) };
}
