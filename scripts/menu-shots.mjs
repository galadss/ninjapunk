// Fotos das telas de menu (título, principal, personagem, editor com toggle de giro, single
// player, multiplayer, salas, criar sala, opções, quem somos, pausa). Precisa do npm run dev
// (e do npm run server para a lista de salas). Uso: node scripts/menu-shots.mjs [pasta]
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const BASE = process.env.URL || 'http://127.0.0.1:5173/';
const OUT = process.argv[2] || 'screenshots/menus';
fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1440,820', '--no-proxy-server'],
  defaultViewport: { width: 1440, height: 820 },
});
const page = await browser.newPage();
const problems = [];
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warn') && !/GPU stall|ReadPixels/.test(m.text()) && problems.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => {
  await wait(700);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('  foto', name);
};
const click = async (sel) => {
  await page.waitForSelector(sel, { visible: true, timeout: 15000 });
  await page.click(sel);
};

await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.evaluate(() => localStorage.clear());
await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('done'), { timeout: 120000 });
await shot('01-titulo');
await page.keyboard.press('Enter');
await shot('02-principal-sem-personagem');
await click('[data-to="chars"]');
await shot('03-personagem-vazio');
await click('[data-act="char-new"]');
await wait(1500);
await shot('04-editor-auto');
// arrasta o modelo: pausa o giro automático
const box = await (await page.$('.lb-preview')).boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
for (let i = 0; i < 8; i++) await page.mouse.move(box.x + box.width / 2 + i * 15, box.y + box.height / 2, { steps: 2 });
await page.mouse.up();
await page.mouse.move(box.x + box.width + 300, box.y + 20);
await wait(400);
await shot('05-editor-pausado');
await click('.lb-tabs [data-tab="parts"]');
await page.evaluate(() => document.querySelectorAll('.lb-card[data-slot="armR"]')[2].click());
await wait(900);
await shot('06-editor-mostra-braco-direito');
await page.evaluate(() => document.querySelectorAll('.lb-card[data-slot="head"]')[3].click());
await wait(1200);
await shot('07-editor-mostra-cabeca');
await click('.spin-toggle [data-spin="manual"]');
await shot('08-editor-manual');
await page.$eval('.lb-name input', (el) => { el.value = 'Raijin'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await click('.lb-play');
await wait(800);
await shot('09-personagem-lista');
await click('[data-act="char-dup"]');
await wait(800);
await click('[data-act="back"]');
await shot('10-principal');
await click('[data-to="sp"]');
await shot('11-single-player');
await click('[data-act="back"]');
await click('[data-to="mp"]');
await shot('12-multiplayer');
await click('[data-to="rooms"]');
await wait(1500);
await shot('13-salas');
await click('[data-act="back"]');
await click('[data-to="create"]');
await shot('14-criar-sala');
await click('[data-act="back"]');
await click('[data-act="back"]');
await click('[data-to="options"]');
await shot('15-opcoes-audio');
await click('[data-tab="gfx"]');
await shot('16-opcoes-grafico');
await click('[data-tab="input"]');
await shot('17-opcoes-controle');
await click('[data-act="back"]');
await click('[data-to="about"]');
await shot('18-quem-somos');
await click('[data-act="back"]');
await click('[data-to="sp"]');
await click('[data-act="sp-bots-go"]');
await wait(2500);
const st = await page.evaluate(() => ({ bots: window.__ninjapunk.bots.length, shell: window.__ninjapunk.shell.open }));
console.log('  no jogo:', JSON.stringify(st));
await shot('19-jogo');
await page.keyboard.press('KeyP');
await shot('20-pausa');
await page.keyboard.press('Escape');
await wait(300);
console.log('  depois do Esc, menu aberto?', await page.evaluate(() => window.__ninjapunk.shell.open));
console.log(problems.length ? `PROBLEMAS:\n${problems.join('\n')}` : '  sem erros no console');
await browser.close();
