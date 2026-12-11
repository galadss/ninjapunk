// Teste do multiplayer com três navegadores (precisa do servidor de dev na 5173; o lobby sobe
// aqui mesmo numa porta livre). A partida roda no navegador de quem cria a sala:
// A entra na partida rápida e vira anfitrião, B entra pelo código (WebRTC direto), um vê o outro
// andando, o golpe de A tira vida de B (decidido na máquina de B), a morte vira placar, as caixas
// do anfitrião somem para os dois quando alguém pega; C entra pela ponte do lobby; A fecha a aba e
// B assume a sala sem perder placar nem fase. D só assiste (?watch=): segue jogadores, troca de
// câmera e continua assistindo depois da troca de anfitrião.
// Uso: npm run dev (em outro terminal) e depois npm run check:mp
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { startServer } from '../server/node.js';

const port = 19000 + Math.floor(Math.random() * 900);
const srv = await startServer({ port, quiet: true });
const BASE = process.env.URL || 'http://localhost:5173/';
const CHROME = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
// um navegador por jogador: aba em segundo plano não roda requestAnimationFrame
const browsers = [];
const launch = async () => {
  const b = await puppeteer.launch({
    executablePath: CHROME, headless: true,
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=960,540', '--no-proxy-server', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-features=WebRtcHideLocalIpsWithMdns'],
    defaultViewport: { width: 960, height: 540 },
  });
  browsers.push(b);
  return b;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
let failed = 0;
const check = (ok, name, extra = '') => {
  console.log(`${ok ? 'ok' : 'FALHOU'} ${name} ${extra}`);
  if (!ok) failed++;
};
async function open(label, query) {
  const page = await (await launch()).newPage();
  page.on('console', (m) => {
    const line = `${label} [${m.type()}] ${m.text()}`;
    if ((m.type() === 'error' || m.type() === 'warn' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(line)) problems.push(line);
  });
  page.on('pageerror', (e) => problems.push(`${label} [pageerror] ${e.message}`));
  await page.evaluateOnNewDocument((name) => {
    localStorage.setItem('ninjapunk.profile.v1', JSON.stringify({ v: 2, name }));
  }, label);
  await page.goto(`${BASE}?play&server=localhost:${port}&${query}`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('#loading.done', { timeout: 120000 });
  return page;
}
const until = async (page, fn, arg, sec = 20) => {
  for (let i = 0; i < sec * 5; i++) {
    const v = await page.evaluate(fn, arg).catch(() => null);
    if (v) return v;
    await sleep(200);
  }
  return null;
};

const A = await open('Alfa', 'mp');
const code = await until(A, () => window.__ninjapunk.net?.room?.code);
check(!!code, 'A entra na partida rápida', code);
const B = await open('Bravo', `room=${code}`);
const codeB = await until(B, () => window.__ninjapunk.net?.room?.code);
check(codeB === code, 'B entra pelo código na mesma sala', codeB);
const seen = await until(A, () => {
  const n = window.__ninjapunk.net;
  const r = [...n.remotes.values()][0];
  return r && r.player.group.visible && r.last ? r.name : null;
});
check(seen === 'Bravo', 'A vê B (jogador remoto com nome)', seen);
check(!!(await until(B, () => [...window.__ninjapunk.net.remotes.values()][0]?.last)), 'B vê A');

// a contagem (8 s) termina e todo mundo renasce para valer
check(!!(await until(A, () => window.__ninjapunk.net.phase === 'match', null, 40)) && !!(await until(B, () => window.__ninjapunk.net.phase === 'match', null, 10)), 'contagem termina e a partida começa');
await sleep(1500);
// B vai para 1,6 m na frente de A, e A olha para ele
const posA = await A.evaluate(() => {
  const { player, camCtrl } = window.__ninjapunk;
  return { x: player.position.x, y: player.position.y, z: player.position.z, yaw: camCtrl.yaw };
});
const target = { x: posA.x - Math.sin(posA.yaw) * 1.6, y: posA.y, z: posA.z - Math.cos(posA.yaw) * 1.6 };
await B.evaluate((t) => {
  const { player, combat } = window.__ninjapunk;
  player.position.set(t.x, t.y, t.z);
  player.velocity.set(0, 0, 0);
  combat.local.fighter.invulnT = 0;
}, target);
const near = await until(A, (t) => {
  const r = [...window.__ninjapunk.net.remotes.values()][0];
  const p = r.player.position;
  return Math.hypot(p.x - t.x, p.z - t.z) < 1.5 ? Math.hypot(p.x - t.x, p.z - t.z).toFixed(2) : null;
}, target, 30);
check(!!near, 'posição de B chega em A (interpolada)', `erro ${near} m`);

// golpe de A: B simula e aplica em si
const hpB0 = await B.evaluate(() => window.__ninjapunk.combat.local.fighter.hp);
for (let k = 0; k < 3; k++) {
  await A.evaluate(() => { const i = window.__ninjapunk.input; i.keys.add('Mouse0'); i.pressed.add('Mouse0'); });
  await sleep(400);
  await A.evaluate(() => window.__ninjapunk.input.keys.delete('Mouse0'));
  await sleep(1200);
  // B parado no lugar
  await B.evaluate((t) => { const { player } = window.__ninjapunk; player.position.set(t.x, t.y, t.z); player.velocity.set(0, 0, 0); }, target);
}
const hpB1 = await until(B, (h0) => {
  const hp = window.__ninjapunk.combat.local.fighter.hp;
  return hp < h0 ? hp : null;
}, hpB0, 10);
check(hpB1 != null, 'golpe de A tira vida de B (na máquina de B)', `${hpB0} -> ${hpB1?.toFixed?.(1)}`);
const seenHp = await until(A, (h0) => {
  const r = [...window.__ninjapunk.net.remotes.values()][0];
  return r.actor.fighter.hp < h0 ? r.actor.fighter.hp : null;
}, hpB0, 10);
check(seenHp != null, 'A vê a vida de B cair', `${seenHp}`);

// peça destruída: B perde o braço direito na máquina dele; A vê o esqueleto no lugar
await B.evaluate(() => {
  const { combat, net } = window.__ninjapunk;
  const srcA = [...net.remotes.values()][0].actor;
  combat.local.fighter.invulnT = 0;
  combat._damage(srcA, combat.local, { dmg: 9999, kind: 'shot', parryable: false, part: 'armR' });
});
const seenBroken = await until(A, () => {
  const r = [...window.__ninjapunk.net.remotes.values()][0];
  const rig = r.player.rig;
  return r.actor.fighter.broken('armR') && rig.partGroups.esqD.some((c) => c.visible) && rig.partGroups.bracoD.every((c) => !c.visible) && r.actor.stats.abilities[3] === null ? 'esqueleto' : null;
}, null, 10);
if (!seenBroken) console.log(await A.evaluate(() => { const r = [...window.__ninjapunk.net.remotes.values()][0]; const g = r.player.rig.partGroups; return JSON.stringify({ part: r.actor.fighter.part, esq: g.esqD.map((c) => c.visible), braco: g.bracoD.map((c) => c.visible), ab: r.actor.stats?.abilities?.[3]?.name ?? null, ph: r.last?.ph }); }));
check(!!seenBroken, 'A vê o braço de B virar esqueleto (sem habilidade 3)', seenBroken);

// morte: B morre pelo golpe de A -> placar
await B.evaluate(() => {
  const { combat, net } = window.__ninjapunk;
  const srcA = [...net.remotes.values()][0].actor;
  combat.local.fighter.invulnT = 0;
  combat.local.fighter.absorb = 0;
  combat._damage(srcA, combat.local, { dmg: 9999, kind: 'shot', parryable: false, part: 'head' });
});
const score = await until(A, () => {
  const n = window.__ninjapunk.net;
  const me = n.scores.find((s) => s[0] === n.client.id);
  return me && me[1] >= 1 ? JSON.stringify(n.scores) : null;
});
check(!!score, 'morte de B vira abate de A no placar', score);
check(!!(await until(A, () => [...window.__ninjapunk.net.remotes.values()][0].actor.fighter.dead)), 'A vê B caído');
check(!!(await until(B, () => !window.__ninjapunk.combat.local.fighter.dead, null, 40)), 'B renasce');

// caixa: B anda até uma caixa do servidor
const box = await until(B, () => {
  const n = window.__ninjapunk.net;
  const p = window.__ninjapunk.player.position;
  const bx = [...n.boxes.values()].filter((b) => !b.fall).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
  return bx ? { id: bx.id, x: bx.x, z: bx.z } : null;
});
check(!!box, 'B recebe as caixas do servidor', box?.id);
if (box) {
  await B.evaluate((b) => {
    const { player, physics } = window.__ninjapunk;
    const y = physics.floorAt(b.x, b.z, physics.terrain(b.x, b.z) + 2).y;
    player.position.set(b.x, y, b.z);
    player.velocity.set(0, 0, 0);
  }, box);
  const gone = await until(B, (id) => !window.__ninjapunk.net.boxes.has(id), box.id, 20);
  check(!!gone, 'B pega a caixa (servidor confirma)');
  if (!gone) console.log('  debug', JSON.stringify(await B.evaluate((b) => { const { player, physics, net } = window.__ninjapunk; const p = player.position; return { p: [p.x, p.y, p.z].map((v) => +v.toFixed(2)), terr: +physics.terrain(p.x, p.z).toFixed(2), box: net.boxes.get(b.id), picking: [...net.picking], dead: net.me.fighter.dead, phase: net.phase }; }, box)));
  check(!!(await until(A, (id) => !window.__ninjapunk.net.boxes.has(id), box.id, 10)), 'a caixa some também para A');
}

// C entra pela ponte do lobby (como se a rede bloqueasse a conexão direta)
const C = await open('Charlie', `room=${code}&p2p=relay`);
check((await until(C, () => window.__ninjapunk.net?.room?.code)) === code, 'C entra pela ponte do lobby');
check((await C.evaluate(() => window.__ninjapunk.net.session.mode)) === 'ponte', 'C está pela ponte', await C.evaluate(() => window.__ninjapunk.net.session.mode));
check((await B.evaluate(() => window.__ninjapunk.net.session.mode)) === 'direto', 'B está ligado direto (WebRTC)');
check((await A.evaluate(() => window.__ninjapunk.net.session.role)) === 'host', 'A é o anfitrião');
check(!!(await until(C, () => window.__ninjapunk.net.remotes.size === 2 && [...window.__ninjapunk.net.remotes.values()].every((r) => r.last))), 'C vê A e B');

// D só assiste (?watch=): não ocupa vaga, vê os três, a câmera segue um deles e troca com E / F
const D = await open('Delta', `watch=${code}`);
check((await until(D, () => window.__ninjapunk.net?.room && window.__ninjapunk.spectating && window.__ninjapunk.net.spectator ? window.__ninjapunk.net.room.code : null)) === code, 'D entra só para assistir');
check(!!(await until(D, () => window.__ninjapunk.net.remotes.size === 3 && [...window.__ninjapunk.net.remotes.values()].every((r) => r.last))), 'D vê A, B e C');
check((await A.evaluate(() => window.__ninjapunk.net.remotes.size)) === 2, 'D não aparece como jogador para A');
check(!!(await until(A, () => window.__ninjapunk.net.watchers === 1)), 'A sabe que 1 pessoa assiste');
check((await D.evaluate(() => window.__ninjapunk.net.scores.length)) === 3, 'placar de D só tem os jogadores');
const follow = await until(D, () => {
  const { spectator, camera } = window.__ninjapunk;
  const t = spectator.target();
  if (!t) return null;
  const d = camera.position.distanceTo(t.player.position);
  return d < 20 ? { id: t.id, d: +d.toFixed(1) } : null;
}, null, 20);
check(!!follow, 'câmera de D segue um jogador', JSON.stringify(follow));
await D.evaluate(() => window.__ninjapunk.input.pressed.add('KeyE'));
const next = await until(D, (id) => {
  const t = window.__ninjapunk.spectator.target();
  return t && t.id !== id ? t.id : null;
}, follow?.id, 5);
check(!!next, 'E troca o jogador seguido');
await D.evaluate(() => window.__ninjapunk.input.pressed.add('KeyV'));
const view = await until(D, () => {
  const { spectator, camCtrl } = window.__ninjapunk;
  const t = spectator.target();
  return spectator.mode === 'view' && t && Math.abs(camCtrl.yaw - t.cam.yaw) < 1e-6 ? 'view' : null;
}, null, 5);
check(view === 'view', 'V usa a visão do jogador (yaw dele)');
const c0 = await D.evaluate(() => {
  const { input, camera } = window.__ninjapunk;
  input.pressed.add('KeyF');
  return camera.position.toArray();
});
await sleep(300);
await D.evaluate(() => window.__ninjapunk.input.keys.add('KeyW'));
await sleep(2500); // headless roda a poucos quadros por segundo (dt limitado a 50 ms): segura mais tempo
const c1 = await D.evaluate(() => {
  const { input, camera, spectator } = window.__ninjapunk;
  input.keys.delete('KeyW');
  return { mode: spectator.mode, p: camera.position.toArray() };
});
const moved = Math.hypot(c1.p[0] - c0[0], c1.p[2] - c0[2]);
check(c1.mode === 'free' && moved > 3, 'F: câmera livre anda com W', `${moved.toFixed(1)} m`);
const quiet = await D.evaluate(() => ({ sent: window.__ninjapunk.net.stats.sent, hidden: !window.__ninjapunk.player.group.visible }));
check(quiet.sent === 0 && quiet.hidden, 'D não manda estado e não tem boneco', JSON.stringify(quiet));
await D.evaluate(() => window.__ninjapunk.input.pressed.add('KeyF'));
await sleep(1500);
await D.screenshot({ path: 'screenshots/mp-spec.png' });

await sleep(2500); // um retrato da sala chega a todos
const before = await B.evaluate(() => {
  const n = window.__ninjapunk.net;
  return { id: n.client.id, scores: n.scores, phase: n.phase };
});
const deathsB = before.scores.find((x) => x[0] === before.id)?.[2];

// A fecha a aba: B (há mais tempo na sala) assume e C reconecta nele
await browsers[0].close();
const roleB = await until(B, () => window.__ninjapunk.net.session.role === 'host' && window.__ninjapunk.net.room ? 'host' : null, null, 40);
check(roleB === 'host', 'A sai -> B vira o anfitrião');
const backC = await until(C, (idB) => {
  const n = window.__ninjapunk.net;
  const r = n.remotes.get(idB);
  return n.status === 'online' && r && r.last && n.room ? n.room.code : null;
}, before.id, 50);
check(backC === code, 'C volta para a mesma sala, agora no PC de B', backC);
const after = await B.evaluate(() => {
  const n = window.__ninjapunk.net;
  return { id: n.client.id, scores: n.scores, phase: n.phase };
});
const backD = await until(D, (idB) => {
  const n = window.__ninjapunk.net;
  return n.status === 'online' && n.spectator && n.remotes.get(idB)?.last && n.room ? n.room.code : null;
}, before.id, 50);
check(backD === code, 'D continua assistindo depois da troca de anfitrião', backD);
check(after.id === before.id, 'B mantém o mesmo id', `${before.id} -> ${after.id}`);
check(after.scores.find((x) => x[0] === after.id)?.[2] === deathsB && after.phase === before.phase, 'placar e fase mantidos', JSON.stringify(after));
await B.screenshot({ path: 'screenshots/mp-b.png' });

check(problems.length === 0, 'console limpo', problems.slice(0, 6).join('\n'));
const st = await B.evaluate(() => window.__ninjapunk.net.stats);
console.log('pacotes B', JSON.stringify(st));
for (const b of browsers) await b.close().catch(() => {});
await srv.close();
console.log(failed ? `\n${failed} falha(s)` : '\n✓ multiplayer ok');
process.exit(failed ? 1 : 0);
