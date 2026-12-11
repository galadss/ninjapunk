// Função do Vercel: lobby do multiplayer em /api/lobby (lista de salas, sinalização WebRTC e ponte).
// As partidas rodam no PC de quem criou a sala. Com REDIS_URL (Upstash) as instâncias conversam
// entre si; sem ele, tudo fica na memória da instância. GET sem upgrade devolve o estado.
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { LobbyHub, attachLobby } from '../server/lobby.js';

const hub = new LobbyHub({ log: (s) => console.log(`[lobby] ${s}`) });
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ ok: true, lobby: true, ...hub.stats(), redis: hub.store.constructor.name === 'RedisStore' }));
});
attachLobby(new WebSocketServer({ server, maxPayload: 256 * 1024 }), hub);

export default server;
