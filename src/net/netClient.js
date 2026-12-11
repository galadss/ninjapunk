import { PROTO, DEFAULT_PORT } from './protocol.js';

// Conexão WebSocket com o servidor multiplayer: hello, reconexão automática com a mesma vaga
// (token guardado na aba), ping para medir a latência. Mensagens recebidas vão para on(tipo, fn).
export function serverUrl(params = new URLSearchParams(location.search)) {
  const s = params.get('server');
  if (s) return /^wss?:\/\//.test(s) ? s : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${s}/api/ws`;
  // app Electron: o preload diz qual servidor online usar
  if (globalThis.__NP_SERVER) return globalThis.__NP_SERVER;
  if (import.meta.env?.VITE_NP_SERVER) return import.meta.env.VITE_NP_SERVER;
  const wsProto = location.protocol === 'https:' ? 'wss' : 'ws';
  // servido pelo próprio servidor (npm run server): mesma origem; no Vite (5173): porta 8787
  const port = location.port && location.port !== String(DEFAULT_PORT) && import.meta.env?.DEV ? DEFAULT_PORT : location.port;
  return `${wsProto}://${location.hostname}${port ? `:${port}` : ''}/api/ws`;
}

const TOKEN_KEY = 'ninjapunk.net.token';

export class NetClient {
  // url: endereço WebSocket, ou função que devolve um soquete com a mesma cara (p2p.js)
  constructor(url, hello) {
    this.url = url;
    this.hello = hello; // () => { name, profile, gen }
    this.handlers = new Map();
    this.ws = null;
    this.id = null;
    this.open = false;
    this.closed = false;
    this.retry = 0;
    this.rtt = 0;
    this.offset = 0;
    this._pingT = null;
    this.status = 'conectando';
  }

  on(t, fn) {
    if (!this.handlers.has(t)) this.handlers.set(t, []);
    this.handlers.get(t).push(fn);
    return this;
  }

  _emit(t, m) {
    for (const fn of this.handlers.get(t) ?? []) fn(m);
  }

  connect() {
    this.closed = false;
    let ws;
    try {
      ws = typeof this.url === 'function' ? this.url() : new WebSocket(this.url);
    } catch (e) {
      this._emit('status', { status: 'erro', error: String(e) });
      return this._schedule();
    }
    this.ws = ws;
    this.status = 'conectando';
    this._emit('status', { status: this.status });
    ws.onopen = () => {
      this.open = true;
      this.retry = 0;
      let token = null;
      try {
        token = sessionStorage.getItem(TOKEN_KEY);
      } catch {
        /* sem storage */
      }
      this.send({ t: 'hello', v: PROTO, token, ...this.hello() });
      clearInterval(this._pingT);
      this._lastMsg = performance.now();
      this._pingT = setInterval(() => {
        // silêncio de 4,5 s (o pong vem a cada 2 s): o outro lado sumiu sem fechar (aba do anfitrião fechada)
        if (performance.now() - this._lastMsg > 4500) {
          const lost = ws.onclose;
          ws.onclose = ws.onmessage = null;
          try {
            ws.close();
          } catch {
            /* já fechado */
          }
          return lost?.();
        }
        this.send({ t: 'ping', c: performance.now() });
      }, 1500);
    };
    ws.onmessage = (e) => {
      this._lastMsg = performance.now();
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === 'welcome') {
        this.id = m.id;
        try {
          sessionStorage.setItem(TOKEN_KEY, m.token);
        } catch {
          /* sem storage */
        }
        this.status = 'online';
        this._emit('status', { status: this.status, resumed: !!m.resumed });
      } else if (m.t === 'pong') {
        const now = performance.now();
        const rtt = now - m.c;
        this.rtt = this.rtt ? this.rtt * 0.8 + rtt * 0.2 : rtt;
      }
      this._emit(m.t, m);
    };
    ws.onclose = () => {
      this.open = false;
      clearInterval(this._pingT);
      if (this.closed) return;
      this.status = 'reconectando';
      this._emit('status', { status: this.status });
      this._schedule();
    };
    ws.onerror = () => {};
    return this;
  }

  _schedule() {
    if (this.closed) return;
    const wait = Math.min(8000, 500 * 2 ** this.retry++);
    setTimeout(() => !this.closed && this.connect(), wait);
  }

  send(o) {
    if (this.open && this.ws.readyState === 1) this.ws.send(JSON.stringify(o));
  }

  close() {
    this.closed = true;
    clearInterval(this._pingT);
    this.send({ t: 'leave' });
    this.ws?.close();
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      /* sem storage */
    }
  }
}
