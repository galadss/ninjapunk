// Salas do multiplayer, sem depender do transporte: cada conexão é um objeto { send(obj), close() }
// entregue por um adaptador (server/node.js usa o pacote ws; o deploy no Vercel terá outro).
// O servidor guarda o último estado de cada jogador, junta as mensagens num tick de 20 Hz,
// confere o básico (velocidade, distância de acerto, ritmo), cuida do placar, do ciclo da partida,
// do anfitrião, da vaga reservada para quem caiu e das caixas de suprimento. As regras do modo
// (onde nascer, assistência, fim da partida, objetivo) ficam no motor de modo (src/game/modes).
import { CONFIG } from '../src/config.js';
import { World } from '../src/world/terrain/world.js';
import { SupplyDirector } from '../src/game/supply.js';
import { hashString } from '../src/core/prng.js';
import { sanitizeProfile } from '../src/game/stats.js';
import { COUNTDOWN, MODES, PHASE, RESULTS, sanitizeRules } from '../src/game/matchRules.js';
import { createDirector, pickTeam, switchDirector } from '../src/game/modes/director.js';
import { MAX_PLAYERS, PROTO, RECONNECT_GRACE, SPEC_EVERY, TICK_HZ, mergeIntent, shortCode, unpackState, worldGen } from '../src/net/protocol.js';

const GEN = worldGen(CONFIG);
const MAX_SPEED = 140; // m/s: acima disso entre dois estados é teletransporte (renascer é liberado)
const HIT_RANGE = 260; // m: dano vindo de alguém mais longe que isso é recusado
const MAX_DMG = 400; // por mensagem
const KILL_GAP = 3; // s entre duas mortes do mesmo jogador
const MSG_RATE = 90; // mensagens por segundo por conexão (o resto é descartado)
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const SPEC_ALLOWED = new Set(['ping', 'list', 'join', 'leave', 'create', 'chat']); // o que um espectador pode mandar

class Client {
  constructor(conn, id, token) {
    this.conn = conn;
    this.id = id;
    this.token = token;
    this.tokenHash = token ? hashString(token) : 0; // usado para voltar à vaga depois de trocar de anfitrião
    this.name = 'Ninja';
    this.profile = sanitizeProfile(null);
    this.room = null;
    this.state = null; // último estado desempacotado
    this.pending = []; // mensagens s desde o último tick
    this.kills = 0;
    this.deaths = 0;
    this.assists = 0;
    this.joinedAt = 0;
    this.away = false;
    this.awaySince = 0;
    this.lastS = 0;
    this.respawnOk = 0; // até quando um salto grande de posição é aceito (renasceu)
    this.hurtBudget = 0;
    this.rate = { t: 0, n: 0 };
    this.flags = 0; // checagens que falharam (só registro)
    this.spectator = false; // só assiste: não ocupa vaga, não manda estado
    this.team = null; // dupla (d1, d2...) nos modos em time
  }
  send(o) {
    if (!this.away) this.conn?.send(o);
  }
  get pub() {
    return { id: this.id, name: this.name, profile: this.profile, kills: this.kills, deaths: this.deaths, assists: this.assists, away: this.away, team: this.team };
  }
}

export class Room {
  constructor(server, { code, name, password, rules, isPublic, seed, quick }) {
    this.server = server;
    this.code = code;
    this.name = clean(name, 32) || `Sala ${code}`;
    this.password = password ? String(password).slice(0, 32) : '';
    this.rules = sanitizeRules(rules);
    this.isPublic = isPublic !== false;
    this.quick = !!quick;
    this.seedName = clean(seed, 32) || 'ninjapunk';
    this.seed = /^\d+$/.test(this.seedName) ? Number(this.seedName) >>> 0 : hashString(this.seedName); // igual ao main.js do cliente
    this.clients = new Map();
    this.spectators = new Map(); // id -> Client (fora das vagas, da sucessão e das caixas)
    this.specBuf = {}; // estados acumulados para o próximo snap dos espectadores
    this.specTick = 0;
    this.host = null;
    this.phase = PHASE.warmup;
    this.phaseT = 0;
    this.time = 0;
    this.world = null;
    this.supply = null;
    this.director = null;
    this._modeSent = '';
    this.createdAt = Date.now();
  }

  get size() {
    return this.clients.size;
  }

  info() {
    return { code: this.code, name: this.name, players: this.size, max: this.rules.maxPlayers, mode: this.rules.mode, map: this.rules.map, locked: !!this.password, phase: this.phase, quick: this.quick, watch: this.rules.spectators, specs: this.spectators.size, maxSpecs: this.rules.maxSpectators };
  }

  timeLeft() {
    if (this.phase === PHASE.countdown) return Math.max(0, COUNTDOWN - this.phaseT);
    if (this.phase === PHASE.results) return Math.max(0, RESULTS - this.phaseT);
    if (this.phase === PHASE.match && this.rules.duration > 0) return Math.max(0, this.rules.duration * 60 - this.phaseT);
    return null;
  }

  describe() {
    const seedParam = this.seedName;
    return { ...this.info(), seed: seedParam, gen: GEN, scale: CONFIG.worldScale, street: CONFIG.streetScale, gap: CONFIG.gapScale, rules: this.rules, host: this.host?.id ?? null, timeLeft: this.timeLeft(), arena: this.director?.arena ?? null };
  }

  // [id, abates, mortes, assistências], melhor primeiro
  scores() {
    return [...this.clients.values()].map((c) => [c.id, c.kills, c.deaths, c.assists]).sort((a, b) => b[1] - a[1] || a[2] - b[2] || b[3] - a[3]);
  }

  // o que o motor de modo precisa saber de cada um
  players() {
    const out = [];
    for (const c of this.clients.values()) {
      const s = c.state;
      out.push({ id: c.id, x: s?.x ?? NaN, y: s?.y ?? NaN, z: s?.z ?? NaN, alive: !!s && !c.away && !(s.flags & 512), team: c.team ?? null });
    }
    return out;
  }

  _ensureSim() {
    this.world ??= new World(this.seed);
    this.supply ??= new SupplyDirector(this.world, this.seed, { scale: CONFIG.worldScale });
    this.director ??= createDirector({ world: this.world, seed: this.seed, rules: this.rules });
    this.supply.inside = (x, z) => this.director.inside(x, z, 10);
  }

  _sendSpawn(c, p) {
    if (p) c.send({ t: 'spawn', x: r1(p.x), y: r1(p.y), z: r1(p.z) });
  }

  // jogadores e espectadores (o snap dos espectadores vai à parte, em _specSnap)
  broadcast(o, except = null) {
    for (const c of this.clients.values()) if (c !== except) c.send(o);
    for (const c of this.spectators.values()) if (c !== except) c.send(o);
  }

  canJoin(c, password) {
    if (this.size >= Math.min(MAX_PLAYERS, this.rules.maxPlayers)) return 'full';
    if (this.password && password !== this.password) return 'password';
    return null;
  }

  // sala rápida/pública sem código só aceita espectador se estiver em 'public'
  canWatch(c, password, byCode = true) {
    const mode = this.rules.spectators;
    if (mode === 'off' || (!byCode && mode !== 'public')) return 'nowatch';
    if (this.spectators.size >= this.rules.maxSpectators) return 'watchfull';
    if (this.password && password !== this.password) return 'password';
    return null;
  }

  addSpectator(c) {
    this._ensureSim();
    c.room = this;
    c.spectator = true;
    c.state = null;
    c.pending = [];
    this.spectators.set(c.id, c);
    c.send({
      t: 'joined',
      room: this.describe(),
      you: c.id,
      spectator: true,
      players: [...this.clients.values()].map((o) => o.pub),
      boxes: [...this.supply.boxes.values()],
      scores: this.scores(),
      match: { state: this.phase, timeLeft: this.timeLeft() },
    });
    this.broadcast({ t: 'watchers', n: this.spectators.size });
  }

  add(c) {
    this._ensureSim();
    c.room = this;
    c.kills = 0;
    c.deaths = 0;
    c.assists = 0;
    c.team = null; // time da sala anterior não vale aqui
    c.state = null;
    c.pending = [];
    c.joinedAt = this.time;
    c.respawnOk = this.time + 5;
    this.clients.set(c.id, c);
    this.host ??= c;
    this._assignTeams(false);
    // quem chega nasce longe dos que já estão jogando (sozinho na sala, fica onde está)
    // mapa finito: sempre (todo mundo começa dentro da cúpula)
    const others = this.players().filter((p) => p.id !== c.id && p.alive);
    const sp = others.length || this.director.arena ? this.director.spawnFor(c.id, this.players()) : null;
    c.send({
      t: 'joined',
      room: this.describe(),
      you: c.id,
      players: [...this.clients.values()].filter((o) => o !== c).map((o) => o.pub),
      boxes: [...this.supply.boxes.values()],
      scores: this.scores(),
      spawn: sp ? { x: r1(sp.x), y: r1(sp.y), z: r1(sp.z) } : undefined,
      team: c.team ?? undefined,
      mode: this.director.state(this.players(), this.scores()) ?? undefined,
    });
    this.broadcast({ t: 'player+', p: c.pub }, c);
    this._autoStart();
  }

  remove(c, reason = 'left') {
    if (c.spectator) {
      if (!this.spectators.delete(c.id)) return;
      c.room = null;
      c.spectator = false;
      this.broadcast({ t: 'watchers', n: this.spectators.size });
      return;
    }
    if (!this.clients.delete(c.id)) return;
    c.room = null;
    const hadTeam = c.team;
    c.team = null;
    this.broadcast({ t: 'player-', id: c.id, reason });
    if (hadTeam) this._assignTeams(true); // o parceiro que ficou sozinho pode juntar com outro sozinho
    if (this.host === c) {
      // anfitrião passa para quem está há mais tempo (e não caiu)
      const next = [...this.clients.values()].filter((o) => !o.away).sort((a, b) => a.joinedAt - b.joinedAt)[0] ?? [...this.clients.values()][0] ?? null;
      this.host = next;
      if (next) this.broadcast({ t: 'host', id: next.id });
    }
    if (this.phase !== PHASE.warmup && this.size < 2 && !this.quick) this._setPhase(PHASE.warmup);
  }

  // a conexão caiu: a vaga fica reservada por RECONNECT_GRACE s
  drop(c) {
    if (c.spectator) {
      // espectador não tem vaga para guardar: sai e esquece
      this.remove(c, 'left');
      this.server.forget(c);
      return;
    }
    c.away = true;
    c.awaySince = this.time;
    c.conn = null;
    this.broadcast({ t: 'away', id: c.id, on: true });
  }

  resume(c, conn) {
    c.conn = conn;
    c.away = false;
    c.respawnOk = this.time + 5;
    c.send({
      t: 'joined',
      room: this.describe(),
      you: c.id,
      players: [...this.clients.values()].filter((o) => o !== c).map((o) => o.pub),
      boxes: [...this.supply.boxes.values()],
      scores: this.scores(),
      team: c.team ?? undefined,
      mode: this.director?.state(this.players(), this.scores()) ?? undefined,
      resumed: true,
    });
    this.broadcast({ t: 'away', id: c.id, on: false }, c);
  }

  // ---------- troca de anfitrião (partida hospedada no PC de um jogador) ----------
  // retrato da sala para outro jogador continuar a partida se o anfitrião sair: placar, fase,
  // relógio e quem estava (o token vai só como hash, para cada um voltar para a própria vaga)
  snapshot() {
    return {
      code: this.code, name: this.name, password: this.password, rules: this.rules, isPublic: this.isPublic, quick: this.quick, seed: this.seedName,
      phase: this.phase, phaseT: this.phaseT, time: this.time, host: this.host?.id ?? null,
      mode: this.director?.save() ?? null, // dano recente (assistências) e o que o modo lembra
      clients: [...this.clients.values()].map((c) => ({ id: c.id, h: c.tokenHash, name: c.name, profile: c.profile, kills: c.kills, deaths: c.deaths, assists: c.assists, joinedAt: c.joinedAt, team: c.team })),
    };
  }

  // ordem de sucessão: quem está há mais tempo e não caiu, sem contar o anfitrião
  successors() {
    return [...this.clients.values()].filter((c) => c !== this.host && !c.away).sort((a, b) => a.joinedAt - b.joinedAt).map((c) => c.id);
  }

  // ---------- mensagens do jogo ----------
  message(c, m) {
    if (c.spectator) {
      if (m.t === 'chat') {
        const text = clean(m.text, 140);
        if (text) this.broadcast({ t: 'chat', id: c.id, text, spec: true, name: c.name });
      }
      return; // estado, dano, caixas, regras: nada disso vale para quem só assiste
    }
    switch (m.t) {
      case 's': {
        if (!Array.isArray(m.d) || m.d.length < 26) return;
        const st = unpackState(m.d);
        if (![st.x, st.y, st.z].every(Number.isFinite)) return;
        const prev = c.state;
        if (prev && this.time > c.respawnOk) {
          const dt = Math.max(0.05, this.time - c.lastS);
          const dist = Math.hypot(st.x - prev.x, st.y - prev.y, st.z - prev.z);
          const dead = (prev.flags & 512) !== 0 || (st.flags & 512) !== 0;
          if (dist / dt > MAX_SPEED && !dead) {
            c.flags++;
            if (dist > 400) c.respawnOk = this.time + 1; // provavelmente renasceu: aceita e anota
          }
        }
        c.state = st;
        c.lastS = this.time;
        c.pending.push({ d: m.d, i: m.i ?? undefined, ts: Number(m.ts) || undefined });
        if (c.pending.length > 8) c.pending.shift();
        return;
      }
      case 'profile':
        c.profile = sanitizeProfile(m.profile);
        c.name = clean(c.profile.name, 20) || c.name;
        this.broadcast({ t: 'profile', id: c.id, profile: c.profile }, c);
        return;
      case 'hurt': {
        const src = m.by ? this.clients.get(m.by) : null;
        const dmg = Math.min(MAX_DMG, Math.max(0, Number(m.dmg) || 0));
        if (src && src.state && c.state && Math.hypot(src.state.x - c.state.x, src.state.z - c.state.z) > HIT_RANGE) {
          c.flags++;
          return;
        }
        this.director?.onHurt(c.id, src?.id ?? null, dmg);
        this.broadcast({ t: 'hurt', id: c.id, by: src?.id ?? null, dmg: Math.round(dmg), crit: !!m.crit, kind: clean(m.kind, 8), parried: !!m.parried, blocked: !!m.blocked, broke: !!m.broke }, c);
        return;
      }
      case 'kill': {
        // uma morte por vida: renascer leva 4 s ou mais, então um segundo aviso antes disso é repetido (ou falso)
        if (this.time - (c.lastKillT ?? -1e9) < KILL_GAP) return;
        c.lastKillT = this.time;
        const src = m.by && m.by !== c.id ? this.clients.get(m.by) : null;
        const counts = this.phase === PHASE.match || (this.quick && this.phase !== PHASE.results);
        const { assists } = this.director.onKill(c.id, src?.id ?? null);
        if (counts) {
          c.deaths++;
          if (src) src.kills++;
          for (const id of assists) {
            const a = this.clients.get(id);
            if (a) a.assists++;
          }
        }
        c.respawnOk = this.time + 8;
        const score = this.scores();
        this.broadcast({ t: 'kill', id: c.id, by: src?.id ?? null, score, assists: assists.length ? assists : undefined });
        // o servidor escolhe onde a vítima renasce (longe de quem está vivo); o cliente usa quando o tempo de morte acabar
        this._sendSpawn(c, this.director.spawnFor(c.id, this.players()));
        if (c.state) {
          this.supply.dropLoot(c.state.x, c.state.z, c.profile);
          this._supplyFlush();
        }
        if (counts && this.phase === PHASE.match && this.director.isOver(score, this.players())) this._setPhase(PHASE.results);
        return;
      }
      case 'fx': {
        const to = this.clients.get(m.to);
        if (to) to.send({ t: 'fx', from: c.id, stun: Math.min(2, Math.max(0, Number(m.stun) || 0)) });
        return;
      }
      case 'pick': {
        if (!c.state || (c.state.flags & 512)) return;
        const b = this.supply.pickById(c.id, String(m.id), c.state.x, c.state.z);
        if (b) c.send({ t: 'grant', kind: b.kind, id: b.id });
        this._supplyFlush();
        return;
      }
      case 'swap': {
        // segurou F perto de uma peça: o servidor confere, entrega e larga a peça antiga no chão
        if (!c.state || (c.state.flags & 512)) return;
        const b = this.supply.takePart(c.id, String(m.id), c.state.x, c.state.z, 3);
        if (b) {
          const old = c.profile?.look?.[b.part.slot];
          c.send({ t: 'grant', kind: 'part', id: b.id, part: b.part });
          if (old && old !== b.part.id) this.supply.dropPart(c.state.x + 1.2, c.state.z + 0.4, { slot: b.part.slot, id: old });
        }
        this._supplyFlush();
        return;
      }
      case 'chat': {
        const text = clean(m.text, 140);
        if (text) this.broadcast({ t: 'chat', id: c.id, text });
        return;
      }
      case 'start':
        if (c === this.host && this.phase === PHASE.warmup) this._setPhase(PHASE.countdown);
        return;
      case 'rules':
        if (c === this.host && this.phase === PHASE.warmup) {
          const prevMode = this.rules.mode;
          this.rules = sanitizeRules(m.rules ?? {}, this.rules);
          if (this.director && prevMode !== this.rules.mode) this.director = switchDirector(this.director, this.rules);
          else this.director?.setRules(this.rules);
          this._assignTeams(true);
          this.broadcast({ t: 'room', room: this.describe() });
        }
        return;
      case 'kick': {
        const o = this.clients.get(m.id);
        if (c === this.host && o && o !== c) {
          o.send({ t: 'error', code: 'kicked', msg: 'Removido pelo anfitrião' });
          this.remove(o, 'kicked');
        }
        return;
      }
    }
  }

  // ---------- tick ----------
  tick(dt) {
    this._prevTime = this.time;
    this.time += dt;
    this.phaseT += dt;
    this.director?.tick(dt);
    // vagas reservadas que venceram
    for (const c of [...this.clients.values()]) if (c.away && this.time - c.awaySince > RECONNECT_GRACE) {
      this.remove(c, 'timeout');
      this.server.forget(c);
    }
    // estados juntos num pacote
    const p = {};
    let any = false;
    for (const c of this.clients.values()) {
      if (!c.pending.length) continue;
      p[c.id] = c.pending;
      c.pending = [];
      any = true;
    }
    if (any) for (const c of this.clients.values()) c.send({ t: 'snap', p });
    this._specSnap(p);
    // caixas: só jogadores vivos e conectados ativam células
    const pos = [];
    for (const c of this.clients.values()) if (c.state && !c.away) pos.push({ x: c.state.x, z: c.state.z });
    const ev = this.supply ? this.supply.update(dt, pos) : [];
    if (ev.length) this.broadcast({ t: 'supply', ev: ev.map(slimEvent) });
    this._phaseTick();
    this._objectiveTick(dt);
    this._modeTick();
  }

  // times: nos modos em time, cada um sem time entra na dupla incompleta mais antiga (ordem de chegada).
  // Quem sobrou sozinho numa dupla junta com outro sozinho. Fora dos modos em time, ninguém tem time.
  _assignTeams(announce) {
    const size = MODES[this.rules.mode]?.teamSize ?? 0;
    const list = [...this.clients.values()].sort((a, b) => a.joinedAt - b.joinedAt);
    const before = list.map((c) => c.team).join();
    if (!size) for (const c of list) c.team = null;
    else {
      // desfaz duplas de um só quando há outro sozinho (só no aquecimento: no meio da partida o time fica)
      if (this.phase === PHASE.warmup) {
        const n = new Map();
        for (const c of list) if (c.team) n.set(c.team, (n.get(c.team) ?? 0) + 1);
        const solo = list.filter((c) => c.team && n.get(c.team) < size);
        for (const c of solo.slice(1)) c.team = null;
      }
      const teams = new Map(list.filter((c) => c.team).map((c) => [c.id, c.team]));
      for (const c of list) if (!c.team) teams.set(c.id, (c.team = pickTeam(c.id, teams, size)));
    }
    if (announce && list.map((c) => c.team).join() !== before) this.broadcast({ t: 'teams', teams: Object.fromEntries(list.map((c) => [c.id, c.team])) });
  }

  // modos com objetivo no mapa (colina...): o motor anda com as posições; pontos só valem na partida
  _objectiveTick(dt) {
    const d = this.director;
    if (!d?.step) return;
    const players = this.players();
    d.step(players, dt, this.phase === PHASE.match);
    for (const e of d.events.splice(0)) {
      // colina nova anunciada: um lançamento aéreo cai perto dela, para quem chegar primeiro
      if (e.type === 'announce' && this.supply) {
        this.supply._airdrop(e.hill);
        this._supplyFlush();
      }
    }
    if (this.phase === PHASE.match && d.isOver(this.scores(), players)) this._setPhase(PHASE.results);
  }

  // estado do objetivo (zona, colina, núcleos...): manda quando muda e a cada 1 s
  _modeTick() {
    const st = this.director?.state(this.players(), this.scores());
    if (!st) {
      // trocou para um modo sem objetivo: avisa para os clientes apagarem a colina
      if (this._modeSent) this.broadcast({ t: 'mode', s: null });
      this._modeSent = null;
      return;
    }
    const key = JSON.stringify(st);
    const sec = Math.floor(this.time) !== Math.floor(this._prevTime ?? 0);
    if (key !== this._modeSent || sec) {
      this._modeSent = key;
      this.broadcast({ t: 'mode', s: st });
    }
  }

  // espectadores: a cada SPEC_EVERY ticks, só o estado mais novo de cada jogador e as intenções
  // do intervalo somadas (golpes e habilidades não se perdem, a posição vem a 10 Hz)
  _specSnap(p) {
    if (!this.spectators.size) {
      this.specBuf = {};
      return;
    }
    for (const [id, list] of Object.entries(p)) {
      let e = this.specBuf[id];
      for (const m of list) {
        e = { d: m.d, ts: m.ts, i: mergeIntent(e?.i, m.i) };
      }
      this.specBuf[id] = e;
    }
    if (++this.specTick < SPEC_EVERY) return;
    this.specTick = 0;
    const ids = Object.keys(this.specBuf);
    if (!ids.length) return;
    const out = {};
    for (const id of ids) {
      if (!this.clients.has(id)) continue;
      const e = this.specBuf[id];
      out[id] = [{ d: e.d, i: e.i, ts: e.ts }];
    }
    this.specBuf = {};
    const msg = { t: 'snap', p: out };
    for (const c of this.spectators.values()) c.send(msg);
  }

  _supplyFlush() {
    const ev = this.supply.flush();
    if (ev.length) this.broadcast({ t: 'supply', ev: ev.map(slimEvent) });
  }

  _autoStart() {
    if (this.rules.autoStart && this.phase === PHASE.warmup && this.size >= 2) this._setPhase(PHASE.countdown);
  }

  _phaseTick() {
    const left = this.timeLeft();
    if (this.phase === PHASE.countdown && left <= 0) this._setPhase(PHASE.match);
    else if (this.phase === PHASE.match && left != null && left <= 0) this._setPhase(PHASE.results);
    else if (this.phase === PHASE.results && left <= 0) {
      this._setPhase(PHASE.warmup);
      this._autoStart();
    } else if (this.phase === PHASE.warmup) this._autoStart();
    // relógio para quem entrou no meio (a cada 5 s)
    if (Math.floor(this.time / 5) !== Math.floor((this._prevTime ?? this.time - 1 / TICK_HZ) / 5)) this.broadcast({ t: 'match', state: this.phase, timeLeft: this.timeLeft(), scores: this.scores() });
  }

  _setPhase(ph) {
    this.phase = ph;
    this.phaseT = 0;
    const msg = { t: 'match', state: ph, timeLeft: this.timeLeft(), scores: this.scores(), mode: this.rules.mode };
    if (ph === PHASE.match) {
      for (const c of this.clients.values()) c.kills = c.deaths = c.assists = 0;
      // todos renascem espalhados: o ponto de cada um chega antes do aviso da partida
      if (this.director) {
        this.director.reset();
        const pts = this.director.spawnAll(this.players().filter((p) => !this.clients.get(p.id)?.away));
        for (const [id, p] of pts) {
          const c = this.clients.get(id);
          if (c) {
            c.respawnOk = this.time + 5;
            this._sendSpawn(c, p);
          }
        }
      }
    }
    if (ph === PHASE.results) msg.winner = this.director ? this.director.winner(this.scores(), this.players()) : (this.scores()[0]?.[0] ?? null);
    msg.scores = this.scores();
    this.broadcast(msg);
  }
}

const r1 = (v) => Math.round(v * 10) / 10;
const slimEvent = (e) => ({ type: e.type, by: e.by ?? undefined, box: { id: e.box.id, kind: e.box.kind, part: e.box.part, x: Math.round(e.box.x * 100) / 100, z: Math.round(e.box.z * 100) / 100, fall: e.box.fall, ttl: e.box.ttl } });

// ---------- servidor (todas as salas) ----------
export class GameServer {
  constructor(opts = {}) {
    this.rooms = new Map();
    this.clients = new Map(); // id -> Client
    this.byToken = new Map();
    this.byHash = new Map(); // hash do token -> vaga restaurada de outro anfitrião
    this.seq = 0;
    this.idPrefix = opts.idPrefix ?? 'p'; // no PC do anfitrião cada servidor usa um prefixo próprio
    this.log = opts.log ?? (() => {});
    this.defaultSeed = opts.seed ?? 'ninjapunk';
    this.timer = null;
  }

  // o relógio segue o tempo real: no PC do anfitrião um quadro pesado atrasa o setInterval
  start() {
    let last = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(1, Math.max(0, (now - last) / 1000));
      last = now;
      this.tick(dt);
    }, 1000 / TICK_HZ);
    return this;
  }

  stop() {
    clearInterval(this.timer);
  }

  tick(dt) {
    for (const r of this.rooms.values()) {
      r.tick(dt);
      if (r.size === 0 && Date.now() - r.createdAt > 5000) {
        for (const c of [...r.spectators.values()]) {
          c.send({ t: 'error', code: 'closed', msg: 'A partida acabou' });
          r.remove(c, 'closed');
        }
        this.rooms.delete(r.code);
      }
    }
  }

  // nova conexão: devolve o handler de mensagens e de fechamento
  connect(conn) {
    let c = null;
    return {
      message: (raw) => {
        let m;
        try {
          m = typeof raw === 'string' ? JSON.parse(raw) : raw;
        } catch {
          return;
        }
        if (!m || typeof m.t !== 'string') return;
        if (!c) {
          if (m.t !== 'hello') return conn.send({ t: 'error', code: 'hello', msg: 'Mande hello primeiro' });
          c = this._hello(conn, m);
          return;
        }
        // limite de ritmo
        const now = Date.now();
        if (now - c.rate.t > 1000) c.rate = { t: now, n: 0 };
        if (++c.rate.n > MSG_RATE) return;
        if (c.spectator && !SPEC_ALLOWED.has(m.t)) return;
        this._message(c, m);
      },
      close: () => {
        if (!c) return;
        if (c.room) c.room.drop(c);
        else this.forget(c);
      },
    };
  }

  forget(c) {
    this.clients.delete(c.id);
    this.byToken.delete(c.token);
    if (this.byHash.get(c.tokenHash) === c) this.byHash.delete(c.tokenHash);
  }

  // sala com código escolhido de fora (o lobby do Vercel dá o código; o jogo roda no PC do anfitrião)
  openRoom(code, opts = {}) {
    let r = this.rooms.get(code);
    if (r) return r;
    r = new Room(this, { ...opts, code, seed: opts.seed ?? this.defaultSeed });
    this.rooms.set(code, r);
    this.log(`sala ${code} aberta`);
    return r;
  }

  // continua a partida de outro anfitrião: todos voltam como "caiu" e retomam a vaga pelo token
  restore(snap) {
    const r = new Room(this, { code: snap.code, name: snap.name, password: snap.password, rules: snap.rules, isPublic: snap.isPublic, quick: snap.quick, seed: snap.seed });
    r._ensureSim();
    r.phase = snap.phase ?? PHASE.warmup;
    r.phaseT = Number(snap.phaseT) || 0;
    r.time = Number(snap.time) || 0;
    if (snap.mode) r.director.load(snap.mode);
    r.createdAt = Date.now() + 60000; // não some enquanto todos estão voltando
    for (const s of snap.clients ?? []) {
      const c = new Client(null, String(s.id), null);
      c.tokenHash = s.h >>> 0;
      c.name = clean(s.name, 20) || 'Ninja';
      c.profile = sanitizeProfile(s.profile);
      c.kills = s.kills | 0;
      c.deaths = s.deaths | 0;
      c.assists = s.assists | 0;
      c.joinedAt = Number(s.joinedAt) || 0;
      c.team = typeof s.team === 'string' ? clean(s.team, 8) || null : null;
      c.room = r;
      c.away = true;
      c.awaySince = r.time;
      r.clients.set(c.id, c);
      this.clients.set(c.id, c);
      this.byHash.set(c.tokenHash, c);
    }
    this.rooms.set(r.code, r);
    this.log(`sala ${r.code} continuada (${r.size} vagas)`);
    return r;
  }

  _hello(conn, m) {
    if (m.v !== PROTO) {
      conn.send({ t: 'error', code: 'proto', msg: 'Versão do jogo diferente do servidor: atualize a página' });
      return null;
    }
    // reconexão: mesma vaga, mesma sala
    let old = m.token && this.byToken.get(m.token);
    if (!old && m.token) {
      old = this.byHash.get(hashString(String(m.token)));
      if (old) {
        // vaga vinda do anfitrião anterior: este token passa a ser o dela
        this.byHash.delete(old.tokenHash);
        old.token = String(m.token);
        this.byToken.set(old.token, old);
      }
    }
    if (old && old.away && old.room) {
      const r = old.room;
      // o primeiro a voltar depois da troca vira o anfitrião desta sala (é quem roda o servidor)
      const newHost = !r.host || r.host.away;
      if (newHost) r.host = old;
      r.resume(old, conn);
      if (newHost) r.broadcast({ t: 'host', id: old.id });
      conn.send({ t: 'welcome', id: old.id, token: old.token, gen: GEN, resumed: true });
      return old;
    }
    const id = `${this.idPrefix}${(++this.seq).toString(36)}`;
    const token = `${id}.${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    const c = new Client(conn, id, token);
    c.profile = sanitizeProfile(m.profile);
    c.name = clean(m.name ?? c.profile.name, 20) || 'Ninja';
    c.gen = String(m.gen ?? '');
    this.clients.set(id, c);
    this.byToken.set(token, c);
    c.send({ t: 'welcome', id, token, gen: GEN });
    return c;
  }

  _message(c, m) {
    switch (m.t) {
      case 'ping':
        return c.send({ t: 'pong', c: m.c, s: Date.now() });
      case 'list':
        return c.send({ t: 'rooms', rooms: [...this.rooms.values()].filter((r) => r.isPublic).map((r) => r.info()) });
      case 'create': {
        if (c.room) c.room.remove(c);
        let code;
        do code = shortCode();
        while (this.rooms.has(code));
        const r = new Room(this, { code, name: m.name, password: m.password, rules: m.rules, isPublic: m.public, seed: m.seed ?? this.defaultSeed });
        this.rooms.set(code, r);
        r.add(c);
        this.log(`sala ${code} criada por ${c.name}`);
        return;
      }
      case 'join': {
        // já está nesta sala (reconectou e voltou para a vaga): não zera o placar
        if (c.room && m.code && c.room.code === String(m.code).toUpperCase() && !!m.spectate === c.spectator) return;
        if (m.spectate) return this._watch(c, m);
        if (c.room) c.room.remove(c);
        let r = null;
        if (m.code) {
          r = this.rooms.get(String(m.code).toUpperCase());
          if (!r) return c.send({ t: 'error', code: 'notfound', msg: 'Sala não encontrada' });
        } else {
          // partida rápida: a sala pública rápida com mais gente que ainda tem vaga
          r = [...this.rooms.values()].filter((x) => x.quick && !x.canJoin(c, '')).sort((a, b) => b.size - a.size)[0];
          if (!r) {
            let code;
            do code = shortCode();
            while (this.rooms.has(code));
            r = new Room(this, { code, name: 'Partida rápida', rules: { duration: 10 }, quick: true, seed: this.defaultSeed });
            this.rooms.set(code, r);
          }
        }
        const why = r.canJoin(c, m.password ?? '');
        if (why) return c.send({ t: 'error', code: why, msg: why === 'full' ? 'Sala cheia' : 'Senha errada' });
        r.add(c);
        this.log(`${c.name} entrou na sala ${r.code} (${r.size})`);
        return;
      }
      case 'leave':
        if (c.room) c.room.remove(c);
        return;
      default:
        if (c.room) c.room.message(c, m);
    }
  }

  // entrar só para assistir: por código (regra 'link' ou 'public') ou a pública com mais gente
  _watch(c, m) {
    if (c.room) c.room.remove(c);
    let r = null;
    if (m.code) {
      r = this.rooms.get(String(m.code).toUpperCase());
      if (!r) return c.send({ t: 'error', code: 'notfound', msg: 'Sala não encontrada' });
    } else {
      r = [...this.rooms.values()].filter((x) => x.size > 0 && !x.canWatch(c, '', false)).sort((a, b) => b.size - a.size)[0];
      if (!r) return c.send({ t: 'error', code: 'notfound', msg: 'Nenhuma partida aberta para assistir' });
    }
    const why = r.canWatch(c, m.password ?? '', !!m.code);
    if (why) {
      const msg = { nowatch: 'Esta sala não aceita espectadores', watchfull: 'Limite de espectadores atingido', password: 'Senha errada' }[why];
      return c.send({ t: 'error', code: why, msg });
    }
    r.addSpectator(c);
    this.log(`${c.name} assiste a sala ${r.code} (${r.spectators.size} espectador(es))`);
  }
}
