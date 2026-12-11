// Servidor multiplayer local: `npm run server` (porta 8787, ou PORT=...).
// - WebSocket em /api/ws (salas, estados a 20 Hz, placar, caixas de suprimento);
// - se existir dist/ (npm run build), também serve o jogo, então os amigos na mesma rede abrem
//   http://SEU-IP:8787/?mp e já entram na partida rápida.
// Em desenvolvimento (npm run dev) o jogo procura o servidor em ws://<host>:8787/api/ws.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { GameServer } from './room.js';
import { WS_PATHS, attachWs } from './wsAdapter.js';
import { LobbyHub, attachLobby } from './lobby.js';
import { DEFAULT_PORT } from '../src/net/protocol.js';

const root = process.env.NP_DIST ? resolve(process.env.NP_DIST) : resolve(fileURLToPath(new URL('..', import.meta.url)), 'dist');
const port = Number(process.env.PORT) || DEFAULT_PORT;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.ico': 'image/x-icon' };

export function startServer({ port: p = port, quiet = false, host } = {}) {
  const log = quiet ? () => {} : (s) => console.log(`[ninjapunk] ${s}`);
  const game = new GameServer({ log }).start();
  const lobby = new LobbyHub({ log });
  const http = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end(JSON.stringify({ ok: true, rooms: game.rooms.size, players: game.clients.size }));
      return;
    }
    let file = normalize(join(root, decodeURIComponent(url.pathname)));
    if (!file.startsWith(root)) return res.writeHead(403).end();
    try {
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('ninjapunk: servidor multiplayer no ar. Rode "npm run build" para servir o jogo aqui também.');
    }
  });
  // WebSocket em /api/ws (mesmo caminho do Vercel) e /ws (versões antigas)
  const wss = attachWs(new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 }), game);
  // lobby (salas hospedadas no PC de quem cria, sinalização WebRTC e ponte) em /api/lobby
  const lss = attachLobby(new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 }), lobby);
  http.on('upgrade', (req, socket, head) => {
    const path = new URL(req.url, 'http://x').pathname;
    const target = path === '/api/lobby' ? lss : WS_PATHS.has(path) ? wss : null;
    if (!target) return socket.destroy();
    target.handleUpgrade(req, socket, head, (ws) => target.emit('connection', ws, req));
  });
  // porta ocupada (outro servidor já aberto) vira erro tratável em vez de derrubar o processo
  return new Promise((ok, fail) => {
    http.once('error', (err) => {
      game.stop();
      wss.close();
      lss.close();
      fail(err);
    });
    http.listen(p, host, () => {
      p = http.address().port;
      if (!quiet) console.log(`[ninjapunk] servidor multiplayer em http://localhost:${p}  (lobby ws://localhost:${p}/api/lobby)`);
      ok({ game, lobby, http, wss, port: p, close: () => new Promise((r) => { game.stop(); wss.close(); lss.close(); http.close(() => r()); }) });
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().catch((err) => {
    console.error(err.code === 'EADDRINUSE' ? `[ninjapunk] a porta ${port} já está em uso: o servidor provavelmente já está aberto em outra janela.` : err);
    process.exit(1);
  });
}
