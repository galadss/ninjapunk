import { Vector3 } from 'three';
import { ACCESSORIES, ARMS_L, ARMS_R, BODIES, HEADS, LEGS, LONGGUNS, MELEE, SIDEARMS } from '../catalog.js';
import { computeStats, movementMods, sanitizeProfile } from '../stats.js';
import { Player } from '../../player/player.js';
import { applyAppearance } from '../../player/appearance.js';

// Bots de treino: cada um é um Player de verdade (mesma física, parkour e animação) guiado por
// teclas virtuais e uma "câmera" falsa que aponta para o alvo, mais uma IA simples que decide a
// arma pela distância, aproxima/afasta, contorna (strafe), bloqueia, esquiva e usa habilidades.
const pick = (l) => l[Math.floor(Math.random() * l.length)];
const rand = (a, b) => a + Math.random() * (b - a);
const NAMES = ['Ronin', 'Oni', 'Tengu', 'Kappa', 'Yurei', 'Raijin', 'Kitsune', 'Shogun', 'Akuma', 'Hebi', 'Karasu', 'Tora'];
const NEONS = ['#ff2050', '#ff7a1a', '#ffd21a', '#b040ff', '#ff40a0', '#40ff80'];
const _v = new Vector3();
const _d = new Vector3();

export class VirtualInput {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set();
    this.stick = null;
    this.enabled = true;
  }
  down(...c) {
    return c.some((k) => this.keys.has(k));
  }
  takePress(c) {
    if (!this.pressed.has(c)) return false;
    this.pressed.delete(c);
    return true;
  }
  press(c) {
    this.pressed.add(c);
  }
  hold(c, on) {
    if (on) this.keys.add(c);
    else this.keys.delete(c);
  }
  endFrame() {
    this.pressed.clear();
  }
}

// a câmera do bot: só o que Player/Cables/Animator leem
class BotCam {
  constructor() {
    this.yaw = 0;
    this.pitch = 0.1;
  }
  lookDir(out) {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, -Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }
}

export function randomProfile(i) {
  const p = {
    v: 2,
    name: `${pick(NAMES)}-${i}`,
    look: {
      body: pick(BODIES).id, head: pick(HEADS).id, armL: pick(ARMS_L).id, armR: pick(ARMS_R).id, legs: pick(LEGS).id,
      primary: pick(['#3a3a48', '#5a1a24', '#24242c', '#6a5a20', '#2a4a3a']), secondary: '#9aa0b0', neon: pick(NEONS), accent: pick(NEONS),
    },
    gear: { melee: pick(MELEE).id, sidearm: pick(SIDEARMS).id, longgun: pick(LONGGUNS).id, accessory: pick(ACCESSORIES).id },
    attrs: { vit: 5, str: 5, agi: 5, end: 5, foc: 5, def: 5 },
  };
  return sanitizeProfile(p);
}

export class Bot {
  constructor(combat, scene, index, pos, difficulty = 0.5) {
    this.combat = combat;
    this.vin = new VirtualInput();
    this.cam = new BotCam();
    this.pitch = 0.1;
    this.player = new Player();
    this.profile = randomProfile(index);
    applyAppearance(this.player.rig, this.profile, this.player.animator);
    this.stats = computeStats(this.profile);
    this.player.setMods(movementMods(this.stats));
    this.player.position.copy(pos);
    scene.add(this.player.group);
    scene.add(this.player.fx);
    this.scene = scene;
    this.difficulty = difficulty;
    this.intent = combat._blankIntent();
    this.target = null;
    this.strafe = 1;
    this.strafeT = 0;
    this.burstT = 0;
    this.pauseT = rand(0.5, 1.5);
    this.thinkT = 0;
    this.abilityT = rand(2, 4);
    this.shieldT = 0;
    this.heavyT = 0;
    this.stuckT = 0;
    this.prefer = Math.random() < 0.5 ? 'sidearm' : 'longgun';
    this.actor = combat.addActor(this.player, this.stats, {
      id: `bot${index}`, name: this.profile.name, team: 'bots', bot: this, input: this.vin, color: parseInt(this.profile.look.neon.slice(1), 16), profile: this.profile,
    });
    combat.refit(this.actor);
  }

  dispose() {
    this.scene.remove(this.player.group);
    this.scene.remove(this.player.fx);
    this.combat.removeActor(this.actor);
  }

  // decide teclas e intenção para este frame
  think(dt) {
    const c = this.combat;
    const a = this.actor;
    const f = a.fighter;
    const v = this.vin;
    const it = this.intent;
    it.attackPressed = it.dodge = it.lock = it.reload = it.toggleMelee = it.toggleRanged = false;
    it.cycle = 0;
    it.switchTo = null;
    it.abilities.length = 0;
    for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD']) v.hold(k, false);
    if (f.dead) {
      it.attackHeld = it.shield = false;
      return;
    }

    // alvo: holograma inimigo mais perto, senão o lutador visível mais perto (prioriza o jogador)
    this.thinkT -= dt;
    if (this.thinkT <= 0 || !this.target || this.target.fighter?.dead) {
      this.thinkT = 0.5;
      let best = null;
      let bd = 70;
      for (const e of c.entities) if (e.type === 'decoy' && e.owner.fighter.team !== f.team) {
        const d = e.position.distanceTo(a.pos);
        if (d < bd + 10) {
          bd = d;
          best = { decoy: e, pos: e.position, fighter: null, chest: (o) => o.copy(e.position).setY(e.position.y + 1.2), radius: 0.4 };
        }
      }
      if (!best) for (const o of c.enemies(a)) {
        if (o.fighter.stealthT > 0) continue;
        const d = o.pos.distanceTo(a.pos) * (o.local ? 0.6 : 1);
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      this.target = best;
    }
    const t = this.target;
    if (!t || (t.decoy && t.decoy.t >= t.decoy.dur)) {
      this.target = null;
      it.attackHeld = it.shield = false;
      v.hold('ShiftLeft', false);
      return;
    }
    t.chest(_v);
    _d.subVectors(_v, a.pos);
    const dist = Math.hypot(_d.x, _d.z);
    this.cam.yaw = Math.atan2(-_d.x, -_d.z);
    this.pitch = Math.atan2(-(_v.y - a.pos.y - 1.3), dist) * 0.8;

    // arma pela distância
    const want = dist < 5.5 ? 'melee' : dist < 16 ? this.prefer : 'longgun';
    const g = f.guns[want];
    const usable = want === 'melee' || !(g.mag === 0 && g.reserve <= 0) && !g.overheated;
    if (f.slot !== want && usable && f.drawT <= 0 && !a.atk) it.switchTo = want;
    if (f.slot !== 'melee' && f.gun().overheated) it.switchTo = f.slot === 'sidearm' ? 'longgun' : 'sidearm';

    // movimento
    const desired = f.slot === 'melee' ? 1.8 : this.prefer === 'sidearm' ? 10 : 14;
    if (dist > desired + 1.5) v.hold('KeyW', true);
    else if (dist < desired - 1.5 && f.slot !== 'melee') v.hold('KeyS', true);
    this.strafeT -= dt;
    if (this.strafeT <= 0) {
      this.strafe = Math.random() < 0.5 ? -1 : 1;
      this.strafeT = rand(1.2, 3);
    }
    if (dist < 20 && Math.random() < 0.97) v.hold(this.strafe > 0 ? 'KeyD' : 'KeyA', true);
    const ninja = this.player.state.ninja;
    if ((dist > 28) !== ninja && Math.random() < 0.05) v.press('ShiftLeft');
    // preso: pula
    const sp = Math.hypot(this.player.velocity.x, this.player.velocity.z);
    if (v.down('KeyW') && sp < 1.5) this.stuckT += dt;
    else this.stuckT = 0;
    if (this.stuckT > 0.6 && this.player.onGround) {
      v.press('Space');
      this.stuckT = 0;
    }

    // mira com erro proporcional à distância (dificuldade reduz o erro)
    const err = (1 - this.difficulty) * 0.12 * dist + 0.2;
    it.aim.set(_v.x + rand(-err, err), _v.y + rand(-err, err) * 0.6, _v.z + rand(-err, err));
    it.move.set(_d.x, 0, _d.z).normalize().multiplyScalar(-1);

    // defesa: reage a golpe do alvo de perto
    const ta = t.atk;
    this.shieldT -= dt;
    if (ta && dist < 4.5 && ta.t < 0.12) {
      const r = Math.random();
      if (r < 0.3 * this.difficulty + 0.1) this.shieldT = rand(0.35, 0.6);
      else if (r < 0.45 && ta.type === 'heavy') {
        it.dodge = true;
        it.move.set(-_d.z, 0, _d.x).multiplyScalar(this.strafe);
      }
    }
    if (f.hp < f.maxHp * 0.3 && dist < 12 && Math.random() < dt * 0.6) this.shieldT = 1;
    it.shield = this.shieldT > 0;

    // ataque
    it.attackHeld = false;
    if (!it.shield) {
      if (f.slot === 'melee') {
        const w = f.stats.melee;
        if (dist < w.range + 0.6) {
          this.heavyT -= dt;
          if (this.heavyT > 0) it.attackHeld = true;
          else if (!a.atk && Math.random() < dt * 4) {
            it.attackPressed = true;
            if (Math.random() < 0.25) {
              this.heavyT = 0.4;
              it.attackHeld = true;
            }
          } else if (a.atk && Math.random() < dt * 5) it.attackPressed = true; // continua o combo
        }
      } else {
        this.burstT -= dt;
        if (this.burstT > 0) {
          it.attackHeld = true;
          if (Math.random() < dt * 8) it.attackPressed = true;
        } else {
          this.pauseT -= dt;
          if (this.pauseT <= 0 && this._canSee(a, _v)) {
            this.burstT = f.weapon().mech === 'charge' ? 0.9 : rand(0.5, 1.3);
            this.pauseT = rand(0.4, 1.4) * (1.5 - this.difficulty);
            it.attackPressed = true;
          }
        }
      }
    }

    // habilidades
    this.abilityT -= dt;
    if (this.abilityT <= 0) {
      this.abilityT = rand(4, 7) * (1.4 - this.difficulty);
      const abs = f.abilities();
      const ready = Object.keys(abs).filter((k) => abs[k]?.fx && f.cd[k] <= 0 && this._fits(abs[k].fx, dist, f));
      if (ready.length) it.abilities.push(pick(ready));
    }
  }

  _fits(fx, dist, f) {
    switch (fx.type) {
      case 'nova': return dist < fx.radius;
      case 'dash': return dist < (fx.dist || 10) + 2 && dist > 2;
      case 'leap': return fx.radius ? dist < 14 : dist > 20;
      case 'grab': return dist < (fx.range ?? 20) && dist > 5;
      case 'shot': case 'stream': case 'zone': return dist < 35;
      case 'heal': return f.hp < f.maxHp * 0.6;
      case 'barrier': case 'shieldUp': case 'reflect': return dist < 15;
      case 'blink': case 'zip': return dist > 15;
      case 'scan': return false;
      default: return dist < 20;
    }
  }

  _canSee(a, to) {
    const c = this.combat;
    a.chest(_d);
    const dx = to.x - _d.x;
    const dy = to.y - _d.y;
    const dz = to.z - _d.z;
    const len = Math.hypot(dx, dy, dz);
    return c.physics.raycast(_d.x, _d.y, _d.z, dx / len, dy / len, dz / len, len, c.cols) >= len - 0.5;
  }

  update(dt, physics) {
    const p = this.player.position;
    physics.gather(p.x, p.z, 4);
    this.player.update(dt, this.actor.gate, this.cam, physics);
    this.vin.endFrame();
  }
}
