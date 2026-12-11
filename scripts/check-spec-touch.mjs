// E3: espectador no celular. A cria a partida rápida; um "celular" (toque, tela deitada) abre ?watch=
// e usa só a barra de toque: troca de câmera, arrasta para girar, analógico na câmera livre.
// Uso: npm run dev (em outro terminal) e depois node scripts/check-spec-touch.mjs
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { startServer } from '../server/node.js';

const port = 19000 + Math.floor(Math.random() * 900);
const srv = await startServer({ port, quiet: true });
const BASE = process.env.URL || 'http://localhost:5173/';
const CHROME = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const browsers = [];
const args = ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-proxy-server', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-features=WebRtcHideLocalIpsWithMdns'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const problems = [];
const check = (ok, name, extra = '') => {
  console.log(`${ok ? 'ok' : 'FALHOU'} ${name} ${extra}`);
  if (!ok) failed++;
};
const until = async (page, fn, arg, sec = 30) => {
  for (let i = 0; i < sec * 5; i++) {
    const v = await page.evaluate(fn, arg).catch(() => null);
    if (v) return v;
    await sleep(200);
  }
  return null;
};
async function open(label, query, phone) {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: true, args: [...args, `--window-size=${phone ? '800,360' : '960,540'}`] });
  browsers.push(b);
  const page = await b.newPage();
  if (phone) {
    await page.emulate({ viewport: { width: 800, height: 360, deviceScaleFactor: 1, isMobile: true, hasTouch: true, isLandscape: true }, userAgent: 'Mozilla/5.0 (Linux; Android 15) Mobile' });
    const cdp = await page.createCDPSession();
    await cdp.send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
  } else await page.setViewport({ width: 960, height: 540 });
  page.on('pageerror', (e) => problems.push(`${label} ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`${label} ${m.text()}`));
  await page.evaluateOnNewDocument((name) => localStorage.setItem('ninjapunk.profile.v1', JSON.stringify({ v: 2, name })), label);
  await page.goto(`${BASE}?play&server=localhost:${port}&${query}`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('#loading.done', { timeout: 120000 });
  return page;
}

const A = await open('Alfa', 'mp');
const code = await until(A, () => window.__ninjapunk.net?.room?.code);
check(!!code, 'A cria a sala', code);
const P = await open('Celular', `watch=${code}`, true);
const touch = await P.evaluate(() => ({ coarse: matchMedia('(pointer: coarse)').matches, fine: matchMedia('(any-pointer: fine)').matches, preset: window.__ninjapunk.CONFIG.viewRadius }));
console.log('  mídia', JSON.stringify(touch));
check(touch.preset === 2, 'celular liga o preset leve sozinho', `viewRadius ${touch.preset}`);
const fol = await until(P, () => window.__ninjapunk.spectating && window.__ninjapunk.spectator.target()?.name, null, 60);
if (!fol) console.log('  debug', await P.evaluate(() => { const n = window.__ninjapunk.net; return JSON.stringify({ sp: window.__ninjapunk.spectating, room: n.room?.code, rem: [...n.remotes.values()].map((r) => [r.name, !!r.last, r.away, r.buf.length]), recv: n.stats.recv, mode: window.__ninjapunk.spectator.mode }); }));
check(!!fol, 'celular assiste e segue A', fol);
const bar = await P.evaluate(() => {
  const el = document.querySelector('.spechud .sp-touch');
  const r = el.getBoundingClientRect();
  return getComputedStyle(el).display !== 'none' && r.width > 0 && r.right <= innerWidth && r.bottom <= innerHeight;
});
check(bar, 'barra de toque aparece dentro da tela');
await P.tap('.sp-touch [data-act="mode"]');
check((await P.evaluate(() => window.__ninjapunk.spectator.mode)) === 'view', 'toque em câmera: visão do jogador');
await P.tap('.sp-touch [data-act="mode"]');
check((await P.evaluate(() => window.__ninjapunk.spectator.mode)) === 'free', 'toque de novo: câmera livre');
// arrastar à direita gira; analógico à esquerda anda
const y0 = await P.evaluate(() => window.__ninjapunk.spectator.yaw);
await P.touchscreen.touchStart(600, 150);
for (let i = 1; i <= 8; i++) {
  await P.touchscreen.touchMove(600 - i * 15, 150);
  await sleep(60);
}
await P.touchscreen.touchEnd();
await sleep(400);
const y1 = await P.evaluate(() => window.__ninjapunk.spectator.yaw);
check(Math.abs(y1 - y0) > 0.1, 'arrastar gira a câmera', `${(y1 - y0).toFixed(2)} rad`);
const c0 = await P.evaluate(() => window.__ninjapunk.camera.position.toArray());
await P.touchscreen.touchStart(120, 280);
await P.touchscreen.touchMove(120, 230);
await sleep(2500);
const joy = await P.evaluate(() => ({ ...window.__ninjapunk.spectator.joy, p: window.__ninjapunk.camera.position.toArray() }));
await P.screenshot({ path: 'screenshots/spec-touch-free.png' });
await P.touchscreen.touchEnd();
const moved = Math.hypot(joy.p[0] - c0[0], joy.p[2] - c0[2]);
check(joy.f > 0.5 && moved > 2, 'analógico anda na câmera livre', `f ${joy.f.toFixed(2)} · ${moved.toFixed(1)} m`);
await P.tap('.sp-touch [data-act="mode"]');
await sleep(1500);
await P.screenshot({ path: 'screenshots/spec-touch.png' });
await P.tap('.sp-touch [data-act="menu"]');
check(!!(await until(P, () => window.__ninjapunk.shell.screen === 'pause', null, 5)), 'botão ☰ abre o menu');
check(problems.length === 0, 'console limpo', problems.slice(0, 4).join('\n'));
for (const b of browsers) await b.close().catch(() => {});
await srv.close();
console.log(failed ? `\n${failed} falha(s)` : '\n✓ espectador no toque ok');
process.exit(failed ? 1 : 0);
