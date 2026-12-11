// Prints da cúpula do mapa finito: cria uma sala pelo menu com mapa pequeno, leva o jogador perto
// da borda e fotografa de dentro e de fora; confere o dano fora quando a partida vale.
// Precisa do npm run dev (5173) e do npm run server (8787). Uso: node scripts/arena-shots.mjs
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const BASE = process.env.URL || 'http://localhost:5173/';
const SERVER = process.env.SERVER || 'localhost:8787';
const CHROME = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-proxy-server', '--window-size=1280,720'], defaultViewport: { width: 1280, height: 720 } });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(`${BASE}?server=${SERVER}&menu=mp`, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('done'), { timeout: 120000 });
await page.evaluate(() => localStorage.setItem('ninjapunk.profile.v1', JSON.stringify({ v: 2, name: 'Cupula' })));
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('done'), { timeout: 120000 });
const click = async (sel) => {
  await page.waitForSelector(sel, { visible: true, timeout: 15000 });
  await page.click(sel);
  await wait(200);
};
await click('[data-to="create"]');
await click('[data-bind="create.map"][data-v="small"]');
fs.mkdirSync('screenshots', { recursive: true });
await page.screenshot({ path: 'screenshots/arena-criar.png' });
await click('[data-act="cr-go"]');
await page.waitForFunction(() => window.__ninjapunk?.net?.arena, { timeout: 30000 });
const ar = await page.evaluate(() => window.__ninjapunk.net.arena);
console.log('arena', JSON.stringify(ar));
const place = async (d, look) =>
  page.evaluate(
    ({ d, look, ar }) => {
      const n = window.__ninjapunk;
      const x = ar.x + ar.r + d;
      const z = ar.z;
      n.player.position.set(x, n.physics.terrain(x, z) + 30, z);
      n.player.velocity.set(0, 0, 0);
      n.camCtrl.yaw = look; // olha para a cúpula
      n.camCtrl.pitch = 0.05;
    },
    { d, look, ar },
  );
await place(-90, -Math.PI / 2);
await wait(9000);
await page.screenshot({ path: 'screenshots/arena-dentro.png' });
await place(30, Math.PI / 2);
await wait(6000);
await page.screenshot({ path: 'screenshots/arena-fora.png' });
// partida valendo: fora perde vida (o relógio do servidor volta a fase para aquecimento a cada 5 s, então
// roda o passo da cúpula direto)
const hp = await page.evaluate(() => {
  const n = window.__ninjapunk;
  const f = n.combat.local.fighter;
  const h0 = f.hp;
  n.net.phase = 'match';
  for (let i = 0; i < 10; i++) n.net._arenaTick(0.5);
  return [h0, f.hp, f.maxHp];
});
console.log('vida fora por 5 s', hp.map(Math.round).join(' -> '), '(máx', Math.round(hp[2]), ')');
await place(400, Math.PI / 2);
const back = await page.evaluate(({ ar }) => {
  const n = window.__ninjapunk;
  n.net.phase = 'match';
  n.net._arenaTick(0.1);
  return Math.hypot(n.player.position.x - ar.x, n.player.position.z - ar.z) - ar.r;
}, { ar });
console.log('400 m fora é empurrado para', Math.round(back), 'm');
console.log(errs.length ? `erros: ${errs.join(' | ')}` : 'sem erros na página');
await browser.close();
