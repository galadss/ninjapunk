// Estado de combate de um lutador (jogador, bot ou, no multiplayer, o servidor): vida, escudo com
// parry, munição/calor das armas, recarga, recargas de habilidade, buffs e estados (atordoado,
// lento, queimando, envenenado, sangrando). Puro (sem Three.js) para poder rodar no servidor.
export const SHIELD = {
  parry: 0.2, // janela de parry depois de levantar o escudo (s)
  drain: 0.1, // gasto por segundo segurando
  blockBase: 0.1, // gasto por bloqueio + dano/blockDiv
  blockDiv: 220,
  regenCombat: 0.07,
  regenIdle: 0.32,
  combatTime: 4, // segundos sem dar/levar dano para sair de combate
  brokenLock: 1.2, // escudo quebrado: tempo sem poder levantar
};
export const SLOTS = ['melee', 'sidearm', 'longgun'];
// peças com vida própria (cabeça leva o tronco; se ela zera, o lutador cai)
export const PARTS = ['head', 'armL', 'armR', 'legs'];
export const BROKEN_TO_HEAD = 0.5; // golpe numa peça já destruída: metade passa para a cabeça (escolha do Gio)
const DRAW = 0.28; // tempo para sacar outra arma

export class Fighter {
  constructor(id, name, team = id) {
    this.id = id;
    this.name = name;
    this.team = team;
    // vida por peça; hp/maxHp (getters) são a soma, para barras e IA
    this.part = Object.fromEntries(PARTS.map((k) => [k, { hp: 25, max: 25 }]));
    this.partsDirty = false; // alguma peça quebrou (o combate refaz stats e visual)
    this.lastPart = null;
    this.shield = 1;
    this.shieldUp = false;
    this.shieldT = 0;
    this.shieldLock = 0;
    this.combatT = 99;
    this.dead = false;
    this.deadT = 0;
    this.slot = 'melee';
    this.lastRanged = 'sidearm';
    this.drawT = 0;
    this.guns = {};
    this.reload = null;
    this.cd = { 1: 0, 2: 0, 3: 0, 4: 0, Z: 0, X: 0 };
    this.cdMax = { 1: 1, 2: 1, 3: 1, 4: 1, Z: 1, X: 1 };
    this.buffs = [];
    this.st = { stun: 0, stunImmune: 0, slow: 0, slowK: 1, burn: 0, poison: 0, poisonStacks: 0, bleed: 0, bleedDps: 0, burnDps: 0, poisonDps: 0, hot: 0, hotRate: 0 };
    this.absorb = 0;
    this.absorbT = 0;
    this.stealthT = 0;
    this.reflectT = 0;
    this.deflectT = 0;
    this.invulnT = 0;
    this.shieldFreeT = 0;
    this.scanT = 0;
    this.ambush = false;
    this.frenzy = 0;
    this.frenzyT = 0;
    this.nextShot = 1;
    this.kills = 0;
    this.deaths = 0;
  }

  get hp() {
    let t = 0;
    for (const k of PARTS) t += this.part[k].hp;
    return t;
  }

  // atribuir a soma (testes, rede antiga): reparte na proporção do máximo de cada peça
  set hp(v) {
    const max = this.maxHp;
    const k = max > 0 ? Math.max(0, v) / max : 0;
    for (const p of PARTS) this.part[p].hp = Math.min(this.part[p].max, this.part[p].max * k);
  }

  get maxHp() {
    let t = 0;
    for (const k of PARTS) t += this.part[k].max;
    return t;
  }

  set maxHp(_) {
    /* derivado das peças */
  }

  broken(k) {
    return k !== 'head' && this.part[k].hp <= 0;
  }

  brokenSet() {
    const o = {};
    for (const k of PARTS) if (this.broken(k)) o[k] = true;
    return o;
  }

  // fresh: peça recém-trocada (entra com vida cheia)
  setStats(stats, fresh = null) {
    this.stats = stats;
    for (const k of PARTS) {
      const p = this.part[k];
      const max = stats.partHp?.[k] ?? Math.round(stats.hp / 4);
      const ratio = p.max ? p.hp / p.max : 1;
      p.max = max;
      p.hp = k === fresh ? max : ratio > 0 ? Math.max(1, Math.round(max * ratio)) : 0;
    }
    for (const slot of ['sidearm', 'longgun']) {
      const w = stats[slot];
      const g = this.guns[slot];
      if (!g || g.id !== w.id) this.guns[slot] = newGun(w);
    }
    const ab = this.abilities();
    for (const k of Object.keys(this.cd)) this.cdMax[k] = ab[k] ? ab[k].cd * stats.cooldown : 1;
  }

  // habilidades por tecla; Z = arma em mãos
  abilities() {
    const s = this.stats;
    return { ...s.abilities, Z: s[this.slot].active ?? null };
  }

  weapon() {
    return this.stats[this.slot];
  }

  gun() {
    return this.guns[this.slot] ?? null;
  }

  buff(key) {
    let v = key === 'reduction' ? 0 : 1;
    for (const b of this.buffs) {
      if (b.fx[key] == null) continue;
      if (key === 'reduction') v = Math.max(v, b.fx[key]);
      else if (typeof b.fx[key] === 'number' && key !== 'noHeat' && key !== 'root' && key !== 'accuracy' && key !== 'prism' && key !== 'hover') v *= b.fx[key];
      else v = b.fx[key];
    }
    return v;
  }

  has(key) {
    return this.buffs.some((b) => b.fx[key]);
  }

  addBuff(fx, dur) {
    this.buffs.push({ fx, t: dur });
  }

  get inCombat() {
    return this.combatT < SHIELD.combatTime;
  }

  get stunned() {
    return this.st.stun > 0;
  }

  get speedMul() {
    return this.buff('speed') * this.st.slowK * (this.shieldUp ? 0.7 : 1) * (this.has('root') ? 0.05 : 1);
  }

  get damageMul() {
    return this.stats.damage * this.buff('damage');
  }

  // ---------- troca de arma ----------
  switchTo(slot) {
    if (slot === this.slot || this.dead) return false;
    if (this.reload && this.reload.kind !== 'vent') this.reload = null; // recarga física cancela; ventilação continua
    this.slot = slot;
    if (slot !== 'melee') this.lastRanged = slot;
    this.drawT = DRAW;
    return true;
  }

  // ---------- escudo ----------
  raiseShield(on) {
    if (on && !this.shieldUp) {
      if (this.shieldLock > 0 || this.shield < 0.05 || this.stunned) return;
      this.shieldUp = true;
      this.shieldT = 0;
    } else if (!on) this.shieldUp = false;
  }

  // ---------- armas de fogo ----------
  canFire() {
    const g = this.gun();
    if (!g || this.drawT > 0 || this.stunned || this.shieldUp) return false;
    if (g.cool > 0) return false;
    if (g.overheated) return false;
    if (g.mag != null && g.mag <= 0) return false;
    if (this.reload && this.reload.slot === this.slot && this.reload.kind !== 'per') return false;
    return true;
  }

  // consome um disparo; devolve o multiplicador do tiro (sobrecarga da railgun)
  consumeShot() {
    const g = this.gun();
    const w = this.weapon();
    if (this.reload && this.reload.slot === this.slot) this.reload = null; // atirar interrompe a recarga cartucho a cartucho
    g.cool = 1 / w.rate;
    g.idle = 0;
    g.burst++;
    if (g.mag != null) {
      g.mag--;
      if (g.mag <= 0) this.startReload(true);
    } else if (!this.has('noHeat')) {
      g.heat = Math.min(1, g.heat + w.heat);
      if (g.heat >= 1) {
        g.overheated = true;
        this.reload = { slot: this.slot, kind: 'vent', t: 0, dur: w.energy.vent };
      }
    }
    const m = this.nextShot;
    this.nextShot = 1;
    return m;
  }

  // segurar G (ou automática ao esvaziar)
  startReload(auto = false) {
    const g = this.gun();
    const w = this.weapon();
    if (!g || (this.reload && this.reload.slot === this.slot)) return false;
    if (g.mag != null) {
      if (g.mag >= w.ammo.mag || g.reserve <= 0) return false;
      if (w.ammo.per) this.reload = { slot: this.slot, kind: 'per', t: 0, dur: w.ammo.per, empty: g.mag === 0 };
      else this.reload = { slot: this.slot, kind: 'mag', t: 0, dur: w.ammo.reload[g.mag === 0 ? 1 : 0] };
    } else {
      if (g.heat < 0.05 && !auto) return false;
      this.reload = { slot: this.slot, kind: 'vent', t: 0, dur: w.energy.vent * (0.5 + 0.5 * g.heat) };
    }
    return true;
  }

  // ---------- dano ----------
  // hit: { dmg, kind: melee|shot|aoe|dot, parryable, heavy, guardBreak, shieldMul, shieldPierce }
  // devolve { dealt, blocked, parried, absorbed, killed, broke }
  takeHit(hit) {
    const r = { dealt: 0, blocked: false, parried: false, absorbed: 0, killed: false, broke: false };
    if (this.dead || this.invulnT > 0) return r;
    this.combatT = 0;
    let dmg = hit.dmg;
    if (this.shieldUp && hit.kind !== 'dot') {
      if (this.shieldT <= SHIELD.parry && hit.parryable !== false) {
        r.parried = true;
        r.blocked = true;
        return r;
      }
      const free = this.shieldFreeT > 0;
      const cost = free ? 0 : (SHIELD.blockBase + dmg / SHIELD.blockDiv) * (hit.shieldMul ?? 1);
      const pass = hit.guardBreak ? 0.5 : hit.shieldPierce ?? 0;
      if (this.shield >= cost) {
        this.shield -= cost;
        r.blocked = true;
        dmg *= pass;
      } else {
        // escudo quebra: parte do dano passa e fica sem escudo por um tempo
        this.shield = 0;
        this.shieldUp = false;
        this.shieldLock = SHIELD.brokenLock;
        r.broke = true;
        dmg *= 0.5;
      }
    }
    if (dmg <= 0) return r;
    if (this.absorb > 0) {
      const a = Math.min(this.absorb, dmg);
      this.absorb -= a;
      dmg -= a;
      r.absorbed = a;
    }
    const out = this.damageParts(hit.part ?? 'split', dmg, true);
    r.dealt = out.dealt;
    r.part = out.part;
    r.partsBroken = out.broken;
    r.killed = out.killed;
    return r;
  }

  // onde: 'head' | 'armL' | 'armR' | 'legs' | 'split' (área, efeitos: dividido entre as 4).
  // Golpe numa peça já destruída: só BROKEN_TO_HEAD do dano vai para a cabeça. armor: aplica a
  // armadura de cada peça (efeitos contínuos não). Devolve { dealt, part, broken: [peças], killed }
  damageParts(where, dmg, armor = true) {
    const out = { dealt: 0, part: where, broken: null, killed: false };
    if (this.dead || dmg <= 0) return out;
    const buffRed = armor ? this.buff('reduction') : 0;
    const shares = where === 'split' ? PARTS.map((k) => [k, 0.25]) : [[PARTS.includes(where) ? where : 'head', 1]];
    for (let [k, share] of shares) {
      if (this.broken(k)) {
        k = 'head';
        share *= BROKEN_TO_HEAD;
      }
      const p = this.part[k];
      const red = armor ? 1 - (1 - (this.stats.partRed?.[k] ?? this.stats.reduction)) * (1 - buffRed) : 0;
      const d = Math.min(p.hp, dmg * share * (1 - red));
      p.hp -= d;
      out.dealt += d;
      if (p.hp <= 1e-6) {
        p.hp = 0;
        if (k !== 'head' && d > 0) {
          (out.broken ??= []).push(k);
          this.partsDirty = true;
        }
      }
    }
    this.lastPart = where;
    if (this.part.head.hp <= 0) {
      this.dead = true;
      this.deadT = 0;
      this.deaths++;
      this.shieldUp = false;
      out.killed = true;
    }
    return out;
  }

  applyStatus(h) {
    const s = this.st;
    if (this.dead) return;
    // depois de um atordoamento fica imune por um tempo (ninguém fica preso em atordoamento em cadeia)
    if (h.stun && (s.stunImmune <= 0 || h.force)) {
      s.stun = Math.max(s.stun, h.stun);
      s.stunImmune = s.stun + 1.5;
    }
    if (h.slow) {
      s.slow = Math.max(s.slow, h.slowDur ?? 3);
      s.slowK = Math.min(s.slowK, 1 - h.slow);
    }
    if (h.burn) {
      s.burn = 3;
      s.burnDps = Math.max(s.burnDps, h.burnDps ?? 6);
    }
    if (h.poison) {
      s.poison = 4;
      s.poisonStacks = Math.min(10, s.poisonStacks + 1);
      s.poisonDps = 1.5 * s.poisonStacks;
    }
    if (h.bleed) {
      s.bleed = 3;
      s.bleedDps = Math.max(s.bleedDps, h.bleedDps ?? 5);
    }
    if (s.stun > 0) this.shieldUp = false;
  }

  // cura reparte entre as peças danificadas (na proporção do que falta); peça destruída não volta:
  // só trocando por outra
  heal(amount) {
    if (this.dead || amount <= 0) return 0;
    let healed = 0;
    for (let pass = 0; pass < 3 && amount > 1e-6; pass++) {
      let miss = 0;
      for (const k of PARTS) if (!this.broken(k)) miss += this.part[k].max - this.part[k].hp;
      if (miss <= 1e-6) break;
      const give = Math.min(amount, miss);
      for (const k of PARTS) {
        if (this.broken(k)) continue;
        const p = this.part[k];
        const d = Math.min(p.max - p.hp, (give * (p.max - p.hp)) / miss);
        p.hp += d;
        healed += d;
        amount -= d;
      }
    }
    return healed;
  }

  // vida máxima das peças ainda inteiras (base das curas em %)
  get liveMaxHp() {
    let t = 0;
    for (const k of PARTS) if (!this.broken(k)) t += this.part[k].max;
    return t;
  }

  refill(fraction = 1) {
    for (const slot of ['sidearm', 'longgun']) {
      const g = this.guns[slot];
      const w = this.stats[slot];
      if (g.mag != null) {
        g.reserve = Math.min(w.ammo.reserve, g.reserve + Math.ceil(w.ammo.reserve * fraction));
        if (fraction >= 1) g.mag = w.ammo.mag;
      } else {
        g.heat = 0;
        g.overheated = false;
      }
    }
  }

  respawn() {
    this.dead = false;
    for (const k of PARTS) this.part[k].hp = this.part[k].max;
    this.partsDirty = true;
    this.shield = 1;
    this.shieldLock = 0;
    this.buffs.length = 0;
    for (const k of Object.keys(this.st)) this.st[k] = k === 'slowK' ? 1 : 0;
    this.absorb = this.stealthT = this.reflectT = this.invulnT = 0;
    this.reload = null;
    for (const k of Object.keys(this.cd)) this.cd[k] = 0;
    for (const slot of ['sidearm', 'longgun']) this.guns[slot] = newGun(this.stats[slot]);
    this.invulnT = 1.5;
  }

  // ---------- passo de tempo ----------
  // devolve o dano de efeitos contínuos aplicado neste passo (para números de dano)
  update(dt) {
    if (this.dead) {
      this.deadT += dt;
      return 0;
    }
    this.combatT += dt;
    this.drawT = Math.max(0, this.drawT - dt);
    for (const k of Object.keys(this.cd)) this.cd[k] = Math.max(0, this.cd[k] - dt);
    for (const k of ['absorbT', 'stealthT', 'reflectT', 'deflectT', 'invulnT', 'shieldFreeT', 'scanT', 'shieldLock']) this[k] = Math.max(0, this[k] - dt);
    if (this.absorbT <= 0) this.absorb = 0;
    if (this.stealthT <= 0) this.ambush = false;
    this.frenzyT -= dt;
    if (this.frenzyT <= 0) this.frenzy = 0;
    for (let i = this.buffs.length - 1; i >= 0; i--) if ((this.buffs[i].t -= dt) <= 0) this.buffs.splice(i, 1);

    // escudo
    if (this.shieldUp) {
      this.shieldT += dt;
      if (this.shieldFreeT <= 0) this.shield -= SHIELD.drain * dt;
      if (this.shield <= 0) {
        this.shield = 0;
        this.shieldUp = false;
        this.shieldLock = SHIELD.brokenLock;
      }
    } else if (this.shieldLock <= 0) {
      this.shield = Math.min(1, this.shield + (this.inCombat ? SHIELD.regenCombat : SHIELD.regenIdle) * (this.regenMul ?? 1) * dt);
    }

    // armas: cadência, calor, recarga
    for (const slot of ['sidearm', 'longgun']) {
      const g = this.guns[slot];
      const w = this.stats[slot];
      g.cool = Math.max(0, g.cool - dt);
      g.idle += dt;
      if (g.idle > 0.5) g.burst = 0;
      if (g.mag == null && !g.overheated && g.idle > 0.25) g.heat = Math.max(0, g.heat - w.cool * dt);
      if (slot === this.slot || g.spin == null) g.spin = Math.max(0, (g.spin ?? 0) - dt);
    }
    const rl = this.reload;
    if (rl && (rl.slot === this.slot || rl.kind === 'vent')) {
      rl.t += dt;
      const g = this.guns[rl.slot];
      const w = this.stats[rl.slot];
      if (rl.t >= rl.dur) {
        if (rl.kind === 'vent') {
          g.heat = 0;
          g.overheated = false;
          this.reload = null;
        } else if (rl.kind === 'mag') {
          const n = Math.min(w.ammo.mag - g.mag, g.reserve);
          g.mag += n;
          g.reserve -= n;
          this.reload = null;
        } else {
          // cartucho a cartucho
          g.mag++;
          g.reserve--;
          rl.t = 0;
          if (g.mag >= w.ammo.mag || g.reserve <= 0) this.reload = null;
        }
      }
    }

    // estados
    const s = this.st;
    s.stun = Math.max(0, s.stun - dt);
    s.stunImmune = Math.max(0, s.stunImmune - dt);
    if (s.slow > 0) {
      s.slow -= dt;
      if (s.slow <= 0) s.slowK = 1;
    }
    let dot = 0;
    if (s.burn > 0) {
      s.burn -= dt;
      dot += s.burnDps * dt;
      if (s.burn <= 0) s.burnDps = 0;
    }
    if (s.poison > 0) {
      s.poison -= dt;
      dot += s.poisonDps * dt;
      if (s.poison <= 0) s.poisonStacks = s.poisonDps = 0;
    }
    if (s.bleed > 0) {
      s.bleed -= dt;
      dot += s.bleedDps * dt;
      if (s.bleed <= 0) s.bleedDps = 0;
    }
    if (s.hot > 0) {
      s.hot -= dt;
      this.heal(s.hotRate * dt);
    }
    if (!this.inCombat && this.stats.fx.regen) this.heal(this.stats.fx.regen * dt);
    if (dot > 0) {
      const r = this.damageParts(this.lastPart && this.lastPart !== 'split' ? this.lastPart : 'split', dot, false);
      if (r.killed) this.killedByDot = true;
    }
    return dot;
  }
}

function newGun(w) {
  if (w.ammo) return { id: w.id, mag: w.ammo.mag, reserve: w.ammo.reserve, heat: 0, overheated: false, cool: 0, idle: 9, burst: 0, spin: 0 };
  return { id: w.id, mag: null, reserve: null, heat: 0, overheated: false, cool: 0, idle: 9, burst: 0, spin: 0 };
}
