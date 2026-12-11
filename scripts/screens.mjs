// Tira capturas de pontos de interesse de cada arquétipo (com o dev rodando).
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-proxy-server'], defaultViewport: { width: 1280, height: 720 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(process.env.URL || 'http://localhost:5173/?seed=12345&play', { waitUntil: 'load' });
await page.waitForSelector('#loading.done', { timeout: 120000 });
fs.mkdirSync('screenshots', { recursive: true });
const spots = JSON.parse(process.argv[2]);
for (const s of spots) {
  await page.evaluate((s) => {
    const n = window.__ninjapunk;
    n.player.position.set(s.x, n.world.getGroundHeight(s.x, s.z) + (s.up || 0), s.z);
    n.player.velocity.set(0, 0, 0);
    n.camCtrl.yaw = s.yaw ?? 0.8;
    n.camCtrl.pitch = s.pitch ?? 0.25;
    n.camCtrl.distance = s.dist ?? 9;
  }, s);
  await page.waitForFunction(() => window.__ninjapunk.chunks.pending === 0, { timeout: 120000 });
  await new Promise((r) => setTimeout(r, 2500));
  await page.screenshot({ path: `screenshots/${s.name}.png` });
  console.log(s.name, await page.evaluate(() => document.getElementById('stats').innerText.split('\n')[1]));
}
await browser.close();
