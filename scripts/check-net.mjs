// Teste do servidor multiplayer sem navegador: sobe o servidor numa porta livre e conecta clientes
// WebSocket falsos. Confere entrada rápida, estados repassados, acerto, morte e placar, caixas,
// anfitrião que sai, reconexão com a vaga reservada, senha e sala cheia.
import WebSocket from 'ws';
import { startServer } from '../server/node.js';
import { PROTO, worldGen } from '../src/net/protocol.js';
import { CONFIG } from '../src/config.js';

const port = 18000 + Math.floor(Math.random() * 1000);
const srv = await startServer({ port, quiet: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, msg, extra = '') => {
  console.log(`${c ? '✓' : '✗'} ${msg} ${extra}`);
  if (!c) fails++;
};

function client(name, token) {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const c = { ws, name, inbox: [], id: null, token: null };
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    c.inbox.push(m);
    if (m.t === 'welcome') {
      c.id = m.id;
      c.token = m.token;
    }
  });
  c.send = (o) => ws.send(JSON.stringify(o));
  c.wait = async (t, pred = () => true, ms = 3000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const i = c.inbox.findIndex((m) => m.t === t && pred(m));
      if (i >= 0) return c.inbox.splice(i, 1)[0];
      await sleep(10);
    }
    return null;
  };
  c.ready = new Promise((r) => ws.on('open', () => {
    c.send({ t: 'hello', v: PROTO, gen: worldGen(CONFIG), name, profile: { name }, token });
    r();
  }));
  return c;
}
const state = (x, z, flags = 1) => [x, 0, z, 0, 0, 0, 0, null, 0, 0, flags, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 100, 1, 0, 100, 0];

const A = client('Alfa');
const B = client('Bravo');
await Promise.all([A.ready, B.ready]);
ok(!!(await A.wait('welcome')) && !!(await B.wait('welcome')), 'hello -> welcome');
A.send({ t: 'join' });
const ja = await A.wait('joined');
ok(ja && ja.room.quick && ja.room.gen === worldGen(CONFIG), 'partida rápida cria sala', ja?.room.code);
B.send({ t: 'join' });
const jb = await B.wait('joined');
ok(jb && jb.room.code === ja.room.code && jb.players.length === 1, 'segundo jogador cai na mesma sala');
ok(!!(await A.wait('player+', (m) => m.p.id === B.id)), 'A fica sabendo de B');
ok(jb.boxes.length >= 0 && ja.room.host === A.id, 'A é o anfitrião');
ok(!!(await A.wait('match', (m) => m.state === 'countdown')), 'com 2 jogadores começa a contagem');

// estados
A.send({ t: 's', d: state(5, 5), i: { h: 1, p: 2, a: [10, 1, 10] } });
const snap = await B.wait('snap', (m) => m.p[A.id]);
ok(snap && snap.p[A.id][0].i.p === 2, 'estado + intenção chegam ao outro');

// caixas: depois de alguns ticks com posição, a sala tem caixas
await sleep(300);
const room = srv.game.rooms.get(ja.room.code);
const box = [...room.supply.boxes.values()].find((b) => b.fixed);
ok(!!box, 'servidor gera caixas perto dos jogadores', `${room.supply.boxes.size}`);
if (box) {
  A.send({ t: 's', d: state(box.x + 0.5, box.z) });
  await sleep(80);
  A.send({ t: 'pick', id: box.id });
  const g = await A.wait('grant');
  ok(g && g.kind === box.kind, 'pegar caixa perto -> grant', g?.kind);
  ok(!!(await B.wait('supply', (m) => m.ev.some((e) => e.type === 'pick' && e.box.id === box.id))), 'os outros veem a caixa sumir');
  const box2 = [...room.supply.boxes.values()].find((b) => b.fixed && Math.hypot(b.x - box.x, b.z - box.z) > 20);
  if (box2) {
    A.send({ t: 'pick', id: box2.id });
    ok(!(await A.wait('grant', () => true, 300)), 'caixa longe é recusada');
  }
}

// dano e morte
A.send({ t: 's', d: state(5, 5) });
B.send({ t: 's', d: state(8, 5) });
await sleep(80);
B.send({ t: 'hurt', by: A.id, dmg: 30, kind: 'melee' });
const h = await A.wait('hurt', (m) => m.id === B.id);
ok(h && h.dmg === 30 && h.by === A.id, 'hurt repassado ao atacante');
B.send({ t: 's', d: state(5000, 5000) });
await sleep(80);
B.send({ t: 'hurt', by: A.id, dmg: 30 });
ok(!(await A.wait('hurt', () => true, 300)), 'dano de longe demais é recusado');
B.send({ t: 'kill', by: A.id });
const k = await A.wait('kill', (m) => m.id === B.id);
ok(k && k.by === A.id && Array.isArray(k.score), 'morte vira kill no placar', JSON.stringify(k?.score));
const sp = await B.wait('spawn');
const spd = sp ? Math.hypot(sp.x - 5, sp.z - 5) : -1;
ok(sp && spd >= 150 && spd <= 800, 'servidor escolhe onde a vítima renasce, longe de quem está vivo', `${Math.round(spd)} m`);
B.send({ t: 'fx', to: A.id, stun: 0.7 });
ok(!!(await A.wait('fx', (m) => m.from === B.id)), 'aparar atordoa o atacante (fx)');

// reconexão
const tokenB = B.token;
B.ws.terminate();
ok(!!(await A.wait('away', (m) => m.id === B.id && m.on)), 'queda vira "away" (vaga reservada)');
const B2 = client('Bravo', tokenB);
await B2.ready;
const w2 = await B2.wait('welcome');
const j2 = await B2.wait('joined');
ok(w2?.resumed && w2.id === B.id && j2?.room.code === ja.room.code, 'reconecta na mesma vaga e sala');
ok(!!(await A.wait('away', (m) => m.id === B.id && !m.on)), 'os outros veem a volta');

// anfitrião sai
A.send({ t: 'leave' });
ok(!!(await B2.wait('host', (m) => m.id === B.id)), 'anfitrião sai -> passa para o próximo');

// senha e sala cheia
const C = client('Charlie');
await C.ready;
await C.wait('welcome');
C.send({ t: 'create', name: 'Treino', password: 'kage', rules: { maxPlayers: 2, autoStart: false, mode: 'br', map: 'small' } });
const jc = await C.wait('joined');
ok(jc && jc.room.locked && jc.room.max === 2, 'cria sala com senha', jc?.room.code);
ok(jc && jc.room.rules.mode === 'deathmatch' && jc.room.rules.map === 'infinite' && jc.room.rules.scoreLimit === 30, 'modo e mapa ainda não prontos voltam ao padrão', JSON.stringify(jc?.room.rules));
A.send({ t: 'join', code: jc.room.code, password: 'errada' });
ok((await A.wait('error'))?.code === 'password', 'senha errada é recusada');
A.send({ t: 'join', code: jc.room.code, password: 'kage' });
ok(!!(await A.wait('joined', (m) => m.room.code === jc.room.code)), 'senha certa entra');
B2.send({ t: 'join', code: jc.room.code, password: 'kage' });
ok((await B2.wait('error'))?.code === 'full', 'sala cheia recusa');
A.send({ t: 'list' });
const L = await A.wait('rooms');
ok(L && L.rooms.length >= 1, 'lista de salas', JSON.stringify(L?.rooms.map((r) => [r.code, r.players, r.locked])));
C.send({ t: 'start' });
ok(!!(await A.wait('match', (m) => m.state === 'countdown')), 'anfitrião inicia a partida');
C.send({ t: 's', d: state(40, 40) });
A.send({ t: 's', d: state(60, 40) });
const [sa, sc] = await Promise.all([A.wait('spawn', () => true, 11000), C.wait('spawn', () => true, 11000)]);
const mA = await A.wait('match', (m) => m.state === 'match', 2000);
const apart = sa && sc ? Math.hypot(sa.x - sc.x, sa.z - sc.z) : -1;
ok(sa && sc && mA && mA.mode === 'deathmatch', 'partida começa com um ponto de nascer para cada um');
ok(apart >= 60, 'os pontos do começo ficam separados', `${Math.round(apart)} m`);

for (const c of [A, B2, C]) c.ws.close();
await srv.close();
console.log(fails ? `\n${fails} falha(s)` : '\n✓ servidor multiplayer ok');
process.exit(fails ? 1 : 0);
