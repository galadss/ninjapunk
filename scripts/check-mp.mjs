// Teste do multiplayer com dois navegadores (precisa do servidor de dev na 5173; o servidor
// multiplayer sobe aqui mesmo numa porta livre): A entra na partida rápida, B entra pelo código,
// um vê o outro andando, o golpe de A tira vida de B (decidido na máquina de B), a morte vira
// placar, e as caixas do servidor somem para os dois quando alguém pega.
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
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=960,540', '--no-proxy-server', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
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

// morte: B morre pelo golpe de A -> placar
await B.evaluate(() => {
  const { combat, net } = window.__ninjapunk;
  const srcA = [...net.remotes.values()][0].actor;
  combat.local.fighter.invulnT = 0;
  combat.local.fighter.absorb = 0;
  combat._damage(srcA, combat.local, { dmg: 9999, kind: 'shot', parryable: false });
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

// B sai: A vê sair
await B.close();
check(!!(await until(A, () => window.__ninjapunk.net.remotes.size === 0 || [...window.__ninjapunk.net.remotes.values()][0].away, null, 15)), 'B fecha a aba -> A vê a queda');
await A.screenshot({ path: 'screenshots/mp-a.png' });

check(problems.length === 0, 'console limpo', problems.slice(0, 6).join('\n'));
const st = await A.evaluate(() => window.__ninjapunk.net.stats);
console.log('pacotes A', JSON.stringify(st));
for (const b of browsers) await b.close();
await srv.close();
console.log(failed ? `\n${failed} falha(s)` : '\n✓ multiplayer ok');
process.exit(failed ? 1 : 0);
