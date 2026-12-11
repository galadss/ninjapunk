// Abre a cidade num Chrome headless, anda com o jogador por alguns chunks
// e falha se aparecer qualquer erro/aviso no console ou erro de página.
// Uso: npm run dev (em outro terminal) e depois npm run check
//      URL=http://localhost:5173 CHROME=/caminho/do/chrome npm run check
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const URL_ = process.env.URL || 'http://localhost:5173/?play';
const CHROME =
  process.env.CHROME ||
  ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
   '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
   'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1280,720', '--no-proxy-server'],
  defaultViewport: { width: 1280, height: 720 },
});
const page = await browser.newPage();
const problems = [];
const ignored = [];
// Ruído do Chrome headless com GL por software (aparece até numa página WebGL vazia)
const HEADLESS_NOISE = /GL Driver Message .*GPU stall due to ReadPixels/;
const logs = [];
page.on('console', (m) => {
  const line = `[${m.type()}] ${m.text()}`;
  logs.push(line);
  if (m.type() === 'error' || m.type() === 'warn' || m.type() === 'warning') {
    (HEADLESS_NOISE.test(line) ? ignored : problems).push(line);
  }
});
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
page.on('requestfailed', (r) => problems.push(`[requestfailed] ${r.url()} ${r.failure()?.errorText}`));

await page.goto(URL_, { waitUntil: 'load', timeout: 60000 });
await page.waitForSelector('#loading.done', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2500));
fs.mkdirSync('screenshots', { recursive: true });
if (!process.env.NO_SHOTS) await page.screenshot({ path: 'screenshots/01-inicio.png' });

// corre para frente por ~8s (atravessa chunks -> testa carregamento e reciclagem)
await page.keyboard.down('ShiftLeft');
await page.keyboard.down('KeyW');
await new Promise((r) => setTimeout(r, 8000));
// pulo, salto duplo e bullet jump no meio da corrida
await page.keyboard.press('Space');
await new Promise((r) => setTimeout(r, 300));
await page.keyboard.press('Space');
await new Promise((r) => setTimeout(r, 1500));
await page.keyboard.down('ControlLeft');
await page.keyboard.press('Space');
await page.keyboard.up('ControlLeft');
await new Promise((r) => setTimeout(r, 1500));
await page.keyboard.up('KeyW');
await page.keyboard.up('ShiftLeft');
await new Promise((r) => setTimeout(r, 1500));
if (!process.env.NO_SHOTS) await page.screenshot({ path: 'screenshots/02-depois-de-correr.png' });

const state = await page.evaluate(() => {
  const n = window.__ninjapunk;
  return {
    pos: n.player.position.toArray().map((v) => +v.toFixed(1)),
    active: n.chunks.active.size,
    generated: n.chunks.stats.generated,
    recycled: n.chunks.stats.recycled,
    calls: n.renderer.info.render.calls,
    surface: n.player.surface,
    hud: document.getElementById('stats').innerText,
  };
});
// teleporta longe para forçar recentralização completa
await page.evaluate(() => {
  const n = window.__ninjapunk;
  // teleporta para outra cidade (recentralização completa: recicla todos os slots)
  const p = n.player.position;
  p.set(p.x + 1500, 0, p.z - 900);
  p.y = n.world.getGroundHeight(p.x, p.z) + 1;
});
await page.waitForFunction(() => window.__ninjapunk.chunks.pending === 0, { timeout: 120000 });
await new Promise((r) => setTimeout(r, 1500));
if (!process.env.NO_SHOTS) await page.screenshot({ path: 'screenshots/03-teleporte.png' });
const after = await page.evaluate(() => {
  const n = window.__ninjapunk;
  return { active: n.chunks.active.size, pending: n.chunks.pending, recycled: n.chunks.stats.recycled, workerMs: +n.chunks.stats.workerMs.toFixed(1), region: document.getElementById('region').innerText };
});

console.log('Estado:', JSON.stringify(state, null, 2));
console.log('Após teleporte:', JSON.stringify(after));
console.log('Logs do console:', logs.length ? '\n  ' + logs.join('\n  ') : '(nenhum)');
await browser.close();

if (problems.length) {
  console.error(`\n✗ ${problems.length} problema(s) no console:\n  ` + problems.join('\n  '));
  process.exit(1);
}
if (ignored.length) console.log(`(${ignored.length} aviso(s) do driver de GL por software do Chrome headless ignorados)`);
console.log('\n✓ Nenhum erro ou aviso no console.');
