// Prints do Rei da montanha: cria uma sala pelo menu (modo colina, mapa pequeno) e fotografa a
// colina de longe (feixe), de perto no telhado e o minimapa expandido.
// Precisa do npm run dev (5173) e do npm run server (8787). Uso: node scripts/hill-shots.mjs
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
await page.evaluate(() => localStorage.setItem('ninjapunk.profile.v1', JSON.stringify({ v: 2, name: 'Rei' })));
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('done'), { timeout: 120000 });
const click = async (sel) => {
  await page.waitForSelector(sel, { visible: true, timeout: 15000 });
  await page.click(sel);
  await wait(200);
};
await click('[data-to="create"]');
await click('[data-bind="create.mode"][data-v="koth"]');
await click('[data-bind="create.map"][data-v="small"]');
fs.mkdirSync('screenshots', { recursive: true });
await page.screenshot({ path: 'screenshots/hill-criar.png' });
await click('[data-act="cr-go"]');
await page.waitForFunction(() => window.__ninjapunk?.net?.modeState?.hill, { timeout: 30000 });
const h = await page.evaluate(() => window.__ninjapunk.net.modeState.hill);
console.log('colina', JSON.stringify(h));
const place = async (x, y, z, look, pitch) =>
  page.evaluate(
    ({ x, y, z, look, pitch }) => {
      const n = window.__ninjapunk;
      n.player.position.set(x, y, z);
      n.player.velocity.set(0, 0, 0);
      n.camCtrl.yaw = look;
      n.camCtrl.pitch = pitch;
    },
    { x, y, z, look, pitch },
  );
// de longe: 350 m ao sul e 150 m acima do telhado, olhando para a colina
await place(h.x, h.y + 150, h.z + 350, 0, 0.25);
await page.keyboard.press("KeyH");
await wait(9000);
await page.screenshot({ path: 'screenshots/hill-longe.png' });
// no telhado
await place(h.x + 3, h.y + 0.5, h.z + 3, Math.PI * 0.25, 0.35);
await wait(7000);
await page.screenshot({ path: 'screenshots/hill-perto.png' });
console.log('estado', JSON.stringify(await page.evaluate(() => window.__ninjapunk.net.modeState)));
console.log('faixa', await page.evaluate(() => document.querySelector('.nethud')?.innerText));
console.log(errs.length ? `erros: ${errs.join(' | ')}` : 'sem erros na página');
await browser.close();
