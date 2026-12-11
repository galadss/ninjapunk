// Teste do servidor multiplayer sem navegador: sobe o servidor numa porta livre e conecta clientes
// WebSocket falsos. Confere entrada rápida, estados repassados, acerto, morte e placar, caixas,
// anfitrião que sai, reconexão com a vaga reservada, senha, sala cheia e espectadores.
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
B.send({ t: 'kill', by: A.id });
ok(!(await A.wait('kill', (m) => m.id === B.id, 400)), 'segunda morte logo em seguida é ignorada');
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
ok(jc && jc.room.rules.mode === 'deathmatch' && jc.room.rules.map === 'small' && jc.room.rules.scoreLimit === 30, 'modo não pronto volta ao padrão, mapa pequeno vale', JSON.stringify(jc?.room.rules));
const ar = jc?.room.arena;
ok(ar && ar.r === 750, 'mapa pequeno tem cúpula de 750 m de raio', JSON.stringify(ar));
ok(jc?.spawn && ar && Math.hypot(jc.spawn.x - ar.x, jc.spawn.z - ar.z) < ar.r, 'quem entra no mapa finito nasce dentro da cúpula');
A.send({ t: 'join', code: jc.room.code, password: 'errada' });
ok((await A.wait('error'))?.code === 'password', 'senha errada é recusada');
A.send({ t: 'join', code: jc.room.code, password: 'kage' });
ok(!!(await A.wait('joined', (m) => m.room.code === jc.room.code)), 'senha certa entra');
B2.send({ t: 'join', code: jc.room.code, password: 'kage' });
ok((await B2.wait('error'))?.code === 'full', 'sala cheia recusa');
A.send({ t: 'list' });
const L = await A.wait('rooms');
ok(L && L.rooms.length >= 1, 'lista de salas', JSON.stringify(L?.rooms.map((r) => [r.code, r.players, r.locked])));

// espectadores: não ocupam vaga, não mandam nada que valha, recebem o snap a 10 Hz
const S1 = client('Plateia1');
const S2 = client('Plateia2');
await Promise.all([S1.ready, S2.ready]);
await Promise.all([S1.wait('welcome'), S2.wait('welcome')]);
S1.send({ t: 'join', code: jc.room.code, spectate: true, password: 'errada' });
ok((await S1.wait('error'))?.code === 'password', 'espectador com senha errada é recusado');
S1.send({ t: 'join', code: jc.room.code, spectate: true, password: 'kage' });
const js = await S1.wait('joined');
ok(js && js.spectator && js.players.length === 2 && js.room.specs === 1, 'espectador entra na sala cheia sem ocupar vaga', `${js?.players.length} jogadores`);
ok((await C.wait('watchers'))?.n === 1, 'jogadores ficam sabendo que alguém assiste');
S2.send({ t: 'join', spectate: true });
ok((await S2.wait('error'))?.code === 'notfound', 'assistir sem código só acha salas públicas para espectador');
C.send({ t: 'rules', rules: { maxSpectators: 1 } });
await C.wait('room');
S2.send({ t: 'join', code: jc.room.code, spectate: true, password: 'kage' });
ok((await S2.wait('error'))?.code === 'watchfull', 'limite de espectadores');
C.send({ t: 'rules', rules: { spectators: 'off', maxSpectators: 8 } });
await C.wait('room');
S2.send({ t: 'join', code: jc.room.code, spectate: true, password: 'kage' });
ok((await S2.wait('error'))?.code === 'nowatch', 'sala com espectadores desligados recusa');
// o que o espectador manda de jogo é ignorado
S1.send({ t: 's', d: state(1, 1) });
S1.send({ t: 'kill', by: A.id });
S1.send({ t: 'start' });
ok(!(await A.wait('kill', (m) => m.id === S1.id, 300)) && !(await A.wait('snap', (m) => m.p[S1.id], 200)), 'estado e abate vindos do espectador são ignorados');
S1.send({ t: 'chat', text: 'boa!' });
const ch = await A.wait('chat', (m) => m.id === S1.id);
ok(ch && ch.spec && ch.text === 'boa!', 'chat da plateia chega marcado');
// snap dos espectadores: metade da frequência, um estado por jogador, apertos somados
A.inbox.length = 0;
C.inbox.length = 0;
S1.inbox.length = 0;
for (let i = 0; i < 8; i++) {
  A.send({ t: 's', d: state(10 + i, 5), i: { h: 1, p: 1 }, ts: Date.now() });
  await sleep(50);
}
await sleep(200);
const cs = C.inbox.filter((m) => m.t === 'snap' && m.p[A.id]);
const ss = S1.inbox.filter((m) => m.t === 'snap' && m.p[A.id]);
const presses = ss.reduce((n, m) => n + m.p[A.id].reduce((k, e) => k + (e.i?.p ?? 0), 0), 0);
const last = ss.at(-1)?.p[A.id].at(-1)?.d[0];
ok(ss.length > 0 && ss.length <= Math.ceil(cs.length / 2) + 1 && ss.every((m) => m.p[A.id].length === 1), 'espectador recebe ~10 Hz com um estado por jogador', `${ss.length} snaps vs ${cs.length} do jogador`);
ok(presses === 8 && last === 17, 'nenhum ataque se perde e o estado é o mais novo', `apertos ${presses}, x ${last}`);
const room2 = srv.game.rooms.get(jc.room.code);
ok(room2.info().players === 2 && room2.successors().every((id) => id !== S1.id), 'espectador fora das vagas e da sucessão');
S1.send({ t: 'leave' });
ok((await C.wait('watchers'))?.n === 0, 'espectador sai e a contagem volta a zero');
C.send({ t: 'rules', rules: { spectators: 'link' } });
await C.wait('room');
S2.send({ t: 'join', code: jc.room.code, spectate: true, password: 'kage' });
ok(!!(await S2.wait('joined', (m) => m.spectator)), 'espectador entra de novo com a regra "link"');
await C.wait('watchers', (m) => m.n === 1);
S2.ws.terminate();
ok((await C.wait('watchers'))?.n === 0, 'queda do espectador não reserva vaga');
C.send({ t: 'start' });
ok(!!(await A.wait('match', (m) => m.state === 'countdown')), 'anfitrião inicia a partida');
C.send({ t: 's', d: state(40, 40) });
A.send({ t: 's', d: state(60, 40) });
const [sa, sc] = await Promise.all([A.wait('spawn', () => true, 11000), C.wait('spawn', () => true, 11000)]);
const mA = await A.wait('match', (m) => m.state === 'match', 2000);
const apart = sa && sc ? Math.hypot(sa.x - sc.x, sa.z - sc.z) : -1;
ok(sa && sc && mA && mA.mode === 'deathmatch', 'partida começa com um ponto de nascer para cada um');
ok(apart >= 60, 'os pontos do começo ficam separados', `${Math.round(apart)} m`);

// duplas: times por ordem de chegada, ninguém do mesmo time em times diferentes, placar por dupla
const Q = ['Delta', 'Eco', 'Fox', 'Golf'].map((n) => client(n));
await Promise.all(Q.map((q) => q.ready));
await Promise.all(Q.map((q) => q.wait('welcome')));
Q[0].send({ t: 'create', name: 'Duplas', rules: { mode: 'duos', autoStart: false } });
const jq = await Q[0].wait('joined');
ok(jq && jq.room.rules.mode === 'duos' && jq.room.rules.scoreLimit === 40 && jq.team === 'd1', 'sala de duplas: o criador é a dupla 1', JSON.stringify(jq?.room.rules.mode));
const jqs = [jq];
for (const q of Q.slice(1)) {
  q.send({ t: 'join', code: jq.room.code });
  jqs.push(await q.wait('joined'));
}
ok(jqs.map((j) => j?.team).join() === 'd1,d1,d2,d2', 'times de 2 por ordem de chegada', jqs.map((j) => j?.team).join());
ok(jqs[3]?.players.find((p) => p.id === Q[2].id)?.team === 'd2', 'cada um sabe o time dos outros');
Q[1].send({ t: 'leave' });
await sleep(100);
Q[0].send({ t: 'rules', rules: { mode: 'deathmatch' } });
const tm = await Q[0].wait('teams', () => true, 2000);
ok(tm && Object.values(tm.teams).every((t) => t === null), 'voltar para mata-mata tira os times');
Q[0].send({ t: 'rules', rules: { mode: 'duos' } });
const tm2 = await Q[0].wait('teams', () => true, 2000);
ok(tm2 && tm2.teams[Q[0].id] === 'd1' && tm2.teams[Q[2].id] === 'd1' && tm2.teams[Q[3].id] === 'd2', 'voltar para duplas refaz por ordem de chegada', JSON.stringify(tm2?.teams));
const qroom = srv.game.rooms.get(jq.room.code);
qroom.clients.get(Q[0].id).kills = 3;
qroom.clients.get(Q[2].id).kills = 2;
qroom.clients.get(Q[3].id).kills = 4;
qroom._modeSent = null;
const ms = await Q[3].wait('mode', (m) => m.s?.teams?.[0]?.[1] === 5, 2000);
ok(ms && ms.s.teams[0][0] === 'd1' && ms.s.teams[1][1] === 4, 'placar por dupla vai para todos', JSON.stringify(ms?.s));
ok(qroom.director.winner(qroom.scores(), qroom.players()) === 'd1', 'dupla com mais abates somados vence');
// quem sai de uma sala de duplas e entra em outra não leva o time junto
const Q2 = client('Hotel');
await Q2.ready;
await Q2.wait('welcome');
Q2.send({ t: 'create', name: 'Duplas2', rules: { mode: 'duos', autoStart: false } });
const jq2 = await Q2.wait('joined');
Q[3].send({ t: 'leave' });
await sleep(100);
Q[3].send({ t: 'join', code: jq2.room.code });
const jq3 = await Q[3].wait('joined', (m) => m.room.code === jq2.room.code);
ok(jq2?.team === 'd1' && jq3?.team === 'd1', 'trocar de sala não leva o time antigo', `${jq2?.team} ${jq3?.team}`);
Q2.ws.close();
for (const q of Q) q.ws.close();

// rei da montanha: a colina chega no estado do modo, quem fica sozinho nela pontua
const K = ['India', 'Juliet'].map((n) => client(n));
await Promise.all(K.map((k) => k.ready));
await Promise.all(K.map((k) => k.wait('welcome')));
K[0].send({ t: 'create', name: 'Colina', rules: { mode: 'koth', map: 'small', autoStart: false } });
const jk = await K[0].wait('joined');
K[1].send({ t: 'join', code: jk.room.code });
await K[1].wait('joined');
const km = await K[1].wait('mode', (m) => m.s?.hill, 4000);
const hill = km?.s.hill;
ok(jk?.room.rules.mode === 'koth' && hill && hill.y > 50 && Math.hypot(hill.x - jk.room.arena.x, hill.z - jk.room.arena.z) < jk.room.arena.r, 'sala do rei da montanha mostra a colina num telhado', JSON.stringify(hill));
K[0].send({ t: 'start' });
await K[0].wait('match', (m) => m.state === 'match', 11000);
const kfar = state(hill.x + 300, hill.z);
for (let i = 0; i < 50; i++) {
  K[0].send({ t: 's', d: [hill.x + 1, hill.y + 0.2, hill.z, ...state(0, 0).slice(3)] });
  K[1].send({ t: 's', d: [kfar[0], 0, kfar[2], ...kfar.slice(3)] });
  await sleep(60);
}
const kp = await K[1].wait('mode', (m) => m.s?.pts?.[0]?.[0] === K[0].id && m.s.pts[0][1] >= 2, 2500);
ok(kp && kp.s.holder === K[0].id, 'sozinho na colina pontua e aparece como rei', JSON.stringify(kp?.s.pts));
const kroom = srv.game.rooms.get(jk.room.code);
kroom._setPhase('warmup');
K[1].inbox.length = 0;
K[0].send({ t: 'rules', rules: { mode: 'deathmatch' } });
ok(!!(await K[1].wait('mode', (m) => m.s === null, 2000)), 'trocar para mata-mata apaga a colina nos clientes');
for (const k of K) k.ws.close();

for (const c of [A, B2, C, S1]) c.ws.close();
await srv.close();
console.log(fails ? `\n${fails} falha(s)` : '\n✓ servidor multiplayer ok');
process.exit(fails ? 1 : 0);
