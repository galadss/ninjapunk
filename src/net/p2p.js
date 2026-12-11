// Multiplayer hospedado no PC de quem cria a sala.
// - O lobby (Vercel /api/lobby, ou o servidor local) só lista salas, troca a sinalização WebRTC e
//   faz a ponte quando a conexão direta não passa.
// - O anfitrião roda o mesmo GameServer do servidor Node dentro da página; ele mesmo entra pela
//   conexão em memória (Loopback) e os outros por RTCDataChannel (ou pela ponte do lobby).
// - Para o NetClient tudo parece um WebSocket: OnlineSession.dial() devolve um "soquete" com
//   readyState/send/close/onopen/onmessage/onclose.
// - A cada 2 s o anfitrião manda a todos um retrato da sala (mig). Se ele sair, o primeiro da fila
//   de sucessão reivindica a sala no lobby, restaura o retrato e vira o novo anfitrião; os demais
//   reconectam com o mesmo token e voltam para a própria vaga (placar e relógio mantidos).
import { GameServer } from '../../server/room.js';
import { DEFAULT_PORT } from './protocol.js';

const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }, { urls: 'stun:stun.cloudflare.com:3478' }];
const DIRECT_TIMEOUT = 8000; // ms tentando a conexão direta antes de usar a ponte
const RELAY_IDLE = 20000; // ms sem mensagem de quem está pela ponte: caiu
const PEER_KEY = 'ninjapunk.peer';

const rand = (n) => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return [...a].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function lobbyUrl(params = new URLSearchParams(location.search)) {
  const l = params.get('lobby');
  if (l) return l;
  const s = params.get('server');
  if (s) return /^wss?:\/\//.test(s) ? s.replace(/\/api\/ws$|\/ws$/, '/api/lobby') : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${s}/api/lobby`;
  if (globalThis.__NP_LOBBY) return globalThis.__NP_LOBBY; // app Electron
  if (import.meta.env?.VITE_NP_LOBBY) return import.meta.env.VITE_NP_LOBBY;
  const wsProto = location.protocol === 'https:' ? 'wss' : 'ws';
  const port = location.port && location.port !== String(DEFAULT_PORT) && import.meta.env?.DEV ? DEFAULT_PORT : location.port;
  return `${wsProto}://${location.hostname}${port ? `:${port}` : ''}/api/lobby`;
}

function peerId() {
  try {
    let id = sessionStorage.getItem(PEER_KEY);
    if (!id) sessionStorage.setItem(PEER_KEY, (id = rand(20)));
    return id;
  } catch {
    return rand(20);
  }
}

// ---------- conexão com o lobby ----------
export class LobbyClient {
  constructor(url, id = peerId()) {
    this.url = url;
    this.id = id;
    this.ws = null;
    this.open = false;
    this.closed = false;
    this.rid = 0;
    this.waiting = new Map();
    this.handlers = new Map();
    this.queue = [];
    this.retry = 0;
    this._ready = null;
  }

  on(t, fn) {
    if (!this.handlers.has(t)) this.handlers.set(t, new Set());
    this.handlers.get(t).add(fn);
    return () => this.handlers.get(t)?.delete(fn);
  }

  _emit(t, m) {
    for (const fn of [...(this.handlers.get(t) ?? [])]) fn(m);
  }

  // resolve no primeiro welcome; depois reconecta sozinho
  connect() {
    if (this._ready) return this._ready;
    this._ready = new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error('O lobby não respondeu.')), 8000);
      const off = this.on('welcome', () => {
        clearTimeout(t);
        off();
        ok(this);
      });
      this._dial();
    });
    return this._ready;
  }

  _dial() {
    if (this.closed) return;
    let ws;
    try {
      ws = new WebSocket(this.url);
    } catch {
      return this._later();
    }
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', id: this.id }));
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === 'welcome') {
        this.open = true;
        this.retry = 0;
        for (const q of this.queue.splice(0)) ws.send(q);
        clearInterval(this._pingT);
        this._pingT = setInterval(() => this.send({ t: 'ping' }), 20000);
      }
      const w = m.rid != null && this.waiting.get(m.rid);
      if (w) {
        this.waiting.delete(m.rid);
        clearTimeout(w.t);
        if (m.t === 'error') w.fail(Object.assign(new Error(m.msg ?? m.code), { code: m.code }));
        else w.ok(m);
      }
      this._emit(m.t, m);
    };
    ws.onclose = () => {
      const was = this.open;
      this.open = false;
      clearInterval(this._pingT);
      if (was) this._emit('down', {});
      this._later();
    };
    ws.onerror = () => {};
  }

  _later() {
    if (this.closed) return;
    setTimeout(() => this._dial(), Math.min(5000, 300 * 2 ** this.retry++));
  }

  send(o) {
    const s = JSON.stringify(o);
    if (this.open && this.ws?.readyState === 1) this.ws.send(s);
    else if (this.queue.length < 50) this.queue.push(s);
  }

  request(o, timeout = 7000) {
    const rid = ++this.rid;
    return new Promise((ok, fail) => {
      const t = setTimeout(() => {
        this.waiting.delete(rid);
        fail(new Error('O lobby não respondeu.'));
      }, timeout);
      this.waiting.set(rid, { ok, fail, t });
      this.send({ ...o, rid });
    });
  }

  close() {
    this.closed = true;
    clearInterval(this._pingT);
    this.ws?.close();
  }
}

// ---------- "soquetes" com cara de WebSocket ----------
class VSocket {
  constructor() {
    this.readyState = 0;
    this.onopen = this.onmessage = this.onclose = this.onerror = null;
    this.mode = '';
  }
  _open() {
    if (this.readyState !== 0) return;
    this.readyState = 1;
    this.onopen?.({});
  }
  _msg(data) {
    if (this.readyState === 1) this.onmessage?.({ data });
  }
  _close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this._cleanup?.();
    this.onclose?.({});
  }
  send() {}
  close() {
    this._close();
  }
}

// o anfitrião joga no próprio servidor sem rede
class Loopback extends VSocket {
  constructor(game) {
    super();
    this.mode = 'local';
    this.h = game.connect({
      send: (o) => {
        const s = JSON.stringify(o);
        queueMicrotask(() => this._msg(s));
      },
      close: () => queueMicrotask(() => this._close()),
    });
    this._cleanup = () => this.h.close();
    setTimeout(() => this._open());
  }
  send(s) {
    if (this.readyState === 1) queueMicrotask(() => this.h.message(s));
  }
}

// jogador -> anfitrião: WebRTC direto; se não abrir em 8 s, ponte pelo lobby
class PeerSocket extends VSocket {
  constructor(lobby, host, force = '') {
    super();
    this.lobby = lobby;
    this.host = host;
    this.offs = [];
    this.pc = null;
    this.dc = null;
    this._cleanup = () => this._teardown(true);
    if (force === 'relay') this._relay();
    else this._direct(force !== 'direct');
  }

  _direct(canRelay) {
    const pc = (this.pc = new RTCPeerConnection({ iceServers: ICE }));
    const dc = (this.dc = pc.createDataChannel('np', { ordered: true }));
    let chain = Promise.resolve();
    const fallback = () => {
      if (this.readyState !== 0 || this.mode) return;
      this._closePc();
      if (canRelay) this._relay();
      else this._close();
    };
    const timer = setTimeout(fallback, DIRECT_TIMEOUT);
    this.offs.push(() => clearTimeout(timer));
    pc.onicecandidate = (e) => e.candidate && this.lobby.send({ t: 'signal', to: this.host, data: { ice: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate } });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        if (this.mode === 'p2p') this._close();
        else fallback();
      }
    };
    dc.onopen = () => {
      clearTimeout(timer);
      this.mode = 'p2p';
      this._open();
    };
    dc.onmessage = (e) => this._msg(e.data);
    dc.onclose = () => this.mode === 'p2p' && this._close();
    this.offs.push(
      this.lobby.on('signal', (m) => {
        if (m.from !== this.host || this.pc !== pc) return;
        const d = m.data ?? {};
        chain = chain
          .then(async () => {
            if (d.sdp) await pc.setRemoteDescription(d.sdp);
            else if (d.ice) await pc.addIceCandidate(d.ice);
          })
          .catch(() => {});
      }),
    );
    chain = chain
      .then(async () => {
        await pc.setLocalDescription(await pc.createOffer());
        this.lobby.send({ t: 'signal', to: this.host, data: { sdp: pc.localDescription.toJSON ? pc.localDescription.toJSON() : pc.localDescription } });
      })
      .catch(fallback);
  }

  _relay() {
    this.mode = 'relay';
    this.offs.push(
      this.lobby.on('relay', (m) => {
        if (m.from !== this.host) return;
        const d = m.data ?? {};
        if (d.op === 'close') this._close();
        else if (typeof d.m === 'string') this._msg(d.m);
      }),
      this.lobby.on('down', () => this._close()),
    );
    this.lobby.send({ t: 'relay', to: this.host, data: { op: 'open' } });
    setTimeout(() => this._open());
  }

  send(s) {
    if (this.readyState !== 1) return;
    if (this.mode === 'p2p') {
      if (this.dc?.readyState === 'open') this.dc.send(s);
    } else if (this.mode === 'relay') this.lobby.send({ t: 'relay', to: this.host, data: { m: s } });
  }

  _closePc() {
    try {
      this.dc?.close();
      this.pc?.close();
    } catch {
      /* já fechado */
    }
    this.pc = this.dc = null;
  }

  _teardown(notify) {
    if (notify && this.mode === 'relay') this.lobby.send({ t: 'relay', to: this.host, data: { op: 'close' } });
    for (const off of this.offs.splice(0)) off();
    this._closePc();
  }
}

// soquete que só sabe para onde ligar depois de perguntar ao lobby (e talvez virar anfitrião)
class LateSocket extends VSocket {
  constructor(make) {
    super();
    this.inner = null;
    this._cleanup = () => this.inner?.close();
    make(this)
      .then((s) => {
        if (this.readyState === 3) return s.close();
        this.inner = s;
        s.onopen = () => {
          this.mode = s.mode;
          this._open();
        };
        s.onmessage = (e) => this._msg(e.data);
        s.onclose = () => this._close();
      })
      .catch(() => this._close());
  }
  send(s) {
    this.inner?.send(s);
  }
}

// ---------- anfitrião ----------
class HostSession {
  constructor(session, { code, key, password, opts, snap }) {
    this.session = session;
    this.lobby = session.lobby;
    this.code = code;
    this.key = key;
    this.password = password ?? '';
    this.game = new GameServer({ idPrefix: `${rand(3)}`, log: (s) => console.info(`[anfitrião] ${s}`) }).start();
    this.room = snap ? this.game.restore(snap) : this.game.openRoom(code, opts);
    this.peers = new Map(); // peerId -> { pc, dc, h, chain }
    this.relays = new Map(); // peerId -> { h, last }
    this.offs = [
      this.lobby.on('signal', (m) => this._signal(m)),
      this.lobby.on('relay', (m) => this._relay(m)),
      // o lobby do Vercel reconecta a cada poucos minutos: registra a sala de novo
      this.lobby.on('welcome', () => this._register()),
    ];
    this.beatT = setInterval(() => this._beat(), 4000);
    this.migT = setInterval(() => this._mig(), 2000);
    this.stopped = false;
  }

  info() {
    const r = this.room;
    return { name: r.name, players: [...r.clients.values()].filter((c) => !c.away).length, max: r.rules.maxPlayers, mode: r.rules.mode, phase: r.phase, quick: r.quick, isPublic: r.isPublic, seed: r.seedName, watch: r.rules.spectators, specs: r.spectators.size, maxSpecs: r.rules.maxSpectators };
  }

  _register() {
    if (this.stopped) return;
    this.lobby.request({ t: 'host', code: this.code, key: this.key, password: this.password, info: this.info() }).catch((e) => e.code === 'taken' && this.session._demoted());
  }

  _beat() {
    const now = performance.now();
    for (const [id, r] of this.relays) if (now - r.last > RELAY_IDLE) this._dropRelay(id);
    this.lobby.request({ t: 'beat', code: this.code, key: this.key, info: this.info() }).catch((e) => {
      if (e.code === 'demoted') this.session._demoted();
      else if (e.code === 'notfound') this._register();
    });
  }

  // retrato para os outros; a fila de sucessão não inclui quem roda o servidor (este PC)
  _mig() {
    const r = this.room;
    const me = this.session.client?.id;
    const others = [...r.clients.values()].filter((c) => c.id !== me && !c.away);
    if (!others.length) return;
    const succ = others.sort((a, b) => a.joinedAt - b.joinedAt).map((c) => c.id);
    const msg = { t: 'mig', snap: r.snapshot(), succ, key: this.key };
    for (const c of others) c.send(msg);
  }

  _conn(send, close) {
    return this.game.connect({ send, close });
  }

  _signal(m) {
    const d = m.data ?? {};
    let p = this.peers.get(m.from);
    if (d.sdp?.type === 'offer') {
      if (p) this._dropPeer(m.from);
      const pc = new RTCPeerConnection({ iceServers: ICE });
      p = { pc, dc: null, h: null, chain: Promise.resolve() };
      this.peers.set(m.from, p);
      pc.onicecandidate = (e) => e.candidate && this.lobby.send({ t: 'signal', to: m.from, data: { ice: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate } });
      pc.onconnectionstatechange = () => (pc.connectionState === 'failed' || pc.connectionState === 'closed') && this._dropPeer(m.from, pc);
      pc.ondatachannel = (e) => {
        const dc = (p.dc = e.channel);
        const open = () => {
          p.h = this._conn(
            (o) => dc.readyState === 'open' && dc.send(JSON.stringify(o)),
            () => this._dropPeer(m.from, pc),
          );
        };
        if (dc.readyState === 'open') open();
        else dc.onopen = open;
        dc.onmessage = (ev) => p.h?.message(ev.data);
        dc.onclose = () => this._dropPeer(m.from, pc);
      };
      p.chain = p.chain
        .then(async () => {
          await pc.setRemoteDescription(d.sdp);
          await pc.setLocalDescription(await pc.createAnswer());
          this.lobby.send({ t: 'signal', to: m.from, data: { sdp: pc.localDescription.toJSON ? pc.localDescription.toJSON() : pc.localDescription } });
        })
        .catch(() => this._dropPeer(m.from, pc));
    } else if (d.ice && p) {
      p.chain = p.chain.then(() => p.pc.addIceCandidate(d.ice)).catch(() => {});
    }
  }

  _dropPeer(id, pc = null) {
    const p = this.peers.get(id);
    if (!p || (pc && p.pc !== pc)) return;
    this.peers.delete(id);
    const h = p.h;
    p.h = null;
    h?.close();
    try {
      p.dc?.close();
      p.pc.close();
    } catch {
      /* já fechado */
    }
  }

  _relay(m) {
    const d = m.data ?? {};
    const id = m.from;
    let r = this.relays.get(id);
    if (d.op === 'open') {
      if (r) this._dropRelay(id, false);
      r = { h: null, last: performance.now() };
      r.h = this._conn(
        (o) => this.lobby.send({ t: 'relay', to: id, data: { m: JSON.stringify(o) } }),
        () => this._dropRelay(id),
      );
      this.relays.set(id, r);
    } else if (d.op === 'close') this._dropRelay(id, false);
    else if (r && typeof d.m === 'string') {
      r.last = performance.now();
      r.h.message(d.m);
    }
  }

  _dropRelay(id, notify = true) {
    const r = this.relays.get(id);
    if (!r) return;
    this.relays.delete(id);
    r.h.close();
    if (notify) this.lobby.send({ t: 'relay', to: id, data: { op: 'close' } });
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.beatT);
    clearInterval(this.migT);
    for (const off of this.offs) off();
    for (const id of [...this.peers.keys()]) this._dropPeer(id);
    for (const id of [...this.relays.keys()]) this._dropRelay(id);
    this.game.stop();
    for (const c of this.room.clients.values()) c.conn?.close();
  }
}

// ---------- sessão online (o que o main.js usa) ----------
export class OnlineSession {
  constructor({ url = lobbyUrl(), force = new URLSearchParams(location.search).get('p2p') ?? '' } = {}) {
    this.lobby = new LobbyClient(url);
    this.force = force; // 'relay' força a ponte; 'direct' nunca usa a ponte (testes)
    this.role = null; // 'host' | 'join'
    this.code = null;
    this.password = '';
    this.hostSession = null;
    this.client = null;
    this.mig = null; // último retrato da sala (para assumir se o anfitrião sair)
    this.onRole = null;
  }

  get mode() {
    return this.role === 'host' ? 'anfitrião' : this.sock?.mode === 'relay' ? 'ponte' : this.sock?.mode === 'p2p' ? 'direto' : '';
  }

  attach(client) {
    this.client = client;
    client.on('mig', (m) => (this.mig = m));
  }

  async list() {
    await this.lobby.connect();
    return (await this.lobby.request({ t: 'list' })).rooms ?? [];
  }

  // escolhe a sala: cria (vira anfitrião), entra por código ou partida rápida
  async begin({ quick, code, password, create, seed, watch = false }) {
    await this.lobby.connect();
    this.watching = !!watch;
    if (watch) {
      // só assistir: pelo código (se a sala aceita espectadores) ou a sala pública aberta a espectadores com mais gente
      const r = code ? await this.lobby.request({ t: 'find', code, password: password ?? '' }) : await this.lobby.request({ t: 'watch' });
      if (r.none) throw new Error('Nenhuma partida aberta para assistir agora. Peça o link de uma sala para quem está jogando.');
      if (r.info?.watch === 'off') throw new Error('Esta sala não aceita espectadores.');
      this.code = r.code;
      this.password = password ?? '';
      this.role = 'join';
    } else if (create) {
      await this._host({ ...create, seed });
    } else if (code) {
      const r = await this.lobby.request({ t: 'find', code, password: password ?? '' });
      this.code = r.code;
      this.password = password ?? '';
      this.role = 'join';
    } else {
      const r = await this.lobby.request({ t: 'quick' });
      if (r.none) await this._host({ name: 'Partida rápida', rules: { duration: 10, autoStart: true }, quick: true, public: true, seed });
      else {
        this.code = r.code;
        this.role = 'join';
      }
    }
    return { code: this.code, role: this.role, password: this.password };
  }

  async _host(o, snap = null) {
    const key = snap?.key ?? rand(24);
    const password = snap ? snap.snap.password : o.password ? String(o.password).slice(0, 32) : '';
    const preview = snap
      ? { name: snap.snap.name, players: 1, max: snap.snap.rules?.maxPlayers ?? 16, mode: snap.snap.rules?.mode, phase: snap.snap.phase, quick: snap.snap.quick, isPublic: snap.snap.isPublic, seed: snap.snap.seed }
      : { name: o.name, players: 1, max: o.rules?.maxPlayers ?? 16, mode: o.rules?.mode, phase: 'warmup', quick: !!o.quick, isPublic: o.public !== false, seed: o.seed, watch: o.rules?.spectators ?? 'link', specs: 0, maxSpecs: o.rules?.maxSpectators ?? 8 };
    const r = await this.lobby.request({ t: 'host', code: snap?.snap.code, claim: !!snap, key, password, info: preview });
    this.code = r.code;
    this.password = password;
    this.hostSession = new HostSession(this, {
      code: r.code,
      key,
      password,
      snap: snap?.snap,
      opts: { name: o?.name, password, rules: o?.rules, isPublic: o?.public, seed: o?.seed, quick: o?.quick },
    });
    this.role = 'host';
    this.onRole?.('host');
  }

  // outro jogador assumiu a sala enquanto este estava fora: vira jogador comum
  _demoted() {
    if (this.role !== 'host') return;
    this.hostSession?.stop();
    this.hostSession = null;
    this.role = 'join';
    this.onRole?.('join');
  }

  // o NetClient chama a cada (re)conexão
  dial() {
    if (this.role === 'host') return (this.sock = new Loopback(this.hostSession.game));
    return (this.sock = new LateSocket(() => this._resolve()));
  }

  async _resolve() {
    const r = await this.lobby.request({ t: 'find', code: this.code, password: this.password });
    if (!r.gone) return new PeerSocket(this.lobby, r.host, this.force);
    // anfitrião sumiu: o primeiro da fila assume; os outros esperam a vez
    const mig = this.mig;
    const idx = mig?.succ?.indexOf(this.client?.id) ?? -1;
    if (idx < 0) throw new Error('esperando o novo anfitrião');
    await sleep(2500 + idx * 8000); // quem está antes na fila tem a vez
    const again = await this.lobby.request({ t: 'find', code: this.code, password: this.password });
    if (!again.gone) return new PeerSocket(this.lobby, again.host, this.force);
    try {
      await this._host(null, mig);
    } catch {
      throw new Error('outro jogador assumiu');
    }
    return new Loopback(this.hostSession.game);
  }

  // saindo: se ainda há gente na sala, ela continua com o próximo anfitrião (retrato final antes)
  close() {
    const hs = this.hostSession;
    if (hs) {
      const me = this.client?.id;
      const others = [...hs.room.clients.values()].some((c) => c.id !== me && !c.away);
      if (others) hs._mig();
      else this.lobby.send({ t: 'unhost', code: this.code, key: hs.key });
      setTimeout(() => hs.stop(), 150); // deixa o retrato final sair antes de fechar os canais
    }
    setTimeout(() => this.lobby.close(), 300);
  }
}
