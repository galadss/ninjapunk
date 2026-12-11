// Liga um WebSocketServer (pacote ws) ao GameServer: usado pelo servidor Node (server/node.js),
// pela função do Vercel (api/ws.js) e pelo app Electron (servidor embutido).
export function attachWs(wss, game) {
  wss.on('connection', (ws) => {
    const conn = {
      send: (o) => ws.readyState === 1 && ws.send(JSON.stringify(o)),
      close: () => ws.close(),
    };
    const h = game.connect(conn);
    ws.on('message', (data) => h.message(data.toString()));
    ws.on('close', () => h.close());
    ws.on('error', () => {});
  });
  return wss;
}

export const WS_PATHS = new Set(['/ws', '/api/ws']);
