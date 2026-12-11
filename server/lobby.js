// Lobby do multiplayer (roda no Vercel em /api/lobby e no servidor Node local).
// As partidas rodam no PC de quem criou a sala; aqui só fica:
//   - a lista de salas (código, nome, senha, regras, quem hospeda) com batimento do anfitrião;
//   - a sinalização WebRTC (oferta/resposta/candidatos) entre jogador e anfitrião;
//   - a ponte (relay) quando a conexão direta não passa pela rede de alguém;
//   - a troca de anfitrião: se ele sai, o primeiro da fila de sucessão reivindica a sala.
// Sem REDIS_URL tudo fica na memória da instância; com Redis (Upstash) a lista fica num hash e as
// mensagens entre instâncias passam por pub/sub.
import { shortCode } from '../src/net/protocol.js';

const STALE = 15000; // ms sem batimento: o anfitrião sumiu
const GONE_KEEP = 45000; // ms que a sala fica esperando um sucessor depois que o anfitrião some
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const ID_RE = /^[a-z0-9]{8,32}$/i;
const MSG_RATE = 120; // mensagens por segundo por conexão (relay a 20 Hz cabe folgado)

// ---------- armazenamento e barramento ----------
class MemoryStore {
  constructor() {
    this.rooms = new Map();
  }
  async get(code) {
    return this.rooms.get(code) ?? null;
  }
  async set(code, r) {
    this.rooms.set(code, r);
  }
  async del(code) {
    this.rooms.delete(code);
  }
  async all() {
    return [...this.rooms.values()];
  }
}

class MemoryBus {
  async publish() {
    return false; // ninguém em outra instância
  }
  async subscribe() {}
  async unsubscribe() {}
}

class RedisStore {
  constructor(cmd) {
    this.cmd = cmd;
  }
  async get(code) {
    const v = await this.cmd.hGet('np:rooms', code);
    return v ? JSON.parse(v) : null;
  }
  async set(code, r) {
    await this.cmd.hSet('np:rooms', code, JSON.stringify(r));
  }
  async del(code) {
    await this.cmd.hDel('np:rooms', code);
  }
  async all() {
    const h = await this.cmd.hGetAll('np:rooms');
    return Object.values(h).map((v) => JSON.parse(v));
  }
}

class RedisBus {
  constructor(cmd, sub) {
    this.cmd = cmd;
    this.sub = sub;
  }
  async publish(peer, msg) {
    return (await this.cmd.publish(`np:p:${peer}`, JSON.stringify(msg))) > 0;
  }
  async subscribe(peer, fn) {
    await this.sub.subscribe(`np:p:${peer}`, (raw) => {
      try {
        fn(JSON.parse(raw));
      } catch {
        /* mensagem quebrada */
      }
    });
  }
  async unsubscribe(peer) {
    await this.sub.unsubscribe(`np:p:${peer}`);
  }
}

async function redisBackend(url, log) {
  try {
    const { createClient } = await import('redis');
    const cmd = createClient({ url });
    cmd.on('error', (e) => log(`redis: ${e.message}`));
    await cmd.connect();
    const sub = cmd.duplicate();
    sub.on('error', (e) => log(`redis sub: ${e.message}`));
    await sub.connect();
    log('lobby usando Redis');
    return { store: new RedisStore(cmd), bus: new RedisBus(cmd, sub) };
  } catch (e) {
    log(`lobby sem Redis (${e.message}): usando memória`);
    return null;
  }
}

// ---------- o lobby ----------
export class LobbyHub {
  constructor({ log = () => {}, redisUrl = process.env.REDIS_URL || process.env.KV_URL || '' } = {}) {
    this.log = log;
    this.peers = new Map(); // id -> conn local
    this.store = new MemoryStore();
    this.bus = new MemoryBus();
    this.ready = redisUrl
      ? redisBackend(redisUrl, log).then((b) => {
          if (b) Object.assign(this, b);
        })
      : Promise.resolve();
  }

  stats() {
    return { peers: this.peers.size };
  }

  // entrega a um peer (nesta instância ou em outra)
  async deliver(to, msg) {
    const local = this.peers.get(to);
    if (local) {
      local.send(msg);
      return true;
    }
    return this.bus.publish(to, msg);
  }

  // nova conexão: { send(obj), close() } -> { message(raw), close() }
  connect(conn) {
    let id = null;
    const rate = { t: 0, n: 0 };
    const hosting = new Set(); // códigos que esta conexão hospeda
    const reply = (m, o) => conn.send({ ...o, rid: m.rid });
    const fail = (m, code, msg) => reply(m, { t: 'error', code, msg });

    const handle = async (m) => {
      if (!id) {
        if (m.t !== 'hello' || !ID_RE.test(String(m.id))) return fail(m, 'hello', 'Mande hello primeiro');
        id = String(m.id);
        await this.ready;
        const prev = this.peers.get(id);
        if (prev && prev !== conn) prev.close();
        this.peers.set(id, conn);
        await this.bus.subscribe(id, (msg) => conn.send(msg));
        return reply(m, { t: 'welcome', id });
      }
      switch (m.t) {
        case 'ping':
          return reply(m, { t: 'pong', c: m.c });
        case 'list': {
          const now = Date.now();
          const rooms = (await this._live(now)).filter((r) => r.isPublic && !r.goneAt).map(pub);
          return reply(m, { t: 'rooms', rooms });
        }
        case 'host': {
          // nova sala, ou o mesmo anfitrião voltando, ou um sucessor reivindicando com a chave
          const key = clean(m.key, 64);
          if (key.length < 12) return fail(m, 'key', 'Chave inválida');
          let code = m.code ? clean(m.code, 8).toUpperCase() : null;
          const now = Date.now();
          if (code) {
            const cur = await this.store.get(code);
            if (cur && cur.key !== key) return fail(m, 'taken', 'Código já em uso');
            // sucessor só assume se o anfitrião atual sumiu de verdade
            if (cur && cur.host !== id && !cur.goneAt && now - cur.beat < STALE) return fail(m, 'taken', 'A sala já tem anfitrião');
          } else {
            do code = shortCode();
            while (await this.store.get(code));
          }
          const r = { code, key, host: id, beat: now, goneAt: 0, password: clean(m.password, 32), ...roomInfo(m.info) };
          await this.store.set(code, r);
          hosting.add(code);
          this.log(`sala ${code} hospedada por ${id}${m.claim ? ' (sucessor)' : ''}`);
          return reply(m, { t: 'hosted', code });
        }
        case 'beat': {
          const code = clean(m.code, 8).toUpperCase();
          const r = await this.store.get(code);
          if (!r || r.key !== m.key) return fail(m, 'notfound', 'Sala não encontrada');
          if (r.host !== id) return reply(m, { t: 'error', code: 'demoted', msg: 'Outro jogador assumiu a sala' });
          Object.assign(r, roomInfo(m.info), { beat: Date.now(), goneAt: 0 });
          await this.store.set(code, r);
          hosting.add(code);
          return m.rid ? reply(m, { t: 'ok' }) : undefined;
        }
        case 'unhost': {
          const code = clean(m.code, 8).toUpperCase();
          const r = await this.store.get(code);
          if (r && r.key === m.key && r.host === id) await this.store.del(code);
          hosting.delete(code);
          return m.rid ? reply(m, { t: 'ok' }) : undefined;
        }
        case 'find': {
          const code = clean(m.code, 8).toUpperCase();
          const r = await this.store.get(code);
          const now = Date.now();
          if (!r || (r.goneAt && now - r.goneAt > GONE_KEEP)) return fail(m, 'notfound', 'Sala não encontrada');
          if (r.password && m.password !== r.password && !m.member) return fail(m, 'password', 'Senha errada');
          const gone = !!r.goneAt || now - r.beat > STALE;
          return reply(m, { t: 'found', code, host: r.host, gone, info: pub(r) });
        }
        case 'quick': {
          // sala rápida com mais gente que ainda tem vaga
          const now = Date.now();
          const r = (await this._live(now)).filter((x) => x.quick && !x.goneAt && now - x.beat < STALE && x.players < x.max && !x.password).sort((a, b) => b.players - a.players)[0];
          return reply(m, r ? { t: 'found', code: r.code, host: r.host, gone: false, info: pub(r) } : { t: 'found', none: true });
        }
        case 'watch': {
          // assistir sem código: só salas que o anfitrião abriu como públicas para espectadores
          const now = Date.now();
          const r = (await this._live(now)).filter((x) => x.watch === 'public' && !x.goneAt && now - x.beat < STALE && x.players > 0 && (x.specs ?? 0) < (x.maxSpecs ?? 8) && !x.password).sort((a, b) => b.players - a.players)[0];
          return reply(m, r ? { t: 'found', code: r.code, host: r.host, gone: false, info: pub(r) } : { t: 'found', none: true });
        }
        case 'signal':
        case 'relay': {
          const to = String(m.to ?? '');
          if (!ID_RE.test(to)) return;
          const ok = await this.deliver(to, { t: m.t, from: id, data: m.data });
          if (!ok && m.t === 'relay') conn.send({ t: 'relay', from: to, data: { op: 'close' } });
          return;
        }
      }
    };

    return {
      message: (raw) => {
        let m;
        try {
          m = typeof raw === 'string' ? JSON.parse(raw) : raw;
        } catch {
          return;
        }
        if (!m || typeof m.t !== 'string') return;
        const now = Date.now();
        if (now - rate.t > 1000) {
          rate.t = now;
          rate.n = 0;
        }
        if (++rate.n > MSG_RATE) return;
        handle(m).catch((e) => {
          this.log(`lobby: ${e.message}`);
          fail(m, 'server', 'Erro no lobby');
        });
      },
      close: async () => {
        if (!id || this.peers.get(id) !== conn) return;
        this.peers.delete(id);
        await this.bus.unsubscribe(id).catch(() => {});
        // o anfitrião caiu: a sala espera um sucessor (ou o próprio anfitrião voltar)
        for (const code of hosting) {
          const r = await this.store.get(code).catch(() => null);
          if (r && r.host === id && !r.goneAt) {
            r.goneAt = Date.now();
            await this.store.set(code, r).catch(() => {});
          }
        }
      },
    };
  }

  // salas vivas (limpa as abandonadas)
  async _live(now) {
    const out = [];
    for (const r of await this.store.all()) {
      const dead = r.goneAt ? now - r.goneAt > GONE_KEEP : now - r.beat > STALE + GONE_KEEP;
      if (dead) await this.store.del(r.code);
      else out.push(r);
    }
    return out;
  }
}

function roomInfo(i = {}) {
  return {
    name: clean(i.name, 32) || 'Sala',
    players: Math.max(0, Math.min(64, i.players | 0)),
    max: Math.max(2, Math.min(16, i.max | 0 || 16)),
    mode: clean(i.mode, 16) || 'deathmatch',
    phase: clean(i.phase, 12) || 'warmup',
    quick: !!i.quick,
    isPublic: i.isPublic !== false,
    seed: clean(i.seed, 32),
    watch: ['off', 'link', 'public'].includes(i.watch) ? i.watch : 'link', // quem pode assistir
    specs: Math.max(0, Math.min(64, i.specs | 0)),
    maxSpecs: Math.max(0, Math.min(16, Number.isFinite(Number(i.maxSpecs)) ? i.maxSpecs | 0 : 8)),
  };
}

// o que a lista mostra (sem chave nem senha)
const pub = (r) => ({ code: r.code, name: r.name, players: r.players, max: r.max, mode: r.mode, locked: !!r.password, phase: r.phase, quick: r.quick, seed: r.seed, watch: r.watch ?? 'link', specs: r.specs ?? 0, maxSpecs: r.maxSpecs ?? 8 });

// liga um WebSocketServer (pacote ws) ao lobby
export function attachLobby(wss, hub) {
  wss.on('connection', (ws) => {
    const conn = {
      send: (o) => ws.readyState === 1 && ws.send(JSON.stringify(o)),
      close: () => ws.close(),
    };
    const h = hub.connect(conn);
    ws.on('message', (data) => h.message(data.toString()));
    ws.on('close', () => h.close());
    ws.on('error', () => {});
  });
  return wss;
}
