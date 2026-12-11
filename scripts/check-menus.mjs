// Teste dos menus num Chrome headless: título → menu, criar personagem, single player com bots,
// pausa (P / Esc), continuar sessão, multiplayer pelo menu (partida rápida, criar sala, entrar com
// código), erro com servidor desligado e o toggle de giro do editor.
// Precisa do npm run dev (5173) e do npm run server (8787). Uso: npm run check:menus
//      URL=http://127.0.0.1:5173/ SERVER=127.0.0.1:8787 npm run check:menus
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const BASE = process.env.URL || 'http://localhost:5173/';
const SERVER = process.env.SERVER || 'localhost:8787';
const CHROME = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const args = ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-proxy-server', '--window-size=1280,720'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, name, extra = '') => {
  console.log(`${c ? 'ok' : 'FALHOU'} ${name} ${extra}`);
  if (!c) failed++;
};

async function open(query = '') {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args, defaultViewport: { width: 1280, height: 720 } });
  const page = await browser.newPage();
  page.problems = [];
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warn') && !/GPU stall|ReadPixels|WebSocket connection/.test(m.text()) && page.problems.push(m.text()));
  page.on('pageerror', (e) => page.problems.push(e.message));
  await page.goto(`${BASE}?server=${SERVER}${query}`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('done'), { timeout: 120000 });
  return { browser, page };
}
const click = async (page, sel) => {
  await page.waitForSelector(sel, { visible: true, timeout: 15000 });
  await page.click(sel);
  await wait(150);
};
const state = (page) =>
  page.evaluate(() => {
    const n = window.__ninjapunk;
    return { screen: n.shell.screen, open: n.shell.open, chars: n.store.list.length, bots: n.bots.length, room: n.net?.room?.code ?? null, modal: document.querySelector('.sh-modal:not(.hidden) h2')?.textContent ?? null };
  });

// ---------- solo ----------
const ONLY = process.env.ONLY; // solo | online | offline
if (!ONLY || ONLY === 'solo') {
  const { browser, page } = await open('');
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('done'), { timeout: 120000 });
  let s = await state(page);
  ok(s.screen === 'title' && s.open, 'abre no título');
  await page.keyboard.press('Enter');
  await wait(200);
  ok((await state(page)).screen === 'main', 'Enter vai ao menu principal');
  await click(page, '[data-to="sp"]');
  await click(page, '[data-act="sp-bots-go"]');
  s = await state(page);
  ok(s.modal === 'Crie um personagem', 'sem personagem, jogar pede para criar um');
  await click(page, '.sh-modal [data-act="modal-ok"]');
  ok((await state(page)).screen === 'editor', 'abre o editor de personagem novo');
  // toggle de giro
  const auto0 = await page.evaluate(() => window.__ninjapunk.shell.editor.spin.auto);
  await click(page, '.spin-toggle [data-spin="manual"]');
  const man = await page.evaluate(() => ({ auto: window.__ninjapunk.shell.editor.spin.auto, saved: JSON.parse(localStorage.getItem('ninjapunk.settings.v1'))['preview.autoSpin'] }));
  ok(auto0 === true && man.auto === false && man.saved === false, 'toggle passa para manual e salva');
  await click(page, '.spin-toggle [data-spin="auto"]');
  await page.evaluate(() => document.querySelector('.lb-tabs [data-tab="parts"]').click());
  await page.evaluate(() => document.querySelectorAll('.lb-card[data-slot="armL"]')[1].click());
  await wait(3500);
  const yaw = await page.evaluate(() => window.__ninjapunk.shell.editor.spin.focusT && Math.atan2(Math.sin(window.__ninjapunk.shell.editor.spin.yaw), Math.cos(window.__ninjapunk.shell.editor.spin.yaw)));
  ok(yaw !== null && Math.abs(yaw + 0.95) < 0.25, 'escolher o braço esquerdo vira o modelo para ele', yaw?.toFixed(2));
  await page.$eval('.lb-name input', (el) => { el.value = 'Teste'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(page, '.lb-play');
  s = await state(page);
  ok(s.chars === 1 && s.screen === 'sp', 'salvou o personagem e voltou ao single player', JSON.stringify(s));
  await page.evaluate(() => { const b = [...document.querySelectorAll('[data-act="sp-bots"][data-d="-1"]')][0]; b.click(); });
  await click(page, '[data-act="sp-bots-go"]');
  await wait(2500);
  s = await state(page);
  ok(!s.open && s.bots === 2, 'treino com 2 bots começa', JSON.stringify(s));
  await page.keyboard.press('KeyP');
  await wait(200);
  ok((await state(page)).screen === 'pause', 'P abre a pausa');
  const t0 = await page.evaluate(() => window.__ninjapunk.player.position.toArray());
  await page.keyboard.press('Escape');
  await wait(300);
  ok(!(await state(page)).open, 'Esc na pausa volta ao jogo');
  await page.keyboard.press('KeyP');
  await click(page, '[data-act="leave"]');
  ok((await state(page)).screen === 'main', 'Menu principal pela pausa');
  await click(page, '[data-to="sp"]');
  ok(!!(await page.$('[data-act="sp-cont"]')), 'Continuar aparece com a sessão salva', JSON.stringify(t0.map((v) => +v.toFixed(1))));
  ok(!page.problems.length, 'console limpo (solo)', page.problems.join(' | '));
  await browser.close();
}

// ---------- multiplayer pelo menu ----------
if (!ONLY || ONLY === 'online') {
  const A = await open('&menu=mp');
  const B = await open('&menu=mp');
  for (const { page } of [A, B]) await page.evaluate(() => localStorage.setItem('ninjapunk.profile.v1', JSON.stringify({ v: 2, name: 'Menu' + Math.floor(Math.random() * 99) })));
  // personagem migrado do perfil antigo: recarrega para o store ler
  for (const x of [A, B]) {
    await x.page.reload({ waitUntil: 'load' });
    await x.page.waitForFunction(() => document.getElementById('loading')?.classList.contains('done'), { timeout: 120000 });
  }
  ok((await state(A.page)).chars === 1, 'perfil antigo vira o primeiro personagem');
  await click(A.page, '[data-to="create"]');
  await A.page.type('[data-bind="create.name"]', 'Sala teste');
  await click(A.page, '[data-act="cr-go"]');
  await A.page.waitForFunction(() => window.__ninjapunk?.net?.room, { timeout: 30000 }).catch((e) => console.log('  aviso:', e.message));
  console.log('  url A:', A.page.url());
  const sa = await state(A.page);
  ok(!!sa.room && !sa.open, 'criar sala entra no jogo', sa.room);
  await click(B.page, '[data-to="rooms"]');
  await B.page.waitForFunction((code) => [...document.querySelectorAll('[data-act="room-join"]')].some((b) => b.dataset.code === code), { timeout: 10000 }, sa.room).catch(() => {});
  const listed = await B.page.evaluate((code) => !!document.querySelector(`[data-act="room-join"][data-code="${code}"]`), sa.room);
  ok(listed, 'sala aparece em Salas abertas');
  await click(B.page, '[data-act="back"]');
  await click(B.page, '[data-to="code"]');
  await B.page.type('[data-bind="code.code"]', sa.room.toLowerCase());
  await click(B.page, '[data-act="code-go"]');
  await B.page.waitForFunction(() => window.__ninjapunk.net?.room, { timeout: 20000 }).catch(() => {});
  const sb = await state(B.page);
  ok(sb.room === sa.room && !sb.open, 'entrar com código (minúsculas viram maiúsculas)', sb.room);
  await click(B.page, 'canvas').catch(() => {});
  await B.page.keyboard.press('KeyP');
  await wait(200);
  const sp = await state(B.page);
  ok(sp.screen === 'pause' && sp.open && !!sp.room, 'pausa no online mantém a conexão', JSON.stringify(sp));
  ok(!A.page.problems.length && !B.page.problems.length, 'console limpo (online)', [...A.page.problems, ...B.page.problems].join(' | '));
  await A.browser.close();
  await B.browser.close();
}

// ---------- servidor desligado ----------
if (!ONLY || ONLY === 'offline') {
  const { browser, page } = await open('&menu=mp');
  await page.evaluate(() => {
    localStorage.setItem('ninjapunk.profile.v1', JSON.stringify({ v: 2, name: 'Sem servidor' }));
    const u = new URL(location.href);
    u.searchParams.set('server', '127.0.0.1:9');
    history.replaceState(null, '', u);
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('done'), { timeout: 120000 });
  await click(page, '[data-act="mp-quick"]');
  await page.waitForFunction(() => document.querySelector('.sh-modal:not(.hidden) h2')?.textContent === 'Não deu para entrar', { timeout: 15000 }).catch(() => {});
  const s = await state(page);
  ok(s.modal === 'Não deu para entrar' && s.open && !(await page.evaluate(() => !!window.__ninjapunk.net)), 'servidor desligado mostra o erro e volta ao menu', s.modal);
  await browser.close();
}

console.log(failed ? `\n${failed} falha(s)` : '\n✓ menus ok');
process.exit(failed ? 1 : 0);
