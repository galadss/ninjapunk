// Liga o jogo ao som: escuta o barramento de eventos (bus.js), decide o que tocar, onde e com que
// prioridade, e a cada quadro atualiza o ouvinte, os laços contínuos (minigun, laser, chamas,
// carga do railgun), a ambiência e a trilha adaptativa.
//
// Prioridades (tópico 18 do estudo): interface crítica > inimigos > eu > interface comum > música >
// ambiente. Sons do próprio jogador saem secos e no centro; os dos outros, em 3D.
import { Vector3 } from 'three';
import { AudioEngine } from './engine.js';
import { R } from './synth.js';
import { Ambience } from './ambience.js';
import { MusicDirector } from './music.js';
import { sfx } from './bus.js';

const _fwd = new Vector3();
const _up = new Vector3();
const _lp = new Vector3();
const _tmp = new Vector3();
const BLUNT = new Set(['staff', 'great']);

export class GameAudio {
  constructor({ settings, camera }) {
    this.camera = camera;
    this.E = new AudioEngine(settings);
    this.amb = null;
    this.music = null;
    this.byPlayer = new Map(); // Player -> Actor
    this.loops = new Map(); // Actor -> { spin, beam, flame, rail }
    this.prev = new Map(); // Actor -> estado anterior (recarga, calor, recarga de habilidade)
    this.combatT = 99;
    this.heartT = 0;
    this.lockT = 0;
    this.me = null;
    this.E.onReady = () => {
      this.amb = new Ambience(this.E);
      this.music = new MusicDirector(this.E);
    };
    sfx.on((type, d) => this._on(type, d));
    this._menuSounds();
  }

  // ---------- eventos do jogo ----------
  _on(type, d) {
    const E = this.E;
    if (!E.ready) return;
    switch (type) {
      case 'step': {
        const a = this.byPlayer.get(d.pl);
        const local = a?.local;
        const sp = Math.hypot(d.pl.velocity.x, d.pl.velocity.z);
        const rec = R.step({ bulk: a?.bulk ?? 1, surface: d.pl.surface === 'parede' ? 'roof' : d.pl.surface === 'terrain' || d.pl.surface === 'ramp' || d.pl.surface === 'roof' ? d.pl.surface : 'terrain', speed: sp, wall: d.wall });
        // passos alheios ficam um pouco mais altos que os seus: são informação
        if (local) E.play(rec, { key: 'step-me', cap: 2, gain: 0.55 });
        else E.play(rec, { pos: d.pl.position, ref: 2.5, max: 45, key: 'step', cap: 6, gain: d.pl.mods?.silent ? 0.3 : 1 });
        break;
      }
      case 'land': {
        if (d.impact < 4) break;
        this._body(d.pl, R.land(d.impact), { gain: 0.9, key: 'land', ref: 4, max: 70 });
        break;
      }
      case 'move':
        this._move(d.pl, d.ev);
        break;
      case 'fire': {
        const a = d.a;
        const w = d.w;
        if (w.mech === 'beam' || w.mech === 'flame') {
          this._loop(a, w.mech === 'beam' ? 'beam' : 'flame').last = E.now;
          break;
        }
        const gap = w.rate > 10 ? 0.045 : 0;
        if (a.local) {
          E.play(R.shot(w.id, d.mult), { key: 'shot-me', cap: 4, gap, gain: 0.8 });
          if (w.size === 'large' || w.id === 'revolver') E.duck(-3, -6, 0.05, 0.3);
        } else E.play(R.shot(w.id, d.mult), { pos: a.pos, ref: w.size === 'large' ? 8 : 5, max: 220, key: `shot-${w.id}`, cap: 5, gap, verb: 0.35 });
        if (a !== this.me && !a.local) this._threat(a);
        break;
      }
      case 'dry':
        if (d.a.local) E.play(R.dry(), { key: 'dry', cap: 1, gap: 0.1 });
        break;
      case 'melee':
        this._body(d.a.player, R.swing({ kind: d.kind, heavy: d.type === 'heavy', id: d.id }), { key: 'swing', cap: 6, ref: 3, max: 50 });
        if (d.a.local && d.step === 3) this.music?.accent('combo');
        break;
      case 'hit':
        this._hit(d);
        break;
      case 'partBroken': {
        this._at(d.a, R.partBroken(), { ref: 5, max: 90, key: 'krak', cap: 3, gain: 1 });
        if (d.a.local) E.duck(-6, -9, 0.4, 0.8);
        break;
      }
      case 'kill': {
        if (d.src?.local && d.tgt !== d.src) this.music?.accent('kill');
        if (d.tgt?.local) {
          E.play(R.death(), { bus: 'ui', key: 'death', cap: 1 });
          E.play(R.voice({ head: this._head(d.tgt), mood: 'die' }), { bus: 'voice', key: 'vox', cap: 1 });
          E.duck(-12, -6, 1.5, 2);
        } else this._at(d.tgt, R.voice({ head: this._head(d.tgt), mood: 'die' }), { bus: 'voice', ref: 4, max: 60, key: 'vox-o', cap: 2 });
        break;
      }
      case 'respawn':
        if (d.a.local) E.play(R.respawn(), { bus: 'ui', key: 'boot', cap: 1 });
        break;
      case 'ability': {
        const fx = d.fx;
        this._at(d.a, R.ability(fx), { ref: 5, max: 110, key: `abl-${fx.type}`, cap: 4, gain: d.a.local ? 0.9 : 1 });
        if (Math.random() < 0.5) this._at(d.a, R.voice({ head: this._head(d.a), mood: 'shout' }), { bus: 'voice', ref: 4, max: 50, key: 'vox-a', cap: 2, gain: 0.8 });
        if (d.a.local) this.cdReady?.delete?.(d.key);
        break;
      }
      case 'leapImpact':
        this._at(d.a, R.leapImpact(d.r), { ref: 6, max: 120, key: 'boom', cap: 4 });
        break;
      case 'explode': {
        const near = this.E.listenerPos ? d.at.distanceTo(this.E.listenerPos) : 99;
        E.play(R.explode(d.r), { pos: d.at, ref: 9, max: 300, key: 'boom', cap: 4, verb: 0.5 });
        if (near < 25) E.duck(-9 * (1 - near / 25), -12 * (1 - near / 25), 0.6, 1.4);
        if (near < 8 && E.settings.get('audio.tinnitus')) E.play(R.tinnitus(), { bus: 'ui', key: 'tin', cap: 1, gap: 2 });
        break;
      }
      case 'vortex':
        E.play(R.vortex(), { pos: d.at, ref: 6, max: 150, key: 'vortex', cap: 2 });
        break;
      case 'impact':
        E.play(R.impact({ size: d.size, energy: d.energy }), { pos: d.at, ref: 2, max: 60, key: 'impact', cap: 6, gap: 0.02 });
        break;
      case 'bounce':
        E.play(R.bounce(), { pos: d.at, ref: 2, max: 60, key: 'bounce', cap: 4, gap: 0.03 });
        break;
      case 'switch':
        this._body(d.a.player, R.reload({ kind: 'per' }), { key: 'switch', cap: 2, gain: 0.6, ref: 2, max: 25 });
        break;
      case 'shield':
        this._body(d.a.player, R.shieldUp(), { key: 'shield', cap: 3, ref: 2, max: 35, gain: 0.7 });
        break;
      case 'pickup':
        E.play(R.pickup(), { bus: 'ui', key: 'pickup', cap: 2 });
        break;
      case 'partSwap':
        E.play(R.partSwap(), { bus: 'ui', key: 'swap', cap: 1 });
        break;
      case 'denied':
        E.play(R.denied(), { bus: 'ui', key: 'denied', cap: 1, gap: 0.2 });
        break;
      case 'match':
        E.play(R.stinger(d.kind), { bus: 'ui', key: 'stinger', cap: 1 });
        break;
    }
  }

  // som do corpo de alguém: o meu sai seco, o dos outros em 3D
  _body(pl, recipe, opts = {}) {
    const a = this.byPlayer.get(pl);
    if (a?.local || (!a && pl === this.me?.player)) return this.E.play(recipe, { key: opts.key, cap: opts.cap, gap: opts.gap, gain: (opts.gain ?? 1) * 0.85, pan: opts.pan });
    return this.E.play(recipe, { ...opts, pos: pl.position });
  }
  _at(a, recipe, opts = {}) {
    if (!a) return null;
    if (a.local) return this.E.play(recipe, { bus: opts.bus, key: opts.key, cap: opts.cap, gap: opts.gap, gain: opts.gain });
    return this.E.play(recipe, { ...opts, pos: a.chest ? a.chest(_tmp).clone() : a.pos });
  }

  _move(pl, ev) {
    const opt = { ref: 3, max: 55, key: 'mv', cap: 6 };
    const M = {
      pulo: R.jump, 'salto duplo': R.airJump, 'salto da parede': R.airJump, 'bullet jump': R.bullet,
      rolamento: R.roll, slide: R.slide, 'wall-run': R.wallrun, 'corrida vertical': R.wallrun,
      agarrou: R.grab, escalando: R.grab, subiu: R.climbTop, gancho: () => R.hook(true), 'balanço': () => R.hook(true),
      soltou: R.release, esquiva: R.dodge, 'corrida ninja': () => R.ninja(true), 'corrida normal': () => R.ninja(false),
      'sem stamina': R.noStamina, 'sem ponto de balanço': R.hookMiss,
    };
    const f = M[ev];
    if (!f) return;
    const pan = ev === 'gancho' ? 0 : 0;
    this._body(pl, f(), { ...opt, pan });
  }

  _hit({ src, tgt, h, r }) {
    const E = this.E;
    // retorno de quem acertou (alvo remoto: a vítima decide o dano; aqui só o "tic")
    if (!r) {
      if (src?.local) E.play(R.hitMarker(false, false), { bus: 'ui', key: 'hm', cap: 2, gap: 0.05 });
      return;
    }
    if (r.parried) {
      this._at(tgt, R.parry(), { ref: 5, max: 80, key: 'parry', cap: 2 });
      if (tgt.local || src?.local) this.music?.accent('parry');
      return;
    }
    if (r.broke) this._at(tgt, R.shieldBreak(), { ref: 4, max: 70, key: 'sbreak', cap: 2 });
    if (r.blocked && r.dealt <= 0) {
      this._at(tgt, R.block(), { ref: 4, max: 60, key: 'block', cap: 3, gap: 0.04 });
      return;
    }
    if (r.dealt <= 0) return;
    const melee = h.kind === 'melee';
    const blunt = melee && BLUNT.has(src?.fighter?.stats?.melee?.kind);
    if (!h.quiet || Math.random() < 0.25) {
      this._at(tgt, R.hit({ kind: melee ? 'melee' : 'shot', heavy: h.heavy, crit: h.crit, head: h.part === 'head', blunt }), { ref: 3, max: 70, key: 'hit', cap: 6, gap: 0.03 });
    }
    if (src?.local && tgt !== src) E.play(R.hitMarker(h.crit, r.killed), { bus: 'ui', key: 'hm', cap: 2, gap: 0.05 });
    if (tgt.local) {
      const k = Math.min(1, r.dealt / 30);
      E.play(R.hurt(k), { bus: 'ui', key: 'hurt', cap: 2, gap: 0.08 });
      E.duck(-4 * k - 1, -6 * k - 2, 0.15, 0.5);
      if (r.dealt > 14 && Math.random() < 0.5) E.play(R.voice({ head: this._head(tgt), mood: 'hurt' }), { bus: 'voice', key: 'vox', cap: 1, gap: 0.6 });
      this.combatT = 0;
    }
    if (src?.local) this.combatT = 0;
  }

  _threat(a) {
    if (this.me && a.pos.distanceTo(this.me.pos) < 60) this.combatT = Math.min(this.combatT, 4);
  }

  _head(a) {
    return a?.kit?.look?.head ?? a?.fighter?.stats?.parts?.head?.id ?? 'kage';
  }

  _loop(a, kind) {
    let L = this.loops.get(a);
    if (!L) this.loops.set(a, (L = {}));
    if (!L[kind]) L[kind] = this._makeLoop(kind, a.local);
    return L[kind];
  }

  // laços contínuos de arma: um por ator e tipo, presos à posição dele
  _makeLoop(kind, local) {
    const E = this.E;
    const c = E.ctx;
    const out = c.createGain();
    out.gain.value = 0;
    let tail = out;
    let panner = null;
    if (!local) {
      panner = c.createPanner();
      panner.panningModel = 'equalpower';
      panner.distanceModel = 'inverse';
      panner.refDistance = 5;
      tail.connect(panner);
      tail = panner;
    }
    tail.connect(E.world);
    const L = { out, panner, last: -9, kind, nodes: [] };
    if (kind === 'spin') {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      const b = c.createBiquadFilter();
      b.type = 'lowpass';
      b.frequency.value = 900;
      o.connect(b);
      b.connect(out);
      o.start();
      L.osc = o;
      L.filter = b;
    } else if (kind === 'beam') {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = 880;
      const o2 = c.createOscillator();
      o2.type = 'square';
      o2.frequency.value = 883;
      const b = c.createBiquadFilter();
      b.type = 'bandpass';
      b.frequency.value = 2200;
      b.Q.value = 2;
      o.connect(b);
      o2.connect(b);
      b.connect(out);
      o.start();
      o2.start();
      L.osc = o;
      L.osc2 = o2;
    } else if (kind === 'flame') {
      const s = c.createBufferSource();
      s.buffer = E.pink;
      s.loop = true;
      const b = c.createBiquadFilter();
      b.type = 'lowpass';
      b.frequency.value = 1400;
      s.connect(b);
      b.connect(out);
      s.start();
      L.src = s;
    } else if (kind === 'rail') {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = 200;
      const o2 = c.createOscillator();
      o2.type = 'sawtooth';
      o2.frequency.value = 100;
      const g2 = c.createGain();
      g2.gain.value = 0.2;
      o2.connect(g2);
      g2.connect(out);
      o.connect(out);
      o.start();
      o2.start();
      L.osc = o;
      L.osc2 = o2;
    }
    return L;
  }

  _disposeLoops(a) {
    const L = this.loops.get(a);
    if (!L) return;
    for (const l of Object.values(L)) {
      for (const k of ['osc', 'osc2', 'src']) l[k]?.stop();
      l.out.disconnect();
      l.panner?.disconnect();
    }
    this.loops.delete(a);
  }

  // ---------- quadro a quadro ----------
  update(dt, { inGame, paused, started, combat, me, player, region, physics }) {
    const E = this.E;
    this.me = me;
    if (!E.ready) return;
    const now = E.now;
    // ouvinte: entre a câmera e o personagem (a troca de ombro não muda o que se ouve)
    const cam = this.camera;
    cam.getWorldDirection(_fwd);
    _up.copy(cam.up).applyQuaternion(cam.quaternion);
    if (inGame) _lp.copy(cam.position).lerp(_tmp.copy(player.position).setY(player.position.y + 1.5), 0.6);
    else _lp.copy(cam.position);
    E.setListener(_lp, _fwd, _up);

    // atores vivos
    this.byPlayer.clear();
    const actors = combat?.actors ?? [];
    for (const a of actors) this.byPlayer.set(a.player, a);
    for (const a of this.loops.keys()) if (!actors.includes(a)) this._disposeLoops(a);
    for (const a of [...this.prev.keys()]) if (!actors.includes(a)) this.prev.delete(a);

    // laços de arma e transições de estado (recarga, superaquecimento, habilidade pronta).
    // Pausa no solo congela a simulação: os laços somem (no online a partida segue)
    const frozen = paused && !combat?.net;
    for (const a of actors) {
      const f = a.fighter;
      const w = f.weapon?.();
      const g = f.gun?.();
      const pos = a.pos;
      const L = this.loops.get(a);
      // minigun girando
      const spin = !frozen && w?.mech === 'spin' && f.slot === 'longgun' ? g?.spin ?? 0 : 0;
      if (spin > 0.02 || L?.spin) {
        const l = this._loop(a, 'spin');
        const k = Math.min(1, spin / (w?.spinUp ?? 0.8));
        l.out.gain.setTargetAtTime(spin > 0.02 ? 0.05 + 0.08 * k : 0, now, 0.05);
        l.osc.frequency.setTargetAtTime(40 + 220 * k, now, 0.05);
        l.filter.frequency.setTargetAtTime(400 + 2000 * k, now, 0.05);
      }
      for (const kind of ['beam', 'flame']) {
        const l = L?.[kind];
        if (!l) continue;
        const on = now - l.last < 0.12 && !f.dead && !frozen;
        l.out.gain.setTargetAtTime(on ? (kind === 'beam' ? 0.06 : 0.3) : 0, now, on ? 0.02 : 0.06);
        if (kind === 'beam' && on && a.laser?.target) l.osc.frequency.setTargetAtTime(880 + 400 * Math.min(1, a.laser.t / 2), now, 0.1);
      }
      // carga do railgun
      if (a.railCharge > 0 || L?.rail) {
        const l = this._loop(a, 'rail');
        l.out.gain.setTargetAtTime(a.railCharge > 0 && !frozen ? 0.04 + 0.06 * a.railCharge : 0, now, 0.03);
        l.osc.frequency.setTargetAtTime(200 + 1600 * a.railCharge, now, 0.03);
        l.osc2.frequency.setTargetAtTime(100 + 800 * a.railCharge, now, 0.03);
      }
      if (L) for (const l of Object.values(L)) if (l.panner) {
        l.panner.positionX.value = pos.x;
        l.panner.positionY.value = pos.y + 1.2;
        l.panner.positionZ.value = pos.z;
      }
      // transições
      let P = this.prev.get(a);
      if (!P) this.prev.set(a, (P = { reload: null, over: false, cd: {}, shield: false, mag: null }));
      const rl = f.reload;
      if (rl && rl !== P.reload) {
        const big = this.E.settings && w?.size === 'large';
        this._body(a.player, R.reload({ kind: rl.kind, dur: rl.dur, large: big }), { key: 'reload', cap: 3, ref: 2, max: 30, gain: 0.8 });
      } else if (rl && rl.kind === 'per' && g?.mag != null && P.mag != null && g.mag > P.mag) {
        this._body(a.player, R.reload({ kind: 'per' }), { key: 'reload', cap: 3, ref: 2, max: 30, gain: 0.8 });
      }
      P.reload = rl;
      P.mag = g?.mag ?? null;
      const over = !!g?.overheated;
      if (over && !P.over && a.local) E.play(R.overheat(), { key: 'over', cap: 1 });
      P.over = over;
      if (f.shieldUp && !P.shield) this._on('shield', { a });
      P.shield = f.shieldUp;
      if (a.local) {
        for (const [k, v] of Object.entries(f.cd ?? {})) {
          if (P.cd[k] > 0 && v <= 0 && inGame) E.play(R.abilityReady(k), { bus: 'ui', key: 'ready', cap: 2, gap: 0.1 });
          P.cd[k] = v;
        }
      }
    }

    // perigo: cabeça baixa = batimento mecânico; alguém travado em mim = alerta
    const mf = me?.fighter;
    const head = mf?.part?.head;
    const danger = inGame && mf && !mf.dead && head && head.hp / Math.max(1, head.max) < 0.25;
    this.heartT -= dt;
    if (danger && this.heartT <= 0) {
      this.heartT = 0.85;
      E.play(R.heartbeat(), { bus: 'ui', key: 'heart', cap: 1 });
    }
    this.lockT -= dt;
    if (inGame && me && this.lockT <= 0 && actors.some((o) => o !== me && o.lock === me && !o.fighter.dead)) {
      this.lockT = 0.6;
      E.play(R.lockWarn(), { bus: 'ui', key: 'lock', cap: 1 });
    }

    // ambiência
    const sp = player.velocity.length();
    const ground = physics ? physics.terrain(player.position.x, player.position.z) : player.position.y;
    const arch = region?.city?.archetype ?? 'metropolis';
    E.setRoom(arch);
    this.amb?.update(dt, {
      inGame: inGame && started, arch, height: inGame ? player.position.y - ground : 0, speed: inGame ? sp : 0,
      falling: Math.max(0, -player.velocity.y), roof: player.surface === 'roof', rainOn: true,
    });

    // trilha: estado com histerese (entra em combate num evento, sai depois de 10 s sem nenhum)
    this.combatT += dt;
    if (mf?.inCombat) this.combatT = Math.min(this.combatT, 2);
    let lv = 0;
    if (inGame && started) {
      if (mf?.dead) lv = 5;
      else if (danger) lv = 4;
      else if (this.combatT < 10) lv = 3;
      else if (sp > 25 || player.cables?.active) lv = 2;
      else lv = 1;
    }
    this.music?.set(lv, inGame ? arch : 'menu');
    this.music?.update(dt, { speed: sp, paused, inGame });
  }

  // menus: tique ao navegar, confirmação ao clicar, volta
  _menuSounds() {
    const inShell = (el) => el?.closest?.('#shell, .sh-root, .sh-modal, #lobby, .lobby, .sh-panel, .sh-list');
    let lastHover = null;
    document.addEventListener('focusin', (e) => {
      const b = e.target.closest?.('button, a, select, input');
      if (b && inShell(b) && b !== lastHover) {
        lastHover = b;
        this.E.play(R.uiMove(), { bus: 'ui', key: 'ui', cap: 2, gap: 0.03 });
      }
    });
    document.addEventListener('pointerover', (e) => {
      const b = e.target.closest?.('button, a, .sh-item');
      if (b && inShell(b) && b !== lastHover) {
        lastHover = b;
        this.E.play(R.uiMove(), { bus: 'ui', key: 'ui', cap: 2, gap: 0.03 });
      }
    });
    document.addEventListener('click', (e) => {
      const b = e.target.closest?.('button, a, .sh-item');
      if (!b || !inShell(b)) return;
      const back = b.dataset.act === 'back' || b.dataset.act === 'modal-cancel' || /voltar|cancelar/i.test(b.textContent);
      this.E.play(back ? R.uiBack() : R.uiConfirm(), { bus: 'ui', key: 'uic', cap: 2, gap: 0.03 });
    }, true);
    document.addEventListener('input', (e) => {
      if (e.target.type === 'range' && inShell(e.target)) this.E.play(R.uiTick(), { bus: 'ui', key: 'uit', cap: 1, gap: 0.04 });
    });
  }
}
