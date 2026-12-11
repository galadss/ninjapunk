import { Vector3 } from 'three';
import { Player } from '../player/player.js';
import { applyAppearance, animateAppearance } from '../player/appearance.js';
import { computeStats, movementMods, sanitizeProfile } from '../game/stats.js';
import { applySupply } from '../game/supply.js';
import { COLORS } from '../game/combat/fx.js';
import { PARTS } from '../game/combat/fighter.js';
import { F, IntentAccumulator, TICK_HZ, packState, unpackState, worldGen } from './protocol.js';
import { CONFIG } from '../config.js';
import { MODES } from '../game/matchRules.js';
import { ARENA, outside } from '../game/modes/arena.js';
import { sfx } from '../audio/bus.js';

// Multiplayer dentro do jogo: manda o estado do jogador local a 20 Hz, cria um Player + Actor de
// combate para cada jogador remoto (sem física: posição interpolada ~100 ms atrás, estado do
// parkour copiado e o mesmo animador), reproduz a intenção de combate deles e aplica o que o
// servidor decide (placar, partida, caixas). Ver protocol.js para quem manda em quê.
const DELAY = 110; // ms de atraso de interpolação (jogadores, snaps a 20 Hz)
const SPEC_DELAY = 220; // espectadores recebem a 10 Hz: precisa de mais folga entre dois estados
const EXTRAP = 250; // ms máximos de extrapolação quando faltam pacotes
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const lerpAng = (a, b, t) => a + wrap(b - a) * t;
const now = () => performance.now();
const PHASE_NAME = { warmup: 'AQUECIMENTO', countdown: 'COMEÇANDO EM', match: 'MATA-MATA', results: 'FIM DA PARTIDA' };

class RemoteCam {
  constructor() {
    this.yaw = 0;
    this.pitch = 0.1;
  }
  lookDir(out) {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, -Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }
}

class Remote {
  constructor(game, pub) {
    this.game = game;
    this.id = pub.id;
    this.buf = [];
    this.offset = null;
    this.cam = new RemoteCam();
    this.player = new Player();
    this.profile = sanitizeProfile(pub.profile);
    this.name = pub.name || this.profile.name;
    applyAppearance(this.player.rig, this.profile, this.player.animator);
    this.stats = computeStats(this.profile);
    this.player.setMods(movementMods(this.stats));
    this.player.group.visible = false; // aparece no primeiro estado
    game.scene.add(this.player.group, this.player.fx);
    this.actor = game.combat.addActor(this.player, this.stats, { remote: true, netId: this.id, id: this.id, name: this.name, team: this.id, color: COLORS.enemy, profile: this.profile });
    game.combat.refit(this.actor);
    this.actor.fighter.kills = pub.kills ?? 0;
    this.actor.fighter.deaths = pub.deaths ?? 0;
    this.away = !!pub.away;
    // intenção pendente
    this.presses = 0;
    this.pendAb = [];
    this.pendDodge = false;
    this.pendReload = false;
    this.held = false;
    this.shield = false;
    this.lockId = null;
    this.aim = new Vector3();
    this.move = new Vector3();
    this.intent = { attackHeld: false, attackPressed: false, shield: false, cycle: 0, toggleRanged: false, toggleMelee: false, reload: false, dodge: false, lock: false, abilities: [], move: this.move, aim: this.aim, switchTo: null };
    this.last = null;
  }

  setProfile(p) {
    this.profile = sanitizeProfile(p);
    this.name = this.profile.name;
    // é a montagem atual dele (com peças trocadas nos drops); quem trocou entra com vida cheia, e a
    // vida das peças continua vindo no estado
    this.game.combat.setProfile(this.actor, this.profile);
    this.stats = this.actor.stats;
    this.actor.fighter.name = this.name;
  }

  push(msgs, now) {
    for (const m of msgs) {
      if (!Array.isArray(m.d)) continue;
      const ts = Number(m.ts) || now;
      const est = now - ts;
      if (this.offset == null || est < this.offset) this.offset = est;
      else this.offset += (est - this.offset) * 0.02; // deriva devagar se a rede piorar
      this.buf.push({ lt: ts, s: unpackState(m.d), i: m.i ?? null, used: false });
    }
    this.buf.sort((a, b) => a.lt - b.lt);
    if (this.buf.length > 40) this.buf.splice(0, this.buf.length - 40);
  }

  update(dt, now, physics) {
    this.actor.netIntent = null;
    const b = this.buf;
    if (!b.length) return;
    const rt = now - (this.offset ?? 0) - this.game.delay; // tempo do remetente que estamos mostrando
    // intenções que já passaram
    for (const e of b) {
      if (e.lt > rt) break;
      if (e.used) continue;
      e.used = true;
      const i = e.i;
      if (!i) continue;
      this.presses += i.p ?? 0;
      if (i.ab) this.pendAb.push(...i.ab);
      if (i.d) this.pendDodge = true;
      if (i.r) this.pendReload = true;
      this.held = !!i.h;
      this.shield = !!i.s;
      if (i.a) this.aim.set(i.a[0], i.a[1], i.a[2]);
      if (i.m) this.move.set(i.m[0], 0, i.m[1]);
      else this.move.set(0, 0, 0);
      this.lockId = i.l ?? null;
    }
    // dois estados em volta de rt
    let k = 0;
    while (k < b.length - 1 && b[k + 1].lt <= rt) k++;
    const A = b[k];
    const B = b[k + 1];
    let s;
    if (B && A.lt <= rt) s = this._mix(A.s, B.s, (rt - A.lt) / Math.max(1, B.lt - A.lt));
    else if (A.lt <= rt) s = this._extra(A.s, Math.min(EXTRAP, rt - A.lt) / 1000);
    else s = A.s; // ainda antes do primeiro
    // descarta o que ficou para trás (guarda um antes de rt)
    if (k > 1) b.splice(0, k - 1);
    this._apply(s, dt, physics);
  }

  _mix(a, b, t) {
    const o = { ...a };
    o.x = lerp(a.x, b.x, t);
    o.y = lerp(a.y, b.y, t);
    o.z = lerp(a.z, b.z, t);
    o.vx = lerp(a.vx, b.vx, t);
    o.vy = lerp(a.vy, b.vy, t);
    o.vz = lerp(a.vz, b.vz, t);
    o.heading = lerpAng(a.heading, b.heading, t);
    o.camYaw = lerpAng(a.camYaw, b.camYaw, t);
    o.camPitch = lerp(a.camPitch, b.camPitch, t);
    if (a.faceYaw != null && b.faceYaw != null) o.faceYaw = lerpAng(a.faceYaw, b.faceYaw, t);
    // âncoras dos cabos seguem o estado mais novo quando mudam
    if (t > 0.5) Object.assign(o, { swing: b.swing, hook0: b.hook0, hook1: b.hook1, flags: b.flags, hp: b.hp, shield: b.shield, slot: b.slot, ph: b.ph });
    return o;
  }

  _extra(a, sec) {
    const o = { ...a };
    o.x += a.vx * sec;
    o.z += a.vz * sec;
    if (!(a.flags & F.ground)) o.y += a.vy * sec;
    return o;
  }

  _apply(s, dt, physics) {
    const pl = this.player;
    const st = pl.state;
    const f = this.actor.fighter;
    const a = this.actor;
    pl.group.visible = true;
    pl.position.set(s.x, s.y, s.z);
    pl.velocity.set(s.vx, s.vy, s.vz);
    pl.heading = s.heading;
    pl.onGround = !!(s.flags & F.ground);
    pl.surface = s.surface;
    st.wallRun = !!(s.flags & F.wallRun);
    st.slide = !!(s.flags & F.slide);
    st.crawl = !!(s.flags & F.crawl);
    st.latch = !!(s.flags & F.latch);
    st.glide = !!(s.flags & F.glide);
    st.ninja = !!(s.flags & F.ninja);
    st.wallMode = s.flags & F.wallV ? 'vertical' : 'along';
    st.roll = s.roll;
    st.bullet = s.bullet;
    st.flip = s.flip;
    st.impact = s.impact;
    st.landed = s.landed;
    st.wallN.x = s.wnx;
    st.wallN.z = s.wnz;
    st.wallT.x = s.wtx;
    st.wallT.z = s.wtz;
    const c = pl.cables;
    c.gassing = !!(s.flags & F.gas);
    const anc = (h, v) => {
      h.attached = !!v;
      if (v) h.anchor.set(v[0], v[1], v[2]);
    };
    anc(c.swing, s.swing);
    anc(c.hooks[0], s.hook0);
    anc(c.hooks[1], s.hook1);
    this.cam.yaw = s.camYaw;
    this.cam.pitch = s.camPitch;
    a.netPitch = s.camPitch;
    // lutador: a máquina dele manda na vida, escudo, morte e estados
    const dead = !!(s.flags & F.dead);
    if (dead && !f.dead) {
      f.dead = true;
      f.deadT = 0;
      f.hp = 0;
      f.shieldUp = false;
      a.atk = null;
    } else if (!dead && f.dead) {
      f.respawn();
      pl.group.visible = true;
    }
    // vida por peça (cabeça, braço esq., braço dir., pernas); peça que zerou vira esqueleto aqui também
    if (s.ph) {
      let changed = false;
      PARTS.forEach((k, i) => {
        const p = f.part[k];
        const v = dead && k === 'head' ? 0 : Math.max(0, Math.min(p.max, s.ph[i] ?? p.hp));
        if ((p.hp <= 0) !== (v <= 0)) changed = true;
        p.hp = v;
      });
      if (changed && !dead) this.game.combat.refit(this.actor);
    } else f.hp = dead ? 0 : s.hp;
    f.shield = s.shield;
    f.stealthT = s.flags & F.stealth ? Math.max(f.stealthT, 0.2) : 0;
    f.scanT = s.flags & F.scan ? Math.max(f.scanT, 0.2) : 0;
    f.st.stun = s.flags & F.stun ? Math.max(f.st.stun, 0.1) : 0;
    if (s.flags & F.reload) f.reload ??= { slot: f.slot, kind: 'mag', t: 0, dur: 1.5, net: true };
    else if (f.reload?.net) f.reload = null;
    // intenção deste quadro
    const it = this.intent;
    it.attackPressed = this.presses > 0;
    if (this.presses > 0) this.presses--;
    it.attackHeld = this.held || it.attackPressed;
    it.shield = this.shield;
    it.abilities = this.pendAb;
    this.pendAb = [];
    it.dodge = this.pendDodge;
    it.reload = this.pendReload;
    this.pendDodge = this.pendReload = false;
    it.switchTo = s.slot !== f.slot ? s.slot : null;
    a.netIntent = it;
    a.lock = this.lockId ? this.game.remotes.get(this.lockId)?.actor ?? (this.lockId === this.game.client.id ? this.game.me : null) : null;
    pl.faceYaw = s.faceYaw;
    pl.animator.update(dt, physics, this.cam);
    this.last = s;
  }

  dispose() {
    this.game.scene.remove(this.player.group, this.player.fx);
    this.game.combat.removeActor(this.actor);
  }
}

export class NetGame {
  // client: NetClient; me: Actor local; supplyView: desenha as caixas; hud: CombatHud
  constructor({ client, combat, scene, physics, me, supplyView, hud, gamepad, seedParam, onWorldMismatch, onArena = null, session = null }) {
    this.onArena = onArena; // mapa finito: main.js liga cúpula, minimapa, chunks, ganchos e tiros
    this.arena = null;
    this.arenaT = 0;
    this.arenaWarnT = 0;
    this.client = client;
    this.session = session; // OnlineSession (p2p.js): quem hospeda e como estamos ligados
    this.combat = combat;
    this.scene = scene;
    this.physics = physics;
    this.me = me;
    this.supplyView = supplyView;
    this.hud = hud;
    this.gamepad = gamepad;
    this.seedParam = seedParam;
    this.onWorldMismatch = onWorldMismatch;
    this.remotes = new Map();
    this.room = null;
    this.boxes = new Map();
    this.acc = new IntentAccumulator();
    this.sendT = 0;
    this.picking = new Map();
    this.phase = null;
    this.timeLeft = null;
    this.scores = [];
    this.hostId = null;
    this.pendingSpawn = null; // ponto de renascer escolhido pelo servidor
    this.modeState = null; // objetivo do modo (zona, colina, núcleos...), quando o modo tem
    this.stats = { sent: 0, recv: 0 };
    this.spectator = false; // entrou só para assistir (sem jogador, sem vaga)
    this.watchers = 0; // quantos assistem a sala
    this.delay = DELAY;
    combat.net = this;
    me.netId = null;
    this._ui();
    this._wire();
  }

  _setArena(a) {
    const next = a && [a.x, a.z, a.r].every(Number.isFinite) ? { x: a.x, z: a.z, r: a.r } : null;
    if (JSON.stringify(next) === JSON.stringify(this.arena)) return;
    this.arena = next;
    this.combat.arena = next;
    this.onArena?.(next);
  }

  // cúpula: fora dela perde vida (só valendo na partida) e, a 50 m, é empurrado de volta
  _arenaTick(dt) {
    const me = this.me;
    const a = this.arena;
    if (!a || me.fighter.dead) {
      this.arenaT = 0;
      return;
    }
    const p = me.player.position;
    const out = outside(a, p.x, p.z);
    if (out <= 0) {
      this.arenaT = 0;
      return;
    }
    if (this.phase !== 'match') return; // aquecendo: a partida começa com todo mundo dentro
    if (out > ARENA.pushOut) {
      const dx = (p.x - a.x) / (out + a.r);
      const dz = (p.z - a.z) / (out + a.r);
      p.x = a.x + dx * (a.r + ARENA.pushOut);
      p.z = a.z + dz * (a.r + ARENA.pushOut);
      const v = me.player.velocity;
      const radial = v.x * dx + v.z * dz;
      if (radial > 0) {
        v.x -= dx * radial * 1.6;
        v.z -= dz * radial * 1.6;
      }
      me.player.cables?.detachAll?.();
    }
    this.arenaT += dt;
    this.arenaWarnT -= dt;
    if (this.arenaWarnT <= 0) {
      this.hud.toast('FORA DA CÚPULA · VOLTE PARA A ARENA');
      this.arenaWarnT = 2.5;
    }
    if (this.arenaT >= ARENA.tick) {
      this.arenaT -= ARENA.tick;
      const dmg = me.fighter.maxHp * ARENA.dps * ARENA.tick;
      this.combat._damage(null, me, { dmg, kind: 'dot', parryable: false, quiet: true });
    }
  }

  // o combate pede o ponto ao renascer (uma vez só)
  takeSpawn() {
    const s = this.pendingSpawn;
    this.pendingSpawn = null;
    return s;
  }

  get connected() {
    return !!this.room && this.client.open;
  }

  _wire() {
    const c = this.client;
    c.on('status', (m) => {
      this.status = m.status;
      this._banner();
    });
    c.on('welcome', () => this._afterWelcome?.());
    c.on('error', (m) => {
      this.hud.toast(`ONLINE: ${m.msg ?? m.code}`);
      this.lastError = m;
    });
    c.on('joined', (m) => this._joined(m));
    c.on('player+', (m) => this._add(m.p));
    c.on('player-', (m) => {
      const r = this.remotes.get(m.id);
      if (!r) return;
      this.hud.toast(`${r.name} saiu`);
      r.dispose();
      this.remotes.delete(m.id);
    });
    c.on('away', (m) => {
      const r = this.remotes.get(m.id);
      if (r) {
        r.away = m.on;
        r.player.group.visible = !m.on;
      }
    });
    c.on('profile', (m) => this.remotes.get(m.id)?.setProfile(m.profile));
    c.on('host', (m) => {
      this.hostId = m.id;
      if (m.id === c.id) this.hud.toast('VOCÊ É O ANFITRIÃO');
    });
    c.on('snap', (m) => {
      const now = performance.now();
      for (const [id, msgs] of Object.entries(m.p)) {
        this.stats.recv += msgs.length;
        this.remotes.get(id)?.push(msgs, now);
      }
    });
    c.on('hurt', (m) => this._hurt(m));
    c.on('kill', (m) => this._kill(m));
    c.on('spawn', (m) => {
      if ([m.x, m.y, m.z].every(Number.isFinite)) this.pendingSpawn = { x: m.x, y: m.y, z: m.z };
    });
    c.on('mode', (m) => {
      const prev = this.modeState;
      this.modeState = m.s ?? null;
      this._hillNews(prev, this.modeState);
    });
    c.on('teams', (m) => {
      this.teams = new Map(Object.entries(m.teams ?? {}));
      this._applyTeams();
      this._banner();
    });
    c.on('fx', (m) => {
      const f = this.me.fighter;
      if (m.stun) {
        f.applyStatus({ stun: m.stun, force: true });
        this.me.atk = null;
      }
    });
    c.on('grant', (m) => {
      if (m.kind === 'part') {
        // troca aprovada pelo anfitrião: entra com vida cheia e a montagem nova vai para todos
        if (m.part && !this.me.fighter.dead) {
          this.combat.swapPart(this.me, m.part.slot, m.part.id);
          this.hud.partSwapped(m.part);
          sfx.emit('partSwap', {});
          this.gamepad?.vibrate(0.4, 80);
        }
        return;
      }
      const got = applySupply(this.me.fighter, m.kind);
      this.hud.toast(`+ ${got.join(' · ')}`);
      sfx.emit('pickup', {});
      this.gamepad?.vibrate(0.3, 60);
    });
    c.on('supply', (m) => this._supply(m.ev));
    c.on('match', (m) => {
      const prev = this.phase;
      this.phase = m.state;
      this.timeLeft = m.timeLeft;
      this.scores = m.scores ?? this.scores;
      if (prev !== m.state) {
        if (m.state === 'match') this.hud.toast(`VALENDO! ${(MODES[m.mode ?? this.room?.rules?.mode]?.name ?? 'Mata-mata').toUpperCase()}`);
        const won = m.winner != null && (m.winner === c.id || (this.myTeam != null && m.winner === this.myTeam));
        if (m.state === 'results') this.hud.toast(won ? (this.myTeam ? 'SUA DUPLA VENCEU!' : 'VOCÊ VENCEU!') : `VENCEDOR: ${this._winnerName(m.winner)}`);
        if (m.state === 'match') sfx.emit('match', { kind: 'start' });
        if (m.state === 'results') sfx.emit('match', { kind: won ? 'win' : 'lose' });
        if (m.state === 'match' && !this.spectator) {
          // partida nova: todo mundo renasce cheio
          this.combat._respawn(this.me);
        }
      }
      this._banner();
    });
    c.on('room', (m) => {
      this.room = m.room;
      this._setArena(m.room.arena);
      this._banner();
    });
    c.on('chat', (m) => this.hud.toast(`${m.spec ? `${m.name ?? 'espectador'} (assistindo)` : this._name(m.id)}: ${m.text}`));
    c.on('watchers', (m) => {
      this.watchers = m.n ?? 0;
      this._banner();
    });
  }

  // ---------- salas ----------
  joinQuick() {
    this._afterWelcome = () => this.client.send({ t: 'join' });
    if (this.client.status === 'online') this._afterWelcome();
  }

  joinCode(code, password) {
    this._afterWelcome = () => this.client.send({ t: 'join', code, password });
    if (this.client.status === 'online') this._afterWelcome();
  }

  // só assistir: por código (sala com espectadores por link ou públicos) ou, sem código, a pública com mais gente
  watch(code, password) {
    this._afterWelcome = () => this.client.send({ t: 'join', code: code || undefined, password, spectate: true });
    if (this.client.status === 'online') this._afterWelcome();
  }

  create(opts) {
    this._afterWelcome = () => this.client.send({ t: 'create', ...opts });
    if (this.client.status === 'online') this._afterWelcome();
  }

  _joined(m) {
    const room = m.room;
    // a cidade precisa ser igual em todo mundo (semente e escala)
    if (room.gen !== worldGen(CONFIG) || String(room.seed) !== String(this.seedParam)) {
      this.onWorldMismatch?.(room);
      return;
    }
    this.room = room;
    this._setArena(room.arena);
    this.spectator = !!m.spectator;
    this.delay = this.spectator ? SPEC_DELAY : DELAY;
    this.watchers = room.specs ?? this.watchers;
    this.hostId = room.host;
    this.phase = room.phase;
    this.timeLeft = room.timeLeft;
    this.scores = m.scores ?? [];
    // depois de reconectar, recomeça do zero
    for (const r of this.remotes.values()) r.dispose();
    this.remotes.clear();
    this.teams = new Map(m.players.filter((p) => p.team).map((p) => [p.id, p.team]));
    if (m.team) this.teams.set(m.you, m.team);
    for (const p of m.players) this._add(p);
    this.supplyView.apply([...this.boxes.values()].map((b) => ({ type: 'despawn', box: b })));
    this.boxes.clear();
    this._supply(m.boxes.map((b) => ({ type: 'spawn', box: b })));
    this.me.netId = m.you;
    this.me.fighter.id = m.you;
    this._applyTeams();
    this.modeState = m.mode ?? null;
    const spectate = this.spectator;
    // chegou numa sala com gente jogando: nasce onde o servidor mandou (longe deles)
    if (m.spawn && !m.resumed && !spectate) {
      this.pendingSpawn = m.spawn;
      this.combat._respawn(this.me);
    }
    const pw = this.session?.password || undefined;
    this._afterWelcome = () => this.client.send({ t: 'join', code: room.code, ...(spectate ? { spectate, password: pw } : {}) });
    if (spectate) this.hud.toast(m.resumed ? 'RECONECTADO' : `ASSISTINDO A SALA ${room.code} · ${m.players.length} jogador(es)`);
    else this.hud.toast(m.resumed ? 'RECONECTADO' : `SALA ${room.code} · ${m.players.length + 1} jogador(es)`);
    this._banner();
    try {
      // o link da barra de endereço serve para voltar (ou mandar para alguém): ?room= joga, ?watch= assiste
      const u = new URL(location.href);
      const key = spectate ? 'watch' : 'room';
      if (u.searchParams.get(key) !== room.code) {
        u.searchParams.set(key, room.code);
        u.searchParams.delete(spectate ? 'room' : 'watch');
        u.searchParams.delete('mp');
        history.replaceState(null, '', u);
      }
    } catch {
      /* sem history */
    }
  }

  _add(p) {
    if (p.id === this.client.id || this.remotes.has(p.id)) return;
    const r = new Remote(this, p);
    this.remotes.set(p.id, r);
    if (p.team) (this.teams ??= new Map()).set(p.id, p.team);
    this._applyTeams();
    if (this.room) this.hud.toast(`${r.name} entrou`);
  }

  // duplas: o time de cada um decide quem acerta quem (o combate ignora o próprio time), a cor
  // (parceiro em ciano, como você; cada dupla inimiga numa cor) e o ponto no minimapa
  get myTeam() {
    return this.teams?.get(this.client.id) ?? null;
  }

  _applyTeams() {
    const mine = this.myTeam;
    this.me.fighter.team = mine ?? 'player';
    for (const r of this.remotes.values()) {
      const t = this.teams?.get(r.id) ?? null;
      const a = r.actor;
      a.fighter.team = t ?? r.id;
      a.ally = mine != null && t === mine;
      a.color = a.ally ? COLORS.player : t ? TEAM_COLORS[(parseInt(t.slice(1), 10) || 0) % TEAM_COLORS.length] : COLORS.enemy;
    }
  }

  // Rei da montanha: avisos quando a colina muda, quando você é o rei e quando contestam
  _hillNews(a, b) {
    if (!b?.hill || this.spectator) {
      this.me.fighter.regenMul = 1;
      return;
    }
    const same = (h, k) => !!h && !!k && h.x === k.x && h.z === k.z;
    if (b.next && !same(a?.next, b.next)) this.hud.toast('A COLINA MUDA EM 15 s · SIGA O FEIXE ROSA');
    else if (a?.hill && !same(a.hill, b.hill)) this.hud.toast('NOVA COLINA · SIGA O FEIXE DOURADO');
    const me = this.client.id;
    const p = this.me.player.position;
    const onIt = Math.hypot(p.x - b.hill.x, p.z - b.hill.z) <= b.hill.r && p.y >= b.hill.y - 2;
    this.me.fighter.regenMul = onIt ? 0.4 : 1; // na colina o escudo volta mais devagar (contra quem acampa)
    if (b.holder === me && a?.holder !== me) {
      this.hud.toast('VOCÊ É O REI · +1 PONTO POR SEGUNDO');
      sfx.emit('pickup', {});
    } else if (onIt && b.contested && !a?.contested) this.hud.toast('COLINA CONTESTADA · NINGUÉM PONTUA');
  }

  _teamName(t) {
    const ids = [...(this.teams ?? [])].filter(([, x]) => x === t).map(([id]) => id);
    return ids.length ? ids.map((id) => this._name(id)).join(' + ') : '—';
  }

  _winnerName(w) {
    if (w == null) return '—';
    return this.teams && [...this.teams.values()].includes(w) ? this._teamName(w) : this._name(w);
  }

  _name(id) {
    if (!id) return '—';
    if (id === this.client.id) return this.me.fighter.name;
    return this.remotes.get(id)?.name ?? '???';
  }

  _actor(id) {
    if (id === this.client.id) return this.me;
    return this.remotes.get(id)?.actor ?? null;
  }

  // ---------- eventos de combate ----------
  sendHurt(src, h, r) {
    this.client.send({ t: 'hurt', by: src?.netId ?? (src?.local ? this.client.id : null), dmg: Math.round(r.dealt), crit: !!h.crit, kind: h.kind, parried: !!r.parried, blocked: !!r.blocked, broke: !!r.broke });
  }

  requestSwap(id) {
    if (now() - (this._swapT ?? 0) < 500) return;
    this._swapT = now();
    this.client.send({ t: 'swap', id });
  }

  // montagem atual (peça trocada num drop, ou de volta à da Oficina ao renascer)
  sendKit(kit) {
    this.client.send({ t: 'profile', profile: kit });
  }

  sendKill(src) {
    this.client.send({ t: 'kill', by: src && src !== this.me ? src.netId : null });
  }

  sendFx(target, stun) {
    if (target.netId) this.client.send({ t: 'fx', to: target.netId, stun });
  }

  _hurt(m) {
    const tgt = this._actor(m.id);
    if (!tgt || tgt.local) return;
    const v = tgt.chest(new Vector3());
    v.y += 0.7;
    const fx = this.combat.fx;
    if (m.parried) {
      fx.ring(tgt.chest(new Vector3()), 1.6, COLORS.gold, 0.3);
      fx.number(v, 'PARRY', 'parry');
    } else if (m.broke) fx.number(v, 'ESCUDO QUEBROU', 'broke');
    else if (m.blocked && m.dmg <= 0) fx.number(v, 'bloqueio', 'block');
    if (m.dmg > 0) fx.number(v, String(m.dmg), m.crit ? 'crit' : '');
    if (m.by === this.client.id && m.dmg > 0) this.hud.hitMarker(m.crit, false);
    tgt.lastHitBy = this._actor(m.by);
  }

  _kill(m) {
    const byMe = m.by === this.client.id;
    const meDead = m.id === this.client.id;
    this.hud.killFeed(m.by ? this._name(m.by) : null, this._name(m.id), byMe, meDead);
    if (byMe) this.hud.hitMarker(false, true);
    // a minha morte já tocou aqui (_onKill local); as dos outros chegam só por esta mensagem
    if (!meDead) sfx.emit('kill', { src: byMe ? this.me : this._actor?.(m.by) ?? null, tgt: this._actor?.(m.id) ?? null });
    this.scores = m.score ?? this.scores;
    for (const [id, k, d] of this.scores) {
      const a = this._actor(id);
      if (a) {
        a.fighter.kills = k;
        a.fighter.deaths = d;
      }
    }
    const tgt = this._actor(m.id);
    if (tgt && !tgt.local && !tgt.fighter.dead) {
      tgt.fighter.dead = true;
      tgt.fighter.deadT = 0;
      tgt.fighter.hp = 0;
    }
    this._banner();
  }

  _supply(ev) {
    for (const e of ev) {
      if (e.type === 'spawn') this.boxes.set(e.box.id, { ...e.box });
      else this.boxes.delete(e.box.id);
    }
    this.supplyView.apply(ev);
  }

  // ---------- por quadro ----------
  recordIntent(it) {
    this.acc.add(it);
  }

  update(dt, camCtrl, groundY) {
    const now = performance.now();
    const me = this.me;
    if (!this.spectator) this._arenaTick(dt); // cúpula só pesa para quem joga
    if (this.room && this.client.open && this.spectator) {
      for (const b of this.boxes.values()) if (b.fall > 0) b.fall = Math.max(0, b.fall - dt);
      if (this.timeLeft != null) this.timeLeft = Math.max(0, this.timeLeft - dt);
    } else if (this.room && this.client.open) {
      this.sendT += dt;
      if (this.sendT >= 1 / TICK_HZ) {
        this.sendT = 0;
        const lockId = me.lock ? (me.lock.netId ?? null) : null;
        this.client.send({ t: 's', d: packState(me.player, me.fighter, camCtrl.yaw, camCtrl.pitch), i: this.acc.pack(lockId), ts: Math.round(now) });
        this.stats.sent++;
      }
      // caixas: pede ao servidor a que estiver encostada
      const p = me.pos;
      if (!me.fighter.dead && Math.abs(p.y - groundY) < 2.5) {
        for (const b of this.boxes.values()) {
          if (b.fall > 0 || b.kind === 'part') continue; // peça: só segurando F (requestSwap)
          if ((b.x - p.x) ** 2 + (b.z - p.z) ** 2 > 2.4 * 2.4) continue; // o servidor confere com folga
          if (now - (this.picking.get(b.id) ?? 0) < 600) continue;
          this.picking.set(b.id, now);
          this.client.send({ t: 'pick', id: b.id });
        }
      }
      for (const b of this.boxes.values()) if (b.fall > 0) b.fall = Math.max(0, b.fall - dt);
      if (this.timeLeft != null) this.timeLeft = Math.max(0, this.timeLeft - dt);
    }
    for (const r of this.remotes.values()) {
      if (r.away) r.actor.netIntent = null;
      else r.update(dt, now, this.physics);
    }
    this._bannerT = (this._bannerT ?? 0) + dt;
    if (this._bannerT > 0.25) {
      this._bannerT = 0;
      this._banner();
    }
  }

  animate(t) {
    for (const r of this.remotes.values()) animateAppearance(r.player.rig, t);
  }

  // ---------- faixa no topo: sala, fase, tempo, placar, ping ----------
  _ui() {
    const el = document.createElement('div');
    el.className = 'nethud';
    el.innerHTML = '<div class="nh-top"><span class="nh-phase"></span><span class="nh-time"></span></div><div class="nh-score"></div><div class="nh-meta"></div>';
    document.body.appendChild(el);
    this.el = el;
    this.elPhase = el.querySelector('.nh-phase');
    this.elTime = el.querySelector('.nh-time');
    this.elScore = el.querySelector('.nh-score');
    this.elMeta = el.querySelector('.nh-meta');
  }

  show(on) {
    this.el.style.display = on ? 'block' : 'none';
  }

  _banner() {
    if (!this.el) return;
    const fmt = (s) => (s == null ? '' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
    this.elPhase.textContent = this.room ? PHASE_NAME[this.phase] ?? '' : this.status === 'reconectando' ? 'RECONECTANDO…' : 'CONECTANDO…';
    this.elTime.textContent = this.phase === 'countdown' ? Math.ceil(this.timeLeft ?? 0) : fmt(this.timeLeft);
    const all = this.phase === 'results';
    const teamRows = this.modeState?.teams;
    const hill = this.modeState?.hill ? this.modeState : null;
    const rows = hill
      ? [
          `<div class="hill"><b>⛰</b> ${hill.contested ? 'CONTESTADA' : hill.holder ? esc(this._name(hill.holder)) : 'livre'} <span>muda em ${hill.left ?? '—'} s</span></div>`,
          ...(hill.pts ?? []).slice(0, all ? 16 : 3).map(([id, p], i) => `<div class="${id === this.client.id ? 'me' : ''}"><b>${i + 1}</b> ${esc(this._name(id))} <span>${p} / ${this.room?.rules?.scoreLimit ?? 120}</span></div>`),
        ]
      : Array.isArray(teamRows) && teamRows.length
      ? teamRows.slice(0, all ? 8 : 3).map(([t, k], i) => `<div class="${t === this.myTeam ? 'me' : ''}"><b>${i + 1}</b> ${esc(this._teamName(t))} <span>${k}</span></div>`)
      : (this.scores ?? []).slice(0, all ? 16 : 3).map(([id, k, d], i) => `<div class="${id === this.client.id ? 'me' : ''}"><b>${i + 1}</b> ${esc(this._name(id))} <span>${k} / ${d}</span></div>`);
    this.elScore.innerHTML = rows.join('');
    this.el.classList.toggle('results', all);
    const ping = this.client.rtt ? `${Math.round(this.client.rtt)} ms` : '';
    const eyes = this.watchers > 0 ? ` · ${this.watchers} assistindo` : '';
    if (!this.room) this.elMeta.textContent = '';
    else if (this.spectator) this.elMeta.textContent = `assistindo · sala ${this.room.code} · ${this.remotes.size}/${this.room.max} jogadores${eyes} · ${ping}${this.session?.mode ? ` · ${this.session.mode}` : ''}`;
    else this.elMeta.textContent = `sala ${this.room.code} · ${this.remotes.size + 1}/${this.room.max}${eyes} · ${ping}${this.session?.mode ? ` · ${this.session.mode}` : this.hostId === this.client.id ? ' · anfitrião' : ''}`;
  }

  dispose() {
    this._setArena(null);
    this.me.fighter.regenMul = 1;
    this.teams = null;
    this.me.fighter.team = 'player';
    for (const r of this.remotes.values()) r.dispose();
    this.remotes.clear();
    this.client.close();
    this.el.remove();
    this.combat.net = null;
  }
}

// duplas inimigas (sem ciano, que é a sua)
const TEAM_COLORS = [0xff2050, 0xff9a1a, 0xffd21a, 0xb6ff3a, 0xff2bd6, 0x9a5cff, 0xff6a4a, 0xf0f0f0];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
