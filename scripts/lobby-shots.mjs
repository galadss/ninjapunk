// Capturas do lobby e de cada peça na prévia 3D (com o dev rodando). Gera screenshots/lobby*.png e pecas-*.png.
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-proxy-server'], defaultViewport: { width: 1440, height: 860 } });
const page = await browser.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await page.goto(process.env.URL || 'http://localhost:5173/?seed=12345', { waitUntil: 'load' });
await page.waitForSelector('#lobby');
await page.evaluate(() => localStorage.clear());
fs.mkdirSync('screenshots/pecas', { recursive: true });
await new Promise((r) => setTimeout(r, 4000));
await page.screenshot({ path: 'screenshots/lobby.png' });
for (const tab of ['parts', 'weapons', 'gear', 'attrs']) {
  await page.click(`.lb-tabs button[data-tab="${tab}"]`);
  await new Promise((r) => setTimeout(r, 600));
  await page.screenshot({ path: `screenshots/lobby-${tab}.png` });
}
// cada peça: seleciona, congela o giro de frente e recorta a prévia
const shot = async (slot, id, file, yaw = 0.35, cam = 'body') => {
  await page.evaluate((slot, id, yaw, cam) => {
    const lb = window.__ninjapunk.lobby;
    if (['body', 'head', 'armL', 'armR', 'legs'].includes(slot)) lb.profile.look[slot] = id;
    else lb.profile.gear[slot] = id;
    lb._setInspect(['melee', 'sidearm', 'longgun'].includes(slot) ? slot : null);
    lb._changed(true);
    lb.spinV = 0;
    lb.yaw = yaw;
    const C = { head: [2.0, 2.1, 1.85], arm: [1.25, 3.4, 1.12], legs: [0.75, 2.9, 0.5], body: [1.25, 5.2, 0.95] }[cam];
    if (C) {
      lb.cam.position.set(0, C[0], C[1]);
      lb.cam.lookAt(0, C[2], 0);
    }
  }, slot, id, yaw, cam);
  await new Promise((r) => setTimeout(r, 350));
  const el = await page.$('.lb-preview');
  await el.screenshot({ path: file });
};
const cat = await page.evaluate(async () => {
  const m = await import('/src/game/catalog.js');
  return Object.fromEntries(Object.entries(m.CATALOG).map(([k, l]) => [k, l.map((x) => x.id)]).concat([['body', m.BODIES.map((b) => b.id)]]));
});
await page.click('.lb-tabs button[data-tab="look"]');
const camOf = { head: 'head', armL: 'arm', armR: 'arm', legs: 'legs', body: 'body', accessory: 'body' };
const ONLY = process.env.ONLY?.split(',');
for (const [slot, ids] of Object.entries(cat)) {
  if (ONLY && !ONLY.includes(slot)) continue;
  for (const id of ids) {
    const s = slot;
    const yaw = slot === 'accessory' && ['pack', 'cloak', 'spine'].includes(id) ? Math.PI + 0.5 : slot === 'armL' ? -0.9 : slot === 'armR' ? 0.9 : ['melee', 'sidearm', 'longgun'].includes(slot) ? 0.5 : 0.35;
    await shot(s, id, `screenshots/pecas/${slot}-${id}.png`, yaw, camOf[slot] ?? 'none');
  }
}
await page.evaluate(() => window.__ninjapunk.lobby._setInspect(null));
console.log(errs.length ? errs.join('\n') : 'sem erros no console');
await browser.close();
