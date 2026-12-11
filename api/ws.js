// Função do Vercel: servidor multiplayer por WebSocket em /api/ws (mesmo GameServer do
// servidor Node). Uma conexão dura até o limite da função; o cliente reconecta sozinho e volta
// para a mesma vaga com o token. GET sem upgrade devolve o estado (saúde).
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { GameServer } from '../server/room.js';
import { attachWs } from '../server/wsAdapter.js';

const game = new GameServer({ log: (s) => console.log(`[ninjapunk] ${s}`) }).start();
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ ok: true, rooms: game.rooms.size, players: game.clients.size }));
});
attachWs(new WebSocketServer({ server, maxPayload: 64 * 1024 }), game);

export default server;
