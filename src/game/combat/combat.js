import { Vector3 } from 'three';
import { applyAppearance, setActiveWeapon, setPartBroken } from '../../player/appearance.js';
import { PART_NAMES } from '../catalog.js';
import { computeStats, movementMods } from '../stats.js';
import { CombatPose } from './combatPose.js';
import { Fighter, PARTS, SLOTS } from './fighter.js';
// botão que segura a mira no ombro com arma de fogo (no controle, LT vira Mouse2)
export const ADS_KEY = 'Mouse2';
import { COLORS, CombatFx } from './fx.js';
import { sfx } from '../../audio/bus.js';

// Sistema de combate: lutadores (jogador local e bots, depois os jogadores remotos), golpes corpo a
// corpo com combo leve/pesado, armas de fogo com munição física ou calor, escudo com parry, esquiva,
// trava no alvo e as habilidades 1-4 / Z / X interpretadas pelo tipo do efeito (fx.type).
// Cada lutador produz uma "intenção" por frame (do teclado/controle ou da IA) e _act aplica igual
// para todos, então bots e jogador seguem exatamente as mesmas regras.
const _v = new Vector3();
const _w = new Vector3();
const _d = new Vector3();
const _a = new Vector3();
const _b = new Vector3();
const _p0 = new Vector3();
const _p1 = new Vector3();
const UP = new Vector3(0, 1, 0);
const CHEST = 1.25;
const rand = (a, b) => a + Math.random() * (b - a);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// rotas de golpe por tipo de arma corpo a corpo
const MELEE_ANIM = {
  blade: ['light1', 'light2', 'light3'],
  dual: ['light1', 'light2', 'light1'],
  great: ['light1', 'light3', 'light1'],
  staff: ['light1', 'light2', 'thrust'],
  chain: ['thrust', 'light1', 'thrust'],
  claw: ['light1', 'light2', 'light2'],
  spear: ['thrust', 'thrust', 'light1'],
  fan: ['light1', 'light2', 'light1'],
};

// gatilho de entrada que bloqueia o jogador atordoado/morto (passado ao Player.update)
class GatedInput {
  constructor(src, actor) {
    this.src = src;
    this.actor = actor;
  }
  get blocked() {
    const f = this.actor.fighter;
    return f.dead || f.stunned;
  }
  get stick() {
    return this.blocked ? null : this.src.stick;
  }
  down(...c) {
    return !this.blocked && this.src.down(...c);
  }
  takePress(c) {
    if (this.blocked) {
      this.src.takePress?.(c);
      return false;
    }
    return this.src.takePress(c);
  }
}

export class Actor {
  constructor(player, fighter, opts = {}) {
    this.player = player;
    this.fighter = fighter;
    this.local = !!opts.local;
    this.bot = opts.bot ?? null;
    this.remote = !!opts.remote; // jogador de outra máquina (multiplayer): intenção chega pela rede
    this.netId = opts.netId ?? null;
    this.netIntent = null;
    this.netPitch = 0.1;
    this.input = null;
    this.gate = null;
    this.baseMods = { ...player.mods };
    this.atk = null;
    this.combo = 0;
    this.comboT = 0;
    this.chargeT = 0;
    this.charging = false;
    this.railCharge = 0;
    this.queued = false;
    this.semiBuffer = 0;
    this.faceT = 0;
    this.dodgeCd = 0;
    this.lock = null;
    this.dash = null;
    this.leap = null;
    this.stream = null;
    this.laser = { target: null, t: 0 };
    this.aim = new Vector3();
    this.bubble = null;
    this.pose = new CombatPose(this);
    this.color = opts.color ?? COLORS.enemy;
    this.spawnAt = new Vector3();
    // montagem: profile = a da Oficina; kit = a da partida (com peças trocadas nos drops)
    this.profile = opts.profile ?? null;
    this.kit = this.profile ? structuredClone(this.profile) : null;
    this.shownBroken = {};
  }
  get pos() {
    return this.player.position;
  }
  chest(out) {
    return out.copy(this.player.position).setY(this.player.position.y + CHEST * this.bulk);
  }
  get bulk() {
    return this.fighter.stats?.body.bulk ?? 1;
  }
  get radius() {
    return 0.45 * Math.sqrt(this.bulk);
  }
}

export class CombatSystem {
  constructor({ scene, camera, physics, world, camCtrl, input, gamepad, hud, findSpawn }) {
    this.scene = scene;
    this.camera = camera;
    this.physics = physics;
    this.world = world;
    this.camCtrl = camCtrl;
    this.input = input;
    this.gamepad = gamepad;
    this.hud = hud;
    this.findSpawn = findSpawn;
    this.fx = new CombatFx(scene, camera);
    this.actors = [];
    this.projectiles = [];
    this.entities = [];
    this.cols = [];
    this.local = null;
    this.gT = 0;
    this.gUsed = false;
    this.time = 0;
    this.onKill = null;
    this.arena = null; // mapa finito { x, z, r } (NetGame liga)
    this.net = null; // multiplayer: NetGame (avisa dano/morte da vítima local, atordoamento do aparar)
    this.partNear = null; // peça no chão ao alcance do jogador local (main/NetGame preenchem)
    this.fT = 0;
    this.fUsed = false;
  }

  // ---------- lutadores ----------
  addActor(player, stats, opts = {}) {
    const f = new Fighter(opts.id ?? `a${this.actors.length}`, opts.name ?? 'Ninja', opts.team);
    f.setStats(stats);
    const a = new Actor(player, f, opts);
    a.input = opts.input ?? this.input;
    a.gate = new GatedInput(a.input, a);
    a.spawnAt.copy(player.position);
    player.combatPose = (rig, dt, mode) => a.pose.apply(rig, dt, mode, opts.local ? this.camCtrl.pitch : a.remote ? a.netPitch : a.bot?.pitch ?? 0.1);
    player.combatAim = (rig, dt, mode) => a.pose.aim(rig, dt, mode);
    setActiveWeapon(player.rig, f.slot);
    a.bubble = this.fx.prop('bubble', 0x40e8ff);
    a.bubble.visible = false;
    this.actors.push(a);
    if (a.local) this.local = a;
    return a;
  }

  removeActor(a) {
    const i = this.actors.indexOf(a);
    if (i >= 0) this.actors.splice(i, 1);
    this.fx.remove(a.bubble);
    for (const o of this.actors) if (o.lock === a) o.lock = null;
  }

  setStats(a, stats, fresh = null) {
    a.fighter.setStats(stats, fresh);
    a.baseMods = { ...a.player.mods };
    setActiveWeapon(a.player.rig, a.fighter.slot);
  }

  // nova montagem da Oficina (ou, no remoto, a montagem atual que ele mandou)
  setProfile(a, profile, { appearance = true } = {}) {
    a.profile = profile;
    a.kit = structuredClone(profile);
    if (appearance) applyAppearance(a.player.rig, a.kit, a.player.animator);
    a.shownBroken = {};
    this.refit(a);
  }

  // refaz stats (peças quebradas perdem bônus/habilidade, pernas quebradas deixam lento) e o visual
  // (blindagem some, esqueleto aparece). fresh: peça recém-trocada, entra com vida cheia
  refit(a, fresh = null) {
    const f = a.fighter;
    f.partsDirty = false;
    if (!a.kit) return;
    const broken = f.brokenSet();
    if (fresh) delete broken[fresh];
    const stats = computeStats(a.kit, broken);
    a.player.setMods(movementMods(stats));
    a.player.stats = stats;
    a.stats = stats;
    this.setStats(a, stats, fresh);
    for (const k of PARTS) {
      const b = !!broken[k];
      if (!!a.shownBroken[k] !== b) setPartBroken(a.player.rig, k, b);
      a.shownBroken[k] = b;
    }
    if (a.bot) a.bot.stats = stats;
  }

  // troca uma peça pela de um drop (slot: head|armL|armR|legs); devolve a peça que saiu
  swapPart(a, slot, id) {
    if (!a.kit || !PARTS.includes(slot)) return null;
    const old = a.kit.look[slot];
    if (old === id) return null;
    a.kit.look[slot] = id;
    applyAppearance(a.player.rig, a.kit, a.player.animator);
    a.shownBroken = {};
    this.refit(a, slot);
    setActiveWeapon(a.player.rig, a.fighter.slot);
    this.fx.burst(a.chest(_v), 1.4, COLORS.heal, 0.4, 0.4);
    if (a.local) this.net?.sendKit?.(a.kit);
    return old;
  }

  // onde o golpe pegou: tiro pela altura/lado do impacto, corpo a corpo pelo lado do atacante (com
  // sorte), área e efeitos divididos entre as peças
  _hitZone(tgt, h, src) {
    if (h.part) return h.part;
    if (h.kind === 'aoe' || h.kind === 'dot' || h.self) return 'split';
    const pl = tgt.player;
    const yaw = pl.faceYaw ?? pl.heading;
    // o corpo olha para +Z local: frente = (sin, 0, cos); esquerda anatômica = (cos, 0, -sin)
    const lx = Math.cos(yaw);
    const lz = -Math.sin(yaw);
    if (h.at) {
      const H = 1.85 * tgt.bulk ** 0.3;
      const dy = (h.at.y - tgt.pos.y) / H;
      if (dy > 0.8) return 'head';
      if (dy < 0.47) return 'legs';
      const lat = (h.at.x - tgt.pos.x) * lx + (h.at.z - tgt.pos.z) * lz;
      if (Math.abs(lat) > 0.4 * tgt.radius) return lat > 0 ? 'armL' : 'armR';
      return 'head';
    }
    if (src && src !== tgt) {
      const dx = src.pos.x - tgt.pos.x;
      const dz = src.pos.z - tgt.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      const lat = (dx * lx + dz * lz) / d; // -1..1: de que lado o atacante está
      const r = Math.random();
      if (Math.abs(lat) > 0.45) {
        if (r < 0.6) return lat > 0 ? 'armL' : 'armR';
        if (r < 0.8) return 'head';
        return 'legs';
      }
      if (r < 0.3) return 'armL';
      if (r < 0.6) return 'armR';
      if (r < 0.82) return 'head';
      return 'legs';
    }
    return 'split';
  }

  _partsBroken(a, keys) {
    sfx.emit('partBroken', { a, keys });
    const top = a.chest(_v).clone().setY(_v.y + 0.9);
    for (const k of keys) {
      this.fx.number(top, `${PART_NAMES[k].toUpperCase()} DESTRUÍDO`, 'broke');
      this.fx.burst(a.chest(_v), 1.6, COLORS.fire, 0.35, 0.6);
      if (a.local) {
        this.hud?.toast(`${PART_NAMES[k].toUpperCase()} DESTRUÍDO: sem habilidade ${k === 'legs' ? 'e mais lento' : ''}`);
        this.gamepad?.vibrate(0.8, 160);
      }
    }
  }

  enemies(a) {
    return this.actors.filter((o) => o !== a && o.fighter.team !== a.fighter.team && !o.fighter.dead);
  }

  // ---------- entrada do jogador local -> intenção ----------
  localIntent(dt, wheel) {
    const a = this.local;
    const inp = this.input;
    const it = this._blankIntent();
    it.attackHeld = inp.down('Mouse0');
    it.attackPressed = inp.takePress('Mouse0');
    // com arma de fogo na mão, o botão de mira (ADS_KEY) aproxima a câmera no ombro
    const gunOut = a.fighter.slot !== 'melee';
    it.ads = gunOut && inp.down(ADS_KEY);
    it.shield = inp.down('Mouse2') && !(gunOut && ADS_KEY === 'Mouse2');
    if (wheel) it.cycle = Math.sign(wheel);
    // G: toque alterna pistola/pesada, segurar (300 ms) recarrega ou ventila
    if (inp.down('KeyG')) {
      this.gT += dt;
      if (this.gT >= 0.3 && !this.gUsed) {
        it.reload = true;
        this.gUsed = true;
      }
    } else {
      if (this.gT > 0 && this.gT < 0.3) it.toggleRanged = true;
      this.gT = 0;
      this.gUsed = false;
    }
    inp.takePress('KeyG');
    // F: toque alterna corpo a corpo; perto de uma peça no chão, segurar (0,45 s) troca a peça
    if (this.partNear) {
      if (inp.down('KeyF')) {
        this.fT += dt;
        if (this.fT >= 0.45 && !this.fUsed) {
          it.swapPart = this.partNear;
          this.fUsed = true;
        }
      } else {
        if (this.fT > 0 && this.fT < 0.3) it.toggleMelee = true;
        this.fT = 0;
        this.fUsed = false;
      }
      inp.takePress('KeyF');
    } else {
      if (inp.takePress('KeyF')) it.toggleMelee = true;
      this.fT = 0;
      this.fUsed = false;
    }
    if (inp.takePress('KeyC')) it.dodge = true;
    if (inp.takePress('Tab') || inp.takePress('Mouse1')) it.lock = true;
    for (const [code, k] of [['Digit1', 1], ['Digit2', 2], ['Digit3', 3], ['Digit4', 4], ['KeyZ', 'Z'], ['KeyX', 'X']]) if (inp.takePress(code)) it.abilities.push(k);
    // direção de movimento (para a esquiva)
    let f = (inp.down('KeyW') ? 1 : 0) - (inp.down('KeyS') ? 1 : 0) + (inp.stick?.f ?? 0);
    let r = (inp.down('KeyD') ? 1 : 0) - (inp.down('KeyA') ? 1 : 0) + (inp.stick?.r ?? 0);
    const yaw = this.camCtrl.yaw;
    it.move.set(-Math.sin(yaw) * f + Math.cos(yaw) * r, 0, -Math.cos(yaw) * f - Math.sin(yaw) * r);
    // mira: centro da tela contra prédios e lutadores
    this._aimFromCamera(a, it.aim);
    return it;
  }

  _blankIntent() {
    return { attackHeld: false, attackPressed: false, shield: false, ads: false, cycle: 0, toggleRanged: false, toggleMelee: false, reload: false, dodge: false, lock: false, abilities: [], move: new Vector3(), aim: new Vector3(), switchTo: null, swapPart: null };
  }

  _aimFromCamera(a, out) {
    const cam = this.camera;
    cam.getWorldDirection(_d);
    // o raio começa na altura do jogador (o que está entre a câmera e ele não conta)
    const t0 = Math.max(0, _a.subVectors(this.camCtrl.pivot, cam.position).dot(_d));
    const c = _b.copy(cam.position).addScaledVector(_d, t0);
    let best = this.physics.raycast(c.x, c.y, c.z, _d.x, _d.y, _d.z, 150, this.cols);
    const gt = this._terrainRay(c, _d, best);
    best = Math.max(0.5, Math.min(best, gt));
    this.aimTarget = null;
    for (const o of this.actors) {
      if (o === a || o.fighter.dead) continue;
      const t = this._rayActor(c, _d, best, o, 0.15);
      if (t < best) {
        best = t;
        this.aimTarget = o;
      }
    }
    if (best >= 150) best = 80;
    return out.copy(c).addScaledVector(_d, best);
  }

  // raio contra o relevo (passos de 2 m)
  _terrainRay(o, d, maxT) {
    for (let t = 1; t < maxT; t += 2) {
      const x = o.x + d.x * t;
      const y = o.y + d.y * t;
      const z = o.z + d.z * t;
      if (y < this.world.getGroundHeight(x, z)) return Math.max(0, t - 1);
    }
    return maxT;
  }

  // raio contra a cápsula vertical do lutador; devolve t ou Infinity
  _rayActor(o, d, maxT, actor, pad = 0) {
    const p = actor.pos;
    const r = actor.radius + pad;
    const y0 = p.y + 0.15;
    const y1 = p.y + 1.85 * actor.bulk ** 0.3;
    // menor distância entre o raio e o eixo vertical (aproximação por amostragem do t ótimo no plano XZ)
    const ox = o.x - p.x;
    const oz = o.z - p.z;
    const a = d.x * d.x + d.z * d.z;
    const b = 2 * (ox * d.x + oz * d.z);
    const cc = ox * ox + oz * oz - r * r;
    if (a < 1e-6) return Infinity;
    const disc = b * b - 4 * a * cc;
    if (disc < 0) return Infinity;
    const sq = Math.sqrt(disc);
    for (const t of [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]) {
      if (t < 0 || t > maxT) continue;
      const y = o.y + d.y * t;
      if (y >= y0 && y <= y1) return t;
    }
    return Infinity;
  }

  // ---------- passo por frame ----------
  update(dt, localIntent) {
    this.time += dt;
    const lp = this.local.pos;
    this.physics.gather(lp.x, lp.z, 90, this.cols);
    this.fx.begin();
    for (const a of this.actors) {
      const it = a.local ? localIntent : a.bot ? a.bot.intent : a.netIntent;
      if (a.remote) this._netRefill(a);
      if (it) this._act(a, it, dt);
      const dot = a.fighter.update(dt);
      if (a.fighter.partsDirty && !a.fighter.dead) this.refit(a);
      if (dot > 0.5 * dt && Math.random() < dt * 3) this.fx.number(a.chest(_v).setY(_v.y + 0.6), Math.ceil(dot / dt / 3).toString(), 'dot');
      if (a.fighter.dead && a.fighter.killedByDot) {
        a.fighter.killedByDot = false;
        this._onKill(a.lastHitBy ?? null, a);
      }
      this._visual(a, dt);
    }
    this._updateProjectiles(dt);
    this._updateEntities(dt);
    this.fx.end(dt);
    this.fx.updateNumbers(dt);
  }

  // ---------- ações ----------
  _act(a, it, dt) {
    const f = a.fighter;
    const pl = a.player;
    a.aim.copy(it.aim);
    a.ads = !!it.ads && f.slot !== 'melee' && !f.dead;
    a.dodgeCd = Math.max(0, a.dodgeCd - dt);
    a.faceT = Math.max(0, a.faceT - dt);
    a.semiBuffer = Math.max(0, a.semiBuffer - dt);
    a.comboT -= dt;
    if (a.comboT <= 0) a.combo = 0;

    if (f.dead) {
      a.atk = null;
      if (!a.remote && f.deadT > (a.local ? 4 : 6)) this._respawn(a);
      return;
    }
    if (f.stunned) {
      a.atk = null;
      a.chargeT = 0;
      f.raiseShield(false);
      this._mods(a);
      return;
    }

    // troca de arma
    let to = it.switchTo;
    if (it.cycle) to = SLOTS[(SLOTS.indexOf(f.slot) + it.cycle + 3) % 3];
    if (it.toggleRanged) to = f.slot === 'melee' ? f.lastRanged : f.slot === 'sidearm' ? 'longgun' : 'sidearm';
    if (it.toggleMelee) to = f.slot === 'melee' ? f.lastRanged : 'melee';
    if (to && f.switchTo(to)) {
      a.atk = null;
      a.chargeT = 0;
      a.railCharge = 0;
      setActiveWeapon(pl.rig, to);
      sfx.emit('switch', { a, slot: to });
      if (a.local) this.hud?.flashSlot(to);
    }
    if (it.reload && f.slot !== 'melee') {
      if (!f.startReload() && a.local) this.hud?.toast(f.gun().mag != null && f.gun().reserve <= 0 ? 'SEM MUNIÇÃO RESERVA' : 'ARMA CHEIA');
    }

    // trava no alvo
    if (it.lock) {
      if (a.lock) a.lock = null;
      else a.lock = this._pickTarget(a, 45, 0.5);
    }
    if (a.lock && (a.lock.fighter.dead || a.lock.pos.distanceTo(a.pos) > 55)) a.lock = null;

    // escudo
    f.raiseShield(it.shield && !a.atk);

    // esquiva
    if (it.dodge && a.dodgeCd <= 0 && pl.state.stamina > 0.12 && !pl.cables.active) {
      _d.copy(it.move).setY(0);
      if (_d.lengthSq() < 0.01) _d.set(-Math.sin(pl.heading), 0, -Math.cos(pl.heading)); // sem direção: para trás
      _d.normalize();
      const sp = 19;
      pl.velocity.x = _d.x * sp;
      pl.velocity.z = _d.z * sp;
      if (pl.onGround) {
        pl.velocity.y = Math.max(pl.velocity.y, 2.5);
        pl.state.roll = 0.42;
      }
      pl.state.stamina = Math.max(0, pl.state.stamina - 0.12);
      f.invulnT = Math.max(f.invulnT, 0.32);
      a.dodgeCd = 0.55;
      a.atk = null;
      pl.event = 'esquiva';
    }

    // ataque
    if (f.slot === 'melee') this._meleeInput(a, it, dt);
    else this._gunInput(a, it, dt);

    // rajadas de habilidade (stream)
    if (a.stream) {
      const s = a.stream;
      s.t -= dt;
      s.acc += dt * s.fx.rate;
      while (s.acc >= 1) {
        s.acc -= 1;
        this._spawnShot(a, { ...s.fx, count: 1 }, s.fx.spread ?? 0);
      }
      if (s.t <= 0) a.stream = null;
    }

    // habilidades
    for (const k of it.abilities) this._tryAbility(a, k);

    // investida e salto com impacto em andamento
    if (a.dash) this._dashStep(a, dt);
    if (a.leap && a.leap.t > 0.25 && pl.onGround) {
      const fx = a.leap.fx;
      if (fx.radius) {
        this._nova(a, { ...fx, type: 'nova' });
        sfx.emit('leapImpact', { a, r: fx.radius });
      }
      a.leap = null;
    } else if (a.leap) a.leap.t += dt;
    if (f.has('hover') && !pl.onGround && pl.velocity.y < 0) pl.velocity.y += 26 * dt;

    // corpo vira para a mira quando luta; travado, encara o alvo
    if (a.lock) {
      a.lock.chest(_v);
      pl.faceYaw = Math.atan2(_v.x - a.pos.x, _v.z - a.pos.z);
    } else if (a.faceT > 0 || f.shieldUp || (f.slot !== 'melee' && (it.attackHeld || f.reload || a.ads || f.inCombat))) {
      pl.faceYaw = Math.atan2(a.aim.x - a.pos.x, a.aim.z - a.pos.z);
    } else pl.faceYaw = null;
    this._mods(a);
  }

  _mods(a) {
    const f = a.fighter;
    const b = a.baseMods;
    const g = f.gun();
    const spinning = f.slot === 'longgun' && f.weapon().mech === 'spin' && g.spin > 0.05;
    const atkSlow = a.atk && a.player.onGround ? 0.55 : 1;
    a.player.setMods({ speed: b.speed * f.speedMul * (spinning ? 0.55 : 1) * atkSlow, wall: b.wall * f.buff('wall') });
  }

  _pickTarget(a, range, cone) {
    let best = null;
    let bestScore = Infinity;
    this.camera.getWorldDirection(_d);
    for (const o of this.enemies(a)) {
      o.chest(_v);
      _w.subVectors(_v, a.local ? this.camera.position : a.chest(_b));
      const dist = _w.length();
      if (dist > range) continue;
      const ang = Math.acos(Math.min(1, _w.dot(_d) / dist));
      if (a.local && ang > cone * 2) continue;
      const score = ang * 30 + dist;
      if (score < bestScore) {
        bestScore = score;
        best = o;
      }
    }
    return best;
  }

  // ---------- corpo a corpo ----------
  _meleeInput(a, it, dt) {
    const f = a.fighter;
    const w = f.stats.melee;
    if (a.atk) {
      const atk = a.atk;
      atk.t += dt;
      if (!atk.hit && atk.t >= atk.hitAt) {
        atk.hit = true;
        this._meleeHit(a, atk);
      }
      if (it.attackPressed && atk.t > atk.dur * 0.35 && atk.type === 'light') a.queued = true;
      if (atk.t >= atk.dur) {
        a.atk = null;
        if (a.queued) {
          a.queued = false;
          this._startMelee(a, 'light');
        }
      }
      return;
    }
    if (f.shieldUp || f.drawT > 0) return;
    if (it.attackPressed) {
      a.charging = true;
      a.chargeT = 0;
    }
    if (a.charging) {
      if (it.attackHeld) {
        a.chargeT += dt;
        if (a.chargeT >= 0.3) {
          a.charging = false;
          a.chargeT = 0;
          this._startMelee(a, 'heavy');
        }
      } else {
        a.charging = false;
        a.chargeT = 0;
        this._startMelee(a, 'light');
      }
    }
  }

  _startMelee(a, type) {
    const f = a.fighter;
    const w = f.stats.melee;
    const spd = w.speed * f.stats.attackSpeed * f.buff('attackSpeed') * (1 + 0.06 * f.frenzy);
    const base = 0.62 / spd;
    if (type === 'light') {
      a.combo = (a.combo % 3) + 1;
      a.comboT = base + 0.5;
    }
    const anims = MELEE_ANIM[w.kind] ?? MELEE_ANIM.blade;
    const anim = type === 'heavy' ? (w.kind === 'spear' ? 'thrust' : 'heavy') : anims[a.combo - 1];
    const dur = type === 'heavy' ? base * 1.6 : base;
    a.atk = { type, step: a.combo, anim, t: 0, dur, hitAt: dur * (type === 'heavy' ? 0.6 : 0.5), hit: false };
    sfx.emit('melee', { a, type, kind: w.kind, id: w.id, step: a.combo });
    a.faceT = 0.6;
    if (w.id === 'tessen' && type === 'light') f.deflectT = dur * 0.8;
    // pequeno avanço no golpe
    const pl = a.player;
    if (pl.onGround) {
      const yaw = a.lock ? Math.atan2(a.lock.pos.x - a.pos.x, a.lock.pos.z - a.pos.z) : Math.atan2(a.aim.x - a.pos.x, a.aim.z - a.pos.z);
      const k = type === 'heavy' ? 6 : 3.5;
      pl.velocity.x += Math.sin(yaw) * k;
      pl.velocity.z += Math.cos(yaw) * k;
    }
  }

  _meleeHit(a, atk) {
    const f = a.fighter;
    const w = f.stats.melee;
    const heavy = atk.type === 'heavy';
    const range = w.range * (heavy ? (w.kind === 'spear' ? 1.45 : 1.15) : 1) + 0.3;
    const arc = heavy ? (w.kind === 'great' ? 2.4 : w.kind === 'spear' ? 0.6 : 1.8) : w.kind === 'spear' || w.kind === 'chain' ? 0.7 : 1.9;
    const yaw = a.player.faceYaw ?? a.player.heading;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    let dmg = (heavy ? f.stats.hit.heavy : f.stats.hit.light) * (atk.step === 3 && !heavy ? 1.3 : 1) * f.buff('damage');
    let hits = 0;
    const victims = [...this.enemies(a), ...this.entities.filter((e) => e.type === 'decoy' && e.owner.fighter.team !== f.team)];
    for (const o of victims) {
      const op = o.pos ?? o.position;
      const dx = op.x - a.pos.x;
      const dz = op.z - a.pos.z;
      const dy = op.y - a.pos.y;
      const dist = Math.hypot(dx, dz);
      if (dist > range + (o.radius ?? 0.4) || Math.abs(dy) > 2.2) continue;
      const ang = Math.abs(wrap(Math.atan2(dx, dz) - yaw));
      if (dist > 0.8 && ang > arc / 2) continue;
      if (o.type === 'decoy') {
        o.t = o.dur; // golpe desfaz o holograma
        continue;
      }
      _d.set(dx, 0, dz).normalize();
      this._damage(a, o, {
        dmg, kind: 'melee', parryable: true, heavy,
        guardBreak: heavy && w.fx.guardBreak, stun: heavy ? w.fx.stun ?? 0.25 : 0, bleed: w.fx.bleed, bleedDps: dmg * 0.1,
        knock: heavy ? 9 : 2.5, lift: heavy ? 3 : 0, dir: _d.clone(),
      });
      hits++;
    }
    // rastro do golpe
    a.chest(_v);
    _w.set(fx, 0, fz);
    for (let i = -2; i <= 2; i++) {
      const ang = yaw + (i / 2) * (arc / 2);
      _a.set(_v.x + Math.sin(ang) * range * 0.9, _v.y + (heavy ? 0.2 - Math.abs(i) * 0.1 : 0), _v.z + Math.cos(ang) * range * 0.9);
      if (i > -2) this.fx.beam(_b, _a, a.local ? COLORS.player : a.color, 0.05, 0.12);
      _b.copy(_a);
    }
    if (hits && w.fx.frenzy) {
      f.frenzy = Math.min(5, f.frenzy + 1);
      f.frenzyT = 2;
    }
  }

  // ---------- armas de fogo ----------
  _gunInput(a, it, dt) {
    const f = a.fighter;
    const w = f.weapon();
    const g = f.gun();
    if (it.attackPressed) a.semiBuffer = 0.18;
    const firing = it.attackHeld;
    if (firing || f.reload) a.faceT = 0.4;
    if (w.mech === 'spin') g.spin = firing && !f.shieldUp ? Math.min(w.spinUp + 0.2, g.spin + dt * 2) : g.spin;
    if (w.mech === 'charge') {
      if (firing && f.canFire()) a.railCharge = Math.min(1, a.railCharge + dt / 0.7);
      else if (!firing && a.railCharge > 0) {
        if (a.railCharge > 0.2 && f.canFire()) this._fire(a, 0.4 + 0.6 * a.railCharge);
        a.railCharge = 0;
      }
      return;
    }
    const want = w.auto ? firing : a.semiBuffer > 0;
    if (!want) {
      if (w.mech === 'beam') a.laser.target = null;
      return;
    }
    if (w.mech === 'spin' && g.spin < w.spinUp) return;
    if (!f.canFire()) {
      if (it.attackPressed && (g.mag === 0 || g.overheated)) sfx.emit('dry', { a });
      if (a.local && g.mag === 0 && g.reserve <= 0 && it.attackPressed) this.hud?.toast('SEM MUNIÇÃO');
      return;
    }
    // várias balas no mesmo frame em cadência alta
    let n = 0;
    while (f.canFire() && n < 4) {
      this._fire(a, 1);
      n++;
      if (!w.auto) break;
      if (g.cool > 0) break;
    }
    a.semiBuffer = 0;
  }

  _muzzle(a, out) {
    // com a arma na mão, a boca do cano de verdade (a camada de mira atualiza a cada quadro)
    if (a.pose.muzzleOk) return out.copy(a.pose.muzzle);
    const pl = a.player;
    const yaw = pl.faceYaw ?? pl.heading;
    // mão direita, um pouco à frente do peito
    const side = -0.22;
    return out.set(
      pl.position.x + Math.sin(yaw) * 0.55 + Math.cos(yaw) * side,
      pl.position.y + 1.4 * a.bulk ** 0.3,
      pl.position.z + Math.cos(yaw) * 0.55 - Math.sin(yaw) * side,
    );
  }

  _fire(a, mult) {
    const f = a.fighter;
    const w = f.weapon();
    const g = f.gun();
    const m = f.consumeShot() * mult;
    sfx.emit('fire', { a, w, mult });
    a.pose.kick(w.size === 'large' ? 0.6 : 1);
    if (a.local) this.gamepad?.vibrate(w.size === 'large' ? 0.5 : 0.25, 50);
    f.stealthT = 0;
    const moving = Math.hypot(a.player.velocity.x, a.player.velocity.z) > 3;
    let spread = w.spread * (moving && w.id !== 'vespa' ? 1.6 : 1) * (a.ads ? 0.6 : 1);
    if (w.id === 'pulse' && g.burst <= 3) spread = 0;
    if (f.has('accuracy')) spread = 0;
    const dmg = w.damage * f.damageMul * m;
    const base = { dmg, speed: w.speed, range: w.range, size: w.size === 'large' ? 0.14 : 0.1, color: a.local ? COLORS.player : a.color, weapon: w };
    switch (w.mech) {
      case 'pellets':
        this._spawnShot(a, { ...base, count: w.pellets, size: 0.07 }, spread, true);
        break;
      case 'beam': {
        const n = f.has('prism') ? 3 : 1;
        for (let i = 0; i < n; i++) this._beamShot(a, w, dmg, (i - (n - 1) / 2) * 0.12);
        break;
      }
      case 'charge':
        this._spawnShot(a, { ...base, pierce: w.pierce, size: 0.12 + 0.15 * mult, speed: w.speed, rail: 1 }, 0);
        this.fx.beam(this._muzzle(a, _p0), a.aim, a.local ? COLORS.player : a.color, 0.06 + 0.1 * mult, 0.25);
        break;
      case 'pierce':
        this._spawnShot(a, { ...base, pierce: w.pierce, size: 0.08 }, spread);
        break;
      case 'poison':
        this._spawnShot(a, { ...base, poison: 1, size: 0.06, color: COLORS.poison }, spread);
        break;
      case 'bounce':
        this._spawnShot(a, { ...base, bounces: w.bounces, bounceMul: 1.2 }, spread);
        break;
      case 'burn':
        this._spawnShot(a, { ...base, burn: 1, gravity: w.gravity, puddle: 1, color: COLORS.fire, size: 0.16 }, spread);
        break;
      case 'stun':
        this._spawnShot(a, { ...base, taser: 1, color: COLORS.shock }, 0);
        break;
      case 'return':
        this._spawnShot(a, { ...base, ret: 1, pierce: 99, size: 0.3, disc: 1 }, 0);
        break;
      case 'homing':
        this._spawnShot(a, { ...base, homing: 0.9, size: 0.12 }, spread);
        break;
      case 'rocket':
        this._spawnShot(a, { ...base, aoe: w.aoe, selfDmg: 0.5, size: 0.22, color: COLORS.fire }, spread);
        break;
      case 'chain':
        this._spawnShot(a, { ...base, chain: w.chain, color: COLORS.shock, size: 0.12 }, spread);
        break;
      case 'grenade':
        this._spawnShot(a, { ...base, aoe: w.aoe, gravity: w.gravity, fuse: w.fuse, bounceAll: 1, size: 0.18, lob: 0.25 }, 0);
        break;
      case 'flame':
        this._spawnShot(a, { ...base, flame: 1, burn: 1, pierce: 99, size: 0.25, shieldPierce: 0.5, color: COLORS.fire }, spread, true);
        break;
      case 'gravity':
        this._spawnShot(a, { ...base, aoe: w.aoe, vortex: 1, size: 0.45, color: COLORS.shock }, 0);
        break;
      default:
        this._spawnShot(a, { ...base, shieldMul: w.id === 'plasma' ? 1.5 : 1 }, spread);
    }
  }

  // cria projéteis da mão até a mira; count com leque (fan) ou dispersão aleatória
  _spawnShot(a, o, spread = 0, random = false) {
    const count = o.count ?? 1;
    const m = this._muzzle(a, _p0);
    _d.subVectors(a.aim, m).normalize();
    if (o.lob) _d.y += o.lob;
    _d.normalize();
    const side = _w.crossVectors(_d, UP).normalize();
    const up = _a.crossVectors(side, _d).normalize();
    for (let i = 0; i < count; i++) {
      const dir = _d.clone();
      if (random || count === 1) {
        dir.addScaledVector(side, (Math.random() - 0.5) * 2 * spread).addScaledVector(up, (Math.random() - 0.5) * 2 * spread);
      } else {
        const k = count > 1 ? i / (count - 1) - 0.5 : 0;
        dir.addScaledVector(side, k * (o.spread ?? spread) * 2).addScaledVector(up, (Math.random() - 0.5) * 0.05);
      }
      dir.normalize();
      const speed = o.speed * (o.flame ? rand(0.8, 1.1) : 1);
      this.projectiles.push({
        pos: m.clone(), vel: dir.multiplyScalar(speed), owner: a, team: a.fighter.team,
        dmg: o.dmg, size: o.size ?? 0.12, color: o.color ?? (a.local ? COLORS.player : a.color),
        life: (o.range ?? 80) / Math.max(1, speed) * (o.ret ? 2 : 1) + (o.fuse ?? 0), t: 0,
        pierce: o.pierce ?? 0, hits: new Set(), homing: o.homing ?? 0, gravity: o.gravity ?? 0,
        bounces: o.bounceAll ? 99 : o.bounces ?? 0, bounceMul: o.bounceMul ?? 1, aoe: o.aoe ?? 0, fuse: o.fuse ?? 0,
        o,
      });
    }
  }

  // feixe instantâneo (laser): dano por segundo que sobe no mesmo alvo
  _beamShot(a, w, dmg, yawOff) {
    const f = a.fighter;
    const m = this._muzzle(a, _p0).clone();
    _d.subVectors(a.aim, m).normalize();
    if (yawOff) _d.applyAxisAngle(UP, yawOff);
    let best = Math.min(w.range, this.physics.raycast(m.x, m.y, m.z, _d.x, _d.y, _d.z, w.range, this.cols));
    let hit = null;
    for (const o of this.enemies(a)) {
      const t = this._rayActor(m, _d, best, o);
      if (t < best) {
        best = t;
        hit = o;
      }
    }
    const end = m.clone().addScaledVector(_d, best);
    this.fx.beam(m, end, a.local ? COLORS.player : a.color, 0.07, 0.06);
    if (hit) {
      if (a.laser.target === hit) a.laser.t += 1 / w.rate;
      else a.laser = { target: hit, t: 0 };
      const ramp = 1 + Math.min(1, a.laser.t / 2);
      this._damage(a, hit, { dmg: (dmg / w.rate) * ramp, kind: 'shot', parryable: false, quiet: true, at: end });
    }
  }

  // ---------- projéteis ----------
  _updateProjectiles(dt) {
    const ps = this.projectiles;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      p.t += dt;
      const o = p.o;
      // mapa finito: a cúpula engole o tiro que tenta atravessar (nos dois sentidos)
      if (this.arena) {
        const ins = Math.hypot(p.pos.x - this.arena.x, p.pos.z - this.arena.z) <= this.arena.r;
        if (p.inArena === undefined) p.inArena = ins;
        else if (ins !== p.inArena) {
          ps.splice(i, 1);
          continue;
        }
      }
      if (p.t >= p.life) {
        if (p.aoe) this._explode(p, p.pos);
        ps.splice(i, 1);
        continue;
      }
      if (o.flame) p.size = 0.25 + p.t * 2.2;
      if (p.homing) this._steer(p, dt);
      if (p.gravity) p.vel.y -= p.gravity * dt;
      if (o.ret && !p.returned && p.t > p.life / 4) {
        p.returned = true;
        p.hits.clear();
      }
      if (p.returned) {
        p.owner.chest(_v);
        _d.subVectors(_v, p.pos);
        if (_d.length() < 1.2) {
          ps.splice(i, 1);
          continue;
        }
        p.vel.copy(_d.normalize().multiplyScalar(p.vel.length()));
      }
      _p0.copy(p.pos);
      _p1.copy(p.pos).addScaledVector(p.vel, dt);
      _d.subVectors(_p1, _p0);
      let len = _d.length();
      if (len < 1e-6) continue;
      _d.divideScalar(len);
      // mapa finito: o trecho deste quadro para na cúpula (não acerta ninguém do outro lado)
      let cut = false;
      if (this.arena && p.inArena !== undefined) {
        const t = this._arenaCross(_p0, _d, len, p.inArena);
        if (t < len) {
          cut = true;
          len = Math.max(1e-4, t);
          _p1.copy(_p0).addScaledVector(_d, len);
        }
      }
      let removed = false;
      // lutadores
      for (const a of this.actors) {
        if (a.fighter.dead || a.fighter.team === p.team || p.hits.has(a)) continue;
        const t = this._rayActor(_p0, _d, len, a, p.size * 0.6);
        if (t === Infinity) continue;
        const hp = _p0.clone().addScaledVector(_d, t);
        const f = a.fighter;
        // refletir (habilidade, leque, ou parry com escudo)
        if (f.reflectT > 0 || f.deflectT > 0 || (f.shieldUp && f.shieldT <= 0.2)) {
          p.vel.multiplyScalar(-1);
          p.owner = a;
          p.team = f.team;
          p.hits.clear();
          p.pos.copy(hp).addScaledVector(p.vel, 0.02);
          p.t = Math.min(p.t, p.life * 0.5);
          this.fx.ring(hp, 1.2, COLORS.gold, 0.25);
          if (a.local) this.hud?.toast('REFLETIDO');
          removed = 'reflected';
          break;
        }
        p.hits.add(a);
        if (p.aoe && !o.vortex) {
          this._explode(p, hp);
          removed = true;
          break;
        }
        if (o.vortex) {
          this._vortex(p, hp);
          removed = true;
          break;
        }
        this._projectileHit(p, a, hp);
        if (p.pierce-- <= 0) {
          removed = true;
          break;
        }
      }
      if (removed === 'reflected') continue;
      if (removed) {
        ps.splice(i, 1);
        continue;
      }
      // mundo
      let tw = this.physics.raycast(_p0.x, _p0.y, _p0.z, _d.x, _d.y, _d.z, len, this.cols);
      let normal = null;
      const gy = this.world.getGroundHeight(_p1.x, _p1.z);
      if (tw < len) normal = this._wallNormal(_p0, _d, tw);
      else if (_p1.y < gy) {
        tw = len;
        normal = UP;
      }
      if (normal) {
        const hp = _p0.clone().addScaledVector(_d, Math.max(0, tw - 0.05));
        if (_p1.y < gy) hp.y = gy + 0.05;
        if (p.bounces > 0 && !o.flame) {
          p.bounces--;
          if (!o.bounceAll || p.vel.lengthSq() > 25) sfx.emit('bounce', { at: hp });
          p.vel.reflect(normal);
          if (o.bounceAll) p.vel.multiplyScalar(0.55);
          p.dmg *= p.bounceMul;
          p.pos.copy(hp);
          continue;
        }
        if (o.disc && !p.returned) {
          p.returned = true;
          p.pos.copy(hp);
          continue;
        }
        if (p.aoe && !o.vortex) this._explode(p, hp);
        else if (o.vortex) this._vortex(p, hp);
        else if (o.puddle) this._zone(p.owner, hp, { radius: 2.5, dur: 4, dps: 8, burn: 1 }, COLORS.fire);
        else if (!o.flame) this.fx.burst(hp, 0.35, p.color, 0.18);
        if (!p.aoe && !o.flame && !o.puddle) sfx.emit('impact', { at: hp, size: p.size, energy: !!o.weapon?.energy });
        ps.splice(i, 1);
        continue;
      }
      if (cut) {
        ps.splice(i, 1);
        continue;
      }
      p.pos.copy(_p1);
      const vl = p.vel.length();
      _w.copy(p.vel).divideScalar(vl || 1);
      const bl = o.flame ? p.size : Math.min(4, Math.max(p.size * 2.5, vl * 0.022));
      this.fx.bolt(p.pos, _w, bl, p.size, p.color, o.flame ? 1.5 : 3);
    }
  }

  // distância ao longo do segmento até cruzar a cúpula (no plano XZ), ou Infinity se não cruza
  _arenaCross(p0, d, len, wasInside) {
    const a = this.arena;
    const fx = p0.x - a.x;
    const fz = p0.z - a.z;
    const A = d.x * d.x + d.z * d.z;
    if (A < 1e-9) return Infinity;
    const B = 2 * (fx * d.x + fz * d.z);
    const C = fx * fx + fz * fz - a.r * a.r;
    const disc = B * B - 4 * A * C;
    if (disc < 0) return Infinity;
    const q = Math.sqrt(disc);
    const t = wasInside ? (-B + q) / (2 * A) : (-B - q) / (2 * A); // saindo: raiz de fora; entrando: de dentro
    return t >= 0 && t <= len ? t : Infinity;
  }

  // normal aproximada da parede: testa qual componente da direção, invertida, sai do obstáculo
  _wallNormal(o, d, t) {
    const hp = _b.copy(o).addScaledVector(d, Math.max(0, t - 0.08));
    const cands = [new Vector3(-Math.sign(d.x), 0, 0), new Vector3(0, 0, -Math.sign(d.z)), new Vector3(0, -Math.sign(d.y), 0)];
    let best = cands[0];
    let bestT = -1;
    for (const c of cands) {
      // raio curto na direção refletida por esse eixo
      const r = d.clone().reflect(c);
      const tt = this.physics.raycast(hp.x, hp.y, hp.z, r.x, r.y, r.z, 0.6, this.cols);
      if (tt > bestT) {
        bestT = tt;
        best = c;
      }
    }
    return best;
  }

  _steer(p, dt) {
    let best = null;
    let bd = 45;
    _w.copy(p.vel).normalize();
    for (const a of this.actors) {
      if (a.fighter.dead || a.fighter.team === p.team || p.hits.has(a) || a.fighter.stealthT > 0) continue;
      a.chest(_v);
      _d.subVectors(_v, p.pos);
      const dist = _d.length();
      if (dist > bd || _d.dot(_w) < dist * 0.2) continue;
      bd = dist;
      best = _v.clone();
    }
    for (const e of this.entities) if (e.type === 'decoy' && e.owner.fighter.team !== p.team) {
      const dist = e.position.distanceTo(p.pos);
      if (dist < bd) {
        bd = dist;
        best = e.position.clone().setY(e.position.y + 1.2);
      }
    }
    if (!best) return;
    const sp = p.vel.length();
    _d.subVectors(best, p.pos).normalize();
    _w.lerp(_d, Math.min(1, p.homing * 4 * dt)).normalize();
    p.vel.copy(_w).multiplyScalar(sp);
  }

  _projectileHit(p, a, hp) {
    const o = p.o;
    const w = o.weapon;
    const inAir = !a.player.onGround;
    const crit = w?.id === 'revolver' ? 2.2 : 1.75;
    _d.copy(p.vel).setY(0).normalize();
    this._damage(p.owner, a, {
      dmg: p.dmg, kind: 'shot', parryable: false, critMul: crit, shieldMul: o.shieldMul, shieldPierce: o.shieldPierce,
      poison: o.poison, burn: o.burn, burnDps: p.dmg * 0.6 + 3, stun: o.taser ? (inAir ? 1.5 : 0.8) : o.stun, slow: o.slow, slowDur: o.slowDur,
      knock: o.knock ?? (o.size > 0.3 ? 4 : 0.6), dir: _d.clone(), quiet: o.flame, at: hp.clone(),
    });
    if (!o.flame) this.fx.burst(hp, 0.3 + p.size, p.color, 0.15);
    if (o.chain) {
      let from = a;
      const done = new Set([a]);
      for (let k = 0; k < o.chain; k++) {
        let next = null;
        let bd = 9;
        for (const b of this.enemies(p.owner)) {
          if (done.has(b)) continue;
          const dd = b.pos.distanceTo(from.pos);
          if (dd < bd) {
            bd = dd;
            next = b;
          }
        }
        if (!next) break;
        done.add(next);
        this.fx.beam(from.chest(_a).clone(), next.chest(_b).clone(), COLORS.shock, 0.06, 0.2);
        this._damage(p.owner, next, { dmg: p.dmg * 0.7, kind: 'shot', parryable: false });
        from = next;
      }
    }
  }

  _explode(p, at) {
    const r = p.aoe;
    sfx.emit('explode', { at: at.clone(), r, owner: p.owner });
    this.fx.burst(at, r, p.o.color === COLORS.shock ? COLORS.shock : COLORS.fire, 0.45, 0.8);
    this.fx.ring(at, r * 1.1, COLORS.fire, 0.4);
    for (const a of this.actors) {
      if (a.fighter.dead) continue;
      const self = a === p.owner;
      if (!self && a.fighter.team === p.team) continue;
      if (self && !p.o.selfDmg) continue;
      a.chest(_v);
      const dist = _v.distanceTo(at);
      if (dist > r + a.radius) continue;
      const k = 1 - 0.5 * Math.min(1, dist / r);
      _d.subVectors(_v, at).setY(0).normalize();
      this._damage(p.owner, a, { dmg: p.dmg * k * (self ? p.o.selfDmg : 1), kind: 'aoe', parryable: false, knock: 9 * k, lift: 5 * k, dir: _d.clone(), self });
    }
  }

  _vortex(p, at) {
    sfx.emit('vortex', { at: at.clone() });
    this.entities.push({ type: 'vortex', position: at.clone(), t: 0, dur: 0.9, owner: p.owner, radius: p.aoe, dmg: p.dmg });
    this.fx.zone(at.clone().setY(at.y - 1), p.aoe, COLORS.shock, 0.9, { height: 2, alpha: 0.3, spin: 6 });
  }

  // munição/recarga/recarga de habilidade de um jogador remoto: quem decide é a máquina dele (a
  // intenção só chega quando ele pôde atirar), então a cópia local nunca fica sem
  _netRefill(a) {
    const f = a.fighter;
    for (const g of Object.values(f.guns)) {
      if (g.mag != null) g.mag = Math.max(g.mag, 1);
      g.heat = 0;
      g.overheated = false;
    }
    for (const k of Object.keys(f.cd)) f.cd[k] = 0;
    a.player.state.stamina = 1;
  }

  // ---------- dano ----------
  _damage(src, tgt, h) {
    // multiplayer: dano em jogador remoto é decidido pela vítima (a máquina dela simula este mesmo
    // golpe/tiro e avisa); aqui só o retorno imediato para quem acertou
    if (tgt.remote) {
      if (src?.local && !h.self && h.kind !== 'dot' && !tgt.fighter.dead) {
        this.hud?.hitMarker(false, false);
        sfx.emit('hit', { src, tgt, h, r: null });
      }
      return { dealt: 0 };
    }
    if (src && src !== tgt) {
      const sf = src.fighter;
      if (!h.self && h.kind !== 'dot' && Math.random() < sf.stats.crit) {
        h.dmg *= h.critMul ?? 1.75;
        h.crit = true;
      }
      if (sf.ambush) {
        h.dmg *= 1.5;
        sf.ambush = false;
        sf.stealthT = 0;
      }
      sf.combatT = 0;
      if (h.kind === 'melee') sf.stealthT = 0;
    }
    const f = tgt.fighter;
    h.part = this._hitZone(tgt, h, src);
    const r = f.takeHit(h);
    if (h.kind !== 'dot') sfx.emit('hit', { src, tgt, h, r });
    if (r.partsBroken && !r.killed) this._partsBroken(tgt, r.partsBroken);
    tgt.chest(_v);
    const top = _v.clone().setY(_v.y + 0.7);
    if (r.parried) {
      this.fx.ring(_v, 1.6, COLORS.gold, 0.3);
      this.fx.number(top, 'PARRY', 'parry');
      if (h.kind === 'melee' && src) {
        const shock = tgt.fighter.slot === 'melee' && tgt.fighter.stats.melee.fx.parryShock;
        if (src.remote) this.net?.sendFx(src, shock ? 1.5 : 0.7);
        else src.fighter.applyStatus({ stun: shock ? 1.5 : 0.7, force: true });
        src.atk = null;
        if (shock) this._damage(tgt, src, { dmg: 8, kind: 'aoe', parryable: false });
      }
      if (tgt.local) this.gamepad?.vibrate(0.3, 60);
      if (tgt.local) this.net?.sendHurt(src, h, r);
      return r;
    }
    if (r.broke) this.fx.number(top, 'ESCUDO QUEBROU', 'broke');
    if (r.blocked && r.dealt <= 0) {
      this.fx.burst(_v, 1.2, 0x40e8ff, 0.18, 0.5);
      if (src?.local || tgt.local) this.fx.number(top, 'bloqueio', 'block');
    }
    if (r.dealt > 0) {
      tgt.lastHitBy = src;
      f.applyStatus(h);
      if (h.knock && h.dir) {
        tgt.player.velocity.addScaledVector(h.dir, h.knock * (1 / Math.sqrt(tgt.bulk)));
        if (h.lift) {
          tgt.player.velocity.y = Math.max(tgt.player.velocity.y, h.lift);
          tgt.player.onGround = false;
        }
      }
      if (!h.quiet || Math.random() < 0.2) this.fx.number(top, Math.round(r.dealt).toString(), `${h.crit ? 'crit' : ''} ${tgt.local ? 'hurt' : ''}`);
      if (src?.local) this.hud?.hitMarker(h.crit, r.killed);
      if (tgt.local) {
        this.hud?.hurt();
        this.gamepad?.vibrate(0.6, 90);
      }
    }
    if (tgt.local && (r.dealt > 0 || r.blocked || r.broke)) this.net?.sendHurt(src, h, r);
    if (r.killed) this._onKill(src, tgt);
    return r;
  }

  _onKill(src, tgt) {
    sfx.emit('kill', { src, tgt });
    tgt.atk = null;
    tgt.lock = null;
    for (const o of this.actors) if (o.lock === tgt) o.lock = null;
    // multiplayer: placar e mural de abates vêm do servidor
    if (this.net) {
      if (tgt.local) this.net.sendKill(src);
      return;
    }
    if (src && src !== tgt) src.fighter.kills++;
    this.hud?.killFeed(src?.fighter.name ?? null, tgt.fighter.name, src?.local, tgt.local);
    this.onKill?.(src, tgt);
  }

  _respawn(a) {
    // online o servidor escolhe o ponto (longe de quem está vivo); sem ponto dele, perto de onde morreu
    const sp = a.local ? this.net?.takeSpawn?.() : null;
    const p = sp
      ? new Vector3(sp.x, Math.max(sp.y, this.physics.floorAt(sp.x, sp.z, sp.y + 2).y) + 0.5, sp.z)
      : (this.findSpawn?.(a.local ? a.pos : this.local.pos, a.local ? 0 : 25, a.local ? 60 : 45) ?? a.spawnAt);
    a.player.position.copy(p);
    a.player.velocity.set(0, 0, 0);
    if (a.local) this.camCtrl?.faceOpen?.(p, this.physics);
    a.player.cables.detachAll();
    a.fighter.respawn();
    this._resetKit(a);
    sfx.emit('respawn', { a });
    a.player.group.visible = true;
  }

  // renasce com a montagem da Oficina (as peças trocadas na partida ficam para trás)
  _resetKit(a) {
    if (!a.profile || a.remote) {
      this.refit(a);
      return;
    }
    const changed = JSON.stringify(a.kit?.look) !== JSON.stringify(a.profile.look);
    if (changed) {
      a.kit = structuredClone(a.profile);
      applyAppearance(a.player.rig, a.kit, a.player.animator);
      a.shownBroken = {};
      if (a.local) this.net?.sendKit?.(a.kit);
    }
    this.refit(a);
    a.fighter.respawn(); // vida cheia já com os máximos da montagem nova
  }

  // ---------- habilidades ----------
  _tryAbility(a, key) {
    const f = a.fighter;
    const ab = f.abilities()[key];
    if (!ab || !ab.fx) {
      if (a.local) this.hud?.toast('SEM HABILIDADE ATIVA');
      return false;
    }
    if (f.cd[key] > 0) return false;
    if (this._ability(a, ab.fx)) {
      f.cdMax[key] = ab.cd * f.stats.cooldown;
      f.cd[key] = f.cdMax[key];
      if (a.local) this.hud?.abilityUsed(key, ab.name);
      sfx.emit('ability', { a, fx: ab.fx, key });
      return true;
    }
    return false;
  }

  _ability(a, fx) {
    const f = a.fighter;
    const pl = a.player;
    const dm = f.damageMul;
    a.faceT = 0.5;
    const col = a.local ? COLORS.player : a.color;
    switch (fx.type) {
      case 'scan':
        f.scanT = fx.dur;
        this.fx.ring(a.pos, 30, col, 0.8);
        return true;
      case 'nova':
        a.pose.playCast(fx.spin ? 'spin' : 'cast');
        this._nova(a, { ...fx, dmg: (fx.dmg ?? 0) * dm });
        return true;
      case 'barrier':
        f.absorb = fx.absorb;
        f.absorbT = fx.dur;
        return true;
      case 'stealth':
        f.stealthT = fx.dur;
        f.ambush = true;
        if (fx.speed) f.addBuff({ speed: fx.speed }, fx.dur);
        this.fx.burst(a.chest(_v), 1.5, col, 0.3, 0.4);
        return true;
      case 'buff': {
        const b = { ...fx };
        delete b.type;
        delete b.dur;
        if (b.nextShot) f.nextShot = b.nextShot;
        f.addBuff(b, fx.dur);
        this.fx.ring(a.pos, 2, b.damage ? COLORS.fire : col, 0.4);
        return true;
      }
      case 'heal':
        if (fx.dur) {
          f.st.hot = fx.dur;
          f.st.hotRate = (f.liveMaxHp * fx.pct) / fx.dur;
        } else this.fx.number(a.chest(_v).setY(_v.y + 0.7), `+${Math.round(f.heal(f.liveMaxHp * fx.pct))}`, 'heal');
        if (fx.stamina) pl.state.stamina = 1;
        this.fx.burst(a.chest(_v), 1.4, COLORS.heal, 0.5, 0.5);
        return true;
      case 'decoy': {
        const yaw = pl.heading;
        const pos = a.pos.clone().add(new Vector3(Math.sin(yaw) * 2.5, 0, Math.cos(yaw) * 2.5));
        pos.y = this.physics.floorAt(pos.x, pos.z, pos.y + 1).y;
        const mesh = this.fx.prop('decoy', col);
        mesh.position.copy(pos);
        this.entities.push({ type: 'decoy', position: pos, t: 0, dur: fx.dur, owner: a, mesh, radius: 0.4 });
        f.stealthT = Math.max(f.stealthT, 1.2);
        return true;
      }
      case 'shot':
        a.pose.playCast('cast');
        this._spawnShot(a, { ...fx, dmg: fx.dmg * dm, color: fx.wave ? COLORS.white : col }, fx.spread ?? 0.02);
        return true;
      case 'stream':
        a.stream = { t: fx.dur, acc: 0, fx: { ...fx, dmg: fx.dmg * dm } };
        return true;
      case 'turret': {
        const yaw = pl.heading;
        const pos = a.pos.clone().add(new Vector3(Math.sin(yaw) * 1.5, 0, Math.cos(yaw) * 1.5));
        pos.y = this.physics.floorAt(pos.x, pos.z, pos.y + 1).y;
        const mesh = this.fx.prop('turret', col);
        mesh.position.copy(pos);
        this.entities.push({ type: 'turret', position: pos, t: 0, dur: fx.dur, owner: a, mesh, fx: { ...fx, dmg: fx.dmg * dm }, acc: 0 });
        return true;
      }
      case 'shieldUp':
        f.shield = 1;
        f.shieldLock = 0;
        f.shieldFreeT = fx.dur;
        this.fx.ring(a.pos, 2.5, 0x40e8ff, 0.4);
        return true;
      case 'grab': {
        const t = a.lock ?? this._pickTarget(a, fx.range, 0.3) ?? (a.bot ? a.bot.target : null);
        if (!t || t.fighter?.dead || t.pos.distanceTo(a.pos) > fx.range) {
          if (a.local) this.hud?.toast('SEM ALVO');
          return false;
        }
        this.fx.beam(a.chest(_a).clone(), t.chest(_b).clone(), col, 0.05, 0.3);
        _d.subVectors(a.pos, t.pos);
        const dist = _d.length();
        _d.normalize();
        t.player.velocity.copy(_d).multiplyScalar(Math.min(30, dist * 2.2));
        t.player.velocity.y = 4;
        t.player.onGround = false;
        t.player.cables.detachAll();
        this._damage(a, t, { dmg: (fx.dmg ?? 0) * dm, kind: 'shot', parryable: false, stun: fx.stun });
        return true;
      }
      case 'mine':
        for (let i = 0; i < fx.count; i++) {
          const ang = pl.heading + Math.PI + (i - (fx.count - 1) / 2) * 0.9;
          const pos = a.pos.clone().add(new Vector3(Math.sin(ang) * 1.8, 0, Math.cos(ang) * 1.8));
          pos.y = this.physics.floorAt(pos.x, pos.z, pos.y + 1).y + 0.04;
          const mesh = this.fx.prop('mine', col);
          mesh.position.copy(pos);
          this.entities.push({ type: 'mine', position: pos, t: 0, dur: 30, owner: a, mesh, fx: { ...fx, dmg: fx.dmg * dm } });
        }
        return true;
      case 'zip': {
        const m = a.chest(_a);
        _d.subVectors(a.aim, m);
        const dist = Math.min(fx.range, _d.length());
        if (dist < 3) return false;
        _d.normalize();
        pl.velocity.copy(_d).multiplyScalar(Math.min(48, dist * 2.4));
        pl.velocity.y += 4;
        pl.onGround = false;
        this.fx.beam(m.clone(), m.clone().addScaledVector(_d, dist), col, 0.04, 0.35);
        return true;
      }
      case 'smoke': {
        const e = { type: 'zone', position: a.pos.clone(), t: 0, dur: fx.dur, owner: a, fx: { radius: fx.radius, smoke: 1 }, acc: 0 };
        e.vis = this.fx.zone(e.position, fx.radius, 0x9aa0b8, fx.dur, { height: 3.5, alpha: 0.35 });
        this.entities.push(e);
        return true;
      }
      case 'reflect':
        f.reflectT = fx.dur;
        this.fx.ring(a.chest(_v), 1.5, COLORS.gold, 0.3);
        return true;
      case 'drone': {
        const mesh = this.fx.prop('drone', COLORS.heal);
        this.entities.push({ type: 'drone', position: a.pos.clone(), t: 0, dur: fx.dur, owner: a, mesh, fx });
        return true;
      }
      case 'dash': {
        const yaw = a.lock ? Math.atan2(a.lock.pos.x - a.pos.x, a.lock.pos.z - a.pos.z) : Math.atan2(a.aim.x - a.pos.x, a.aim.z - a.pos.z);
        const dur = 0.22;
        a.dash = { t: dur, dir: new Vector3(Math.sin(yaw), 0, Math.cos(yaw)), speed: fx.dist / dur, dmg: (fx.dmg ?? 0) * dm, knock: fx.knock ?? 6, hit: new Set() };
        if (fx.invuln) f.invulnT = Math.max(f.invulnT, dur + 0.1);
        a.pose.playCast(fx.dmg ? 'thrust' : 'cast');
        return true;
      }
      case 'blink': {
        const yaw = Math.atan2(a.aim.x - a.pos.x, a.aim.z - a.pos.z);
        _d.set(Math.sin(yaw), 0, Math.cos(yaw));
        const o = a.pos;
        const t = this.physics.raycast(o.x, o.y + 1, o.z, _d.x, 0, _d.z, fx.dist, this.cols);
        const dist = Math.max(0, Math.min(fx.dist, t - 0.7));
        this.fx.burst(a.chest(_v), 1, col, 0.25, 0.6);
        pl.position.addScaledVector(_d, dist);
        const floor = this.physics.floorAt(pl.position.x, pl.position.z, pl.position.y + 1.2).y;
        if (pl.position.y < floor) pl.position.y = floor;
        this.fx.burst(a.chest(_v), 1, col, 0.25, 0.6);
        f.invulnT = Math.max(f.invulnT, 0.15);
        return true;
      }
      case 'leap': {
        const yaw = Math.atan2(a.aim.x - a.pos.x, a.aim.z - a.pos.z);
        pl.velocity.set(Math.sin(yaw) * fx.fwd, fx.up, Math.cos(yaw) * fx.fwd);
        pl.onGround = false;
        pl.cables.detachAll();
        a.leap = { fx: { ...fx, dmg: (fx.dmg ?? 0) * dm }, t: 0 };
        return true;
      }
      case 'zone': {
        const at = fx.at === 'aim' ? a.aim.clone() : a.pos.clone();
        if (fx.at === 'aim') at.y = this.physics.floorAt(at.x, at.z, at.y + 0.5).y;
        this._zone(a, at, { ...fx, dps: fx.dps * dm }, fx.poison ? COLORS.poison : fx.burn ? COLORS.fire : fx.arc ? COLORS.shock : col);
        return true;
      }
      default:
        return false;
    }
  }

  _zone(owner, at, fx, color) {
    const e = { type: 'zone', position: at.clone(), t: 0, dur: fx.dur, owner, fx, acc: 0 };
    e.vis = this.fx.zone(e.position, fx.radius, color, fx.dur, { height: fx.arc ? 4 : 1.6, alpha: 0.25, follow: fx.follow ? owner.pos : null, spin: fx.saw ? 12 : 0.6 });
    this.entities.push(e);
  }

  _nova(a, fx) {
    const yaw = a.player.faceYaw ?? a.player.heading;
    const col = fx.burn ? COLORS.fire : fx.slow ? COLORS.ice : fx.stun ? COLORS.shock : a.local ? COLORS.player : a.color;
    this.fx.ring(a.pos.clone().setY(a.pos.y + 0.3), fx.radius, col, 0.4);
    if (!fx.cone) this.fx.burst(a.chest(_v), fx.radius * 0.6, col, 0.3, 0.35);
    for (const o of this.enemies(a)) {
      _d.subVectors(o.pos, a.pos);
      const dy = _d.y;
      _d.y = 0;
      const dist = _d.length();
      if (dist > fx.radius + o.radius || Math.abs(dy) > 3.5) continue;
      if (fx.cone && dist > 0.6 && Math.abs(wrap(Math.atan2(_d.x, _d.z) - yaw)) > fx.cone / 2) continue;
      _d.normalize();
      this._damage(a, o, { dmg: fx.dmg ?? 0, kind: 'aoe', parryable: false, stun: fx.stun, slow: fx.slow, slowDur: fx.slowDur, burn: fx.burn, bleed: fx.bleed, bleedDps: (fx.dmg ?? 10) * 0.15, knock: fx.knock ?? 3, lift: fx.lift, dir: _d.clone() });
    }
  }

  _dashStep(a, dt) {
    const d = a.dash;
    const pl = a.player;
    d.t -= dt;
    pl.velocity.x = d.dir.x * d.speed;
    pl.velocity.z = d.dir.z * d.speed;
    if (pl.velocity.y < 0) pl.velocity.y *= 0.5;
    if (d.dmg > 0) {
      for (const o of this.enemies(a)) {
        if (d.hit.has(o) || o.pos.distanceTo(a.pos) > 1.8) continue;
        d.hit.add(o);
        this._damage(a, o, { dmg: d.dmg, kind: 'melee', parryable: true, knock: d.knock, lift: 3, dir: d.dir.clone() });
      }
    }
    this.fx.bolt(a.chest(_v), d.dir, 1.6, 0.25, a.local ? COLORS.player : a.color, 2);
    if (d.t <= 0) {
      pl.velocity.x *= 0.35;
      pl.velocity.z *= 0.35;
      a.dash = null;
    }
  }

  // ---------- objetos no mundo ----------
  _updateEntities(dt) {
    const es = this.entities;
    for (let i = es.length - 1; i >= 0; i--) {
      const e = es[i];
      e.t += dt;
      const owner = e.owner;
      const enemies = this.enemies(owner);
      if (e.type === 'mine') {
        e.mesh.children[1].visible = e.t < 0.6 || Math.sin(e.t * 10) > 0;
        if (e.t > 0.6) {
          const hit = enemies.find((o) => o.pos.distanceTo(e.position) < 1.6);
          if (hit) {
            this._explode({ aoe: e.fx.radius, dmg: e.fx.dmg, owner, team: owner.fighter.team, o: { color: COLORS.fire } }, e.position.clone().setY(e.position.y + 0.3));
            e.t = e.dur;
          }
        }
      } else if (e.type === 'turret') {
        e.acc += dt;
        let tgt = null;
        let bd = e.fx.range;
        for (const o of enemies) {
          if (o.fighter.stealthT > 0) continue;
          const dd = o.pos.distanceTo(e.position);
          if (dd < bd) {
            bd = dd;
            tgt = o;
          }
        }
        if (tgt) {
          tgt.chest(_v);
          e.mesh.rotation.y = Math.atan2(_v.x - e.position.x, _v.z - e.position.z);
          if (e.acc >= 1 / e.fx.rate) {
            e.acc = 0;
            const from = e.position.clone().setY(e.position.y + 0.8);
            _d.subVectors(_v, from).normalize();
            this.projectiles.push({ pos: from, vel: _d.clone().multiplyScalar(90), owner, team: owner.fighter.team, dmg: e.fx.dmg, size: 0.08, color: owner.local ? COLORS.player : owner.color, life: e.fx.range / 90 + 0.1, t: 0, pierce: 0, hits: new Set(), homing: 0, gravity: 0, bounces: 0, bounceMul: 1, aoe: 0, fuse: 0, o: {} });
          }
        }
      } else if (e.type === 'drone') {
        const ang = e.t * 2;
        owner.chest(_v);
        e.position.set(_v.x + Math.cos(ang) * 0.9, _v.y + 0.6 + Math.sin(e.t * 3) * 0.1, _v.z + Math.sin(ang) * 0.9);
        e.mesh.position.copy(e.position);
        if (!owner.fighter.dead) owner.fighter.heal(e.fx.heal * dt);
        if (owner.fighter.dead) e.t = e.dur;
      } else if (e.type === 'decoy') {
        e.mesh.rotation.y += dt * 0.5;
        e.mesh.visible = Math.sin(e.t * 25) > -0.8;
      } else if (e.type === 'zone') {
        const fx = e.fx;
        if (fx.follow) e.position.copy(owner.pos);
        if (fx.smoke) {
          if (owner.pos.distanceTo(e.position) < fx.radius) owner.fighter.stealthT = Math.max(owner.fighter.stealthT, 0.3);
        } else {
          e.acc += dt;
          if (e.acc >= 0.5) {
            e.acc -= 0.5;
            for (const o of enemies) {
              if (o.pos.distanceTo(e.position) > fx.radius + o.radius) continue;
              if (fx.arc) this.fx.beam(e.position.clone().setY(e.position.y + 4), o.chest(_v).clone(), COLORS.shock, 0.06, 0.15);
              this._damage(owner, o, { dmg: fx.dps * 0.5, kind: 'aoe', parryable: false, poison: fx.poison, burn: fx.burn, slow: fx.slow, quiet: true });
            }
          }
        }
      } else if (e.type === 'vortex') {
        for (const o of enemies) {
          _d.subVectors(e.position, o.pos);
          const dd = _d.length();
          if (dd > e.radius || dd < 0.5) continue;
          o.player.velocity.addScaledVector(_d.normalize(), 30 * dt);
        }
        if (e.t >= e.dur) this._explode({ aoe: e.radius * 0.6, dmg: e.dmg, owner, team: owner.fighter.team, o: { color: COLORS.shock } }, e.position);
      }
      if (e.t >= e.dur) {
        if (e.mesh) this.fx.remove(e.mesh);
        es.splice(i, 1);
      }
    }
  }

  // ---------- visual por lutador ----------
  _visual(a, dt) {
    const f = a.fighter;
    const pl = a.player;
    a.bubble.visible = !f.dead && (f.shieldUp || f.absorb > 0 || f.reflectT > 0);
    if (a.bubble.visible) {
      a.bubble.position.copy(pl.position);
      a.bubble.scale.setScalar(a.bulk);
      const mat = a.bubble.userData.mat;
      mat.color.set(f.reflectT > 0 ? COLORS.gold : f.absorb > 0 && !f.shieldUp ? 0xffc23a : 0x40e8ff).multiplyScalar(f.shieldUp && f.shieldT < 0.2 ? 3 : 1);
      mat.opacity = f.shieldUp ? 0.05 + 0.08 * f.shield : 0.07;
    }
    // invisível: inimigos somem (tremulam); o jogador local fica translúcido no visual da câmera
    if (f.dead) {
      pl.group.visible = f.deadT < 1.2 ? Math.sin(f.deadT * 40) > 0 : false;
    } else if (f.stealthT > 0) {
      pl.group.visible = a.local ? Math.sin(this.time * 30) > -0.6 : Math.sin(this.time * 47 + a.pos.x) > 0.93;
    } else pl.group.visible = true;
    if (pl.fx) pl.fx.visible = pl.group.visible;
  }
}
