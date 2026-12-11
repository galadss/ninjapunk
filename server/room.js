// Salas do multiplayer, sem depender do transporte: cada conexão é um objeto { send(obj), close() }
// entregue por um adaptador (server/node.js usa o pacote ws; o deploy no Vercel terá outro).
// O servidor guarda o último estado de cada jogador, junta as mensagens num tick de 20 Hz,
// confere o básico (velocidade, distância de acerto, ritmo), cuida do placar, do ciclo da partida,
// do anfitrião, da vaga reservada para quem caiu e das caixas de suprimento.
import { CONFIG } from '../src/config.js';
import { World } from '../src/world/terrain/world.js';
import { SupplyDirector } from '../src/game/supply.js';
import { hashString } from '../src/core/prng.js';
import { sanitizeProfile } from '../src/game/stats.js';
import { COUNTDOWN, PHASE, RESULTS, sanitizeRules } from '../src/game/matchRules.js';
import { MAX_PLAYERS, PROTO, RECONNECT_GRACE, TICK_HZ, shortCode, unpackState, worldGen } from '../src/net/protocol.js';

const GEN = worldGen(CONFIG);
const MAX_SPEED = 140; // m/s: acima disso entre dois estados é teletransporte (renascer é liberado)
const HIT_RANGE = 260; // m: dano vindo de alguém mais longe que isso é recusado
const MAX_DMG = 400; // por mensagem
const MSG_RATE = 90; // mensagens por segundo por conexão (o resto é descartado)
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);

class Client {
  constructor(conn, id, token) {
    this.conn = conn;
    this.id = id;
    this.token = token;
    this.name = 'Ninja';
    this.profile = sanitizeProfile(null);
    this.room = null;
    this.state = null; // último estado desempacotado
    this.pending = []; // mensagens s desde o último tick
    this.kills = 0;
    this.deaths = 0;
    this.joinedAt = 0;
    this.away = false;
    this.awaySince = 0;
    this.lastS = 0;
    this.respawnOk = 0; // até quando um salto grande de posição é aceito (renasceu)
    this.hurtBudget = 0;
    this.rate = { t: 0, n: 0 };
    this.flags = 0; // checagens que falharam (só registro)
  }
  send(o) {
    if (!this.away) this.conn?.send(o);
  }
  get pub() {
    return { id: this.id, name: this.name, profile: this.profile, kills: this.kills, deaths: this.deaths, away: this.away };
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
    this.host = null;
    this.phase = PHASE.warmup;
    this.phaseT = 0;
    this.time = 0;
    this.world = null;
    this.supply = null;
    this.createdAt = Date.now();
  }

  get size() {
    return this.clients.size;
  }

  info() {
    return { code: this.code, name: this.name, players: this.size, max: this.rules.maxPlayers, mode: this.rules.mode, locked: !!this.password, phase: this.phase, quick: this.quick };
  }

  timeLeft() {
    if (this.phase === PHASE.countdown) return Math.max(0, COUNTDOWN - this.phaseT);
    if (this.phase === PHASE.results) return Math.max(0, RESULTS - this.phaseT);
    if (this.phase === PHASE.match && this.rules.duration > 0) return Math.max(0, this.rules.duration * 60 - this.phaseT);
    return null;
  }

  describe() {
    const seedParam = this.seedName;
    return { ...this.info(), seed: seedParam, gen: GEN, scale: CONFIG.worldScale, street: CONFIG.streetScale, gap: CONFIG.gapScale, rules: this.rules, host: this.host?.id ?? null, timeLeft: this.timeLeft() };
  }

  scores() {
    return [...this.clients.values()].map((c) => [c.id, c.kills, c.deaths]).sort((a, b) => b[1] - a[1] || a[2] - b[2]);
  }

  broadcast(o, except = null) {
    for (const c of this.clients.values()) if (c !== except) c.send(o);
  }

  canJoin(c, password) {
    if (this.size >= Math.min(MAX_PLAYERS, this.rules.maxPlayers)) return 'full';
    if (this.password && password !== this.password) return 'password';
    return null;
  }

  add(c) {
    this.world ??= new World(this.seed);
    this.supply ??= new SupplyDirector(this.world, this.seed, { scale: CONFIG.worldScale });
    c.room = this;
    c.kills = 0;
    c.deaths = 0;
    c.state = null;
    c.pending = [];
    c.joinedAt = this.time;
    c.respawnOk = this.time + 5;
    this.clients.set(c.id, c);
    this.host ??= c;
    c.send({
      t: 'joined',
      room: this.describe(),
      you: c.id,
      players: [...this.clients.values()].filter((o) => o !== c).map((o) => o.pub),
      boxes: [...this.supply.boxes.values()],
      scores: this.scores(),
    });
    this.broadcast({ t: 'player+', p: c.pub }, c);
    this._autoStart();
  }

  remove(c, reason = 'left') {
    if (!this.clients.delete(c.id)) return;
    c.room = null;
    this.broadcast({ t: 'player-', id: c.id, reason });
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
      resumed: true,
    });
    this.broadcast({ t: 'away', id: c.id, on: false }, c);
  }

  // ---------- mensagens do jogo ----------
  message(c, m) {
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
        this.broadcast({ t: 'hurt', id: c.id, by: src?.id ?? null, dmg: Math.round(dmg), crit: !!m.crit, kind: clean(m.kind, 8), parried: !!m.parried, blocked: !!m.blocked, broke: !!m.broke }, c);
        return;
      }
      case 'kill': {
        const src = m.by && m.by !== c.id ? this.clients.get(m.by) : null;
        const counts = this.phase === PHASE.match || (this.quick && this.phase !== PHASE.results);
        if (counts) {
          c.deaths++;
          if (src) src.kills++;
        }
        c.respawnOk = this.time + 8;
        const score = this.scores();
        this.broadcast({ t: 'kill', id: c.id, by: src?.id ?? null, score });
        if (c.state) {
          this.supply.dropLoot(c.state.x, c.state.z);
          this._supplyFlush();
        }
        if (counts && this.rules.scoreLimit > 0 && src && src.kills >= this.rules.scoreLimit) this._setPhase(PHASE.results);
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
          this.rules = sanitizeRules({ ...this.rules, ...m.rules });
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
    this.time += dt;
    this.phaseT += dt;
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
    if (any) this.broadcast({ t: 'snap', p });
    // caixas: só jogadores vivos e conectados ativam células
    const pos = [];
    for (const c of this.clients.values()) if (c.state && !c.away) pos.push({ x: c.state.x, z: c.state.z });
    const ev = this.supply ? this.supply.update(dt, pos) : [];
    if (ev.length) this.broadcast({ t: 'supply', ev: ev.map(slimEvent) });
    this._phaseTick();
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
    if (Math.floor(this.time / 5) !== Math.floor((this.time - 1 / TICK_HZ) / 5)) this.broadcast({ t: 'match', state: this.phase, timeLeft: this.timeLeft(), scores: this.scores() });
  }

  _setPhase(ph) {
    this.phase = ph;
    this.phaseT = 0;
    const msg = { t: 'match', state: ph, timeLeft: this.timeLeft(), scores: this.scores() };
    if (ph === PHASE.match) for (const c of this.clients.values()) c.kills = c.deaths = 0;
    if (ph === PHASE.results) {
      const best = this.scores()[0];
      msg.winner = best ? best[0] : null;
    }
    msg.scores = this.scores();
    this.broadcast(msg);
  }
}

const slimEvent = (e) => ({ type: e.type, by: e.by ?? undefined, box: { id: e.box.id, kind: e.box.kind, x: Math.round(e.box.x * 100) / 100, z: Math.round(e.box.z * 100) / 100, fall: e.box.fall, ttl: e.box.ttl } });

// ---------- servidor (todas as salas) ----------
export class GameServer {
  constructor(opts = {}) {
    this.rooms = new Map();
    this.clients = new Map(); // id -> Client
    this.byToken = new Map();
    this.seq = 0;
    this.log = opts.log ?? (() => {});
    this.defaultSeed = opts.seed ?? 'ninjapunk';
    this.timer = null;
  }

  start() {
    const dt = 1 / TICK_HZ;
    this.timer = setInterval(() => this.tick(dt), 1000 * dt);
    return this;
  }

  stop() {
    clearInterval(this.timer);
  }

  tick(dt) {
    for (const r of this.rooms.values()) {
      r.tick(dt);
      if (r.size === 0 && Date.now() - r.createdAt > 5000) this.rooms.delete(r.code);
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
  }

  _hello(conn, m) {
    if (m.v !== PROTO) {
      conn.send({ t: 'error', code: 'proto', msg: 'Versão do jogo diferente do servidor: atualize a página' });
      return null;
    }
    // reconexão: mesma vaga, mesma sala
    const old = m.token && this.byToken.get(m.token);
    if (old && old.away && old.room) {
      old.room.resume(old, conn);
      conn.send({ t: 'welcome', id: old.id, token: old.token, gen: GEN, resumed: true });
      return old;
    }
    const id = `p${(++this.seq).toString(36)}`;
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
}
