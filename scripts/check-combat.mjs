// Teste do combate no navegador (precisa do servidor de dev na 5173): bots aparecem, golpe e tiro
// tiram vida, todas as 60 habilidades rodam sem erro, morrer e renascer funciona.
// Uso: npm run dev (em outro terminal) e depois npm run check:combat
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const URL_ = process.env.URL || 'http://localhost:5173/?play&bots=1';
const CHROME = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1280,720', '--no-proxy-server'],
  defaultViewport: { width: 1280, height: 720 },
});
const page = await browser.newPage();
const problems = [];
page.on('console', (m) => {
  const line = `[${m.type()}] ${m.text()}`;
  if ((m.type() === 'error' || m.type() === 'warn' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(line)) problems.push(line);
});
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// espera em tempo de jogo (no headless o FPS é baixo e o dt é limitado a 50 ms)
const wait = async (sec) => {
  const t0 = await page.evaluate(() => window.__ninjapunk.combat.time);
  for (let i = 0; i < 600; i++) {
    await sleep(100);
    if ((await page.evaluate(() => window.__ninjapunk.combat.time)) - t0 >= sec) return;
  }
};
let failed = 0;
const check = (ok, name, extra = '') => {
  console.log(`${ok ? 'ok' : 'FALHOU'} ${name} ${extra}`);
  if (!ok) failed++;
};

await page.goto(URL_, { waitUntil: 'load', timeout: 60000 });
await page.waitForSelector('#loading.done', { timeout: 90000 });
await sleep(2500);
const n = await page.evaluate(() => window.__ninjapunk.combat.actors.length);
check(n === 2, 'jogador + 1 bot', `(${n})`);

// coloca um bot parado na frente do jogador e vira a câmera para ele
const place = () => page.evaluate(() => {
  const { combat, camCtrl, player, bots } = window.__ninjapunk;
  const b = bots[0];
  b.actor.fighter.respawn();
  b.actor.fighter.invulnT = 0;
  for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft']) b.vin.hold(k, false);
  b.player.state.ninja = false;
  b.think = () => { b.intent.attackHeld = b.intent.attackPressed = b.intent.shield = false; b.intent.abilities.length = 0; };
  const yaw = camCtrl.yaw;
  b.player.position.set(player.position.x - Math.sin(yaw) * 1.8, player.position.y, player.position.z - Math.cos(yaw) * 1.8);
  b.player.velocity.set(0, 0, 0);
  return b.actor.fighter.hp;
});
const hp0 = await place();
await page.evaluate(() => { const i = window.__ninjapunk.input; i.keys.add('Mouse0'); i.pressed.add('Mouse0'); });
await wait(0.06);
await page.evaluate(() => window.__ninjapunk.input.keys.delete('Mouse0'));
await wait(1);
const hp1 = await page.evaluate(() => window.__ninjapunk.bots[0].actor.fighter.hp);
check(hp1 < hp0, 'golpe corpo a corpo tira vida', `${hp0} -> ${hp1.toFixed(1)}`);

// pistola: G troca, segurar o botão atira
await page.keyboard.down('KeyG');
await wait(0.08);
await page.keyboard.up('KeyG');
await wait(0.5);
const slot = await page.evaluate(() => window.__ninjapunk.combat.local.fighter.slot);
check(slot === 'sidearm', 'G saca a pistola', slot);
const hp2 = await place();
await page.evaluate(() => {
  const { camCtrl, bots, player } = window.__ninjapunk;
  const b = bots[0].player.position;
  camCtrl.yaw = Math.atan2(-(b.x - player.position.x), -(b.z - player.position.z));
  camCtrl.pitch = 0.1;
  const i = window.__ninjapunk.input; i.keys.add('Mouse0'); i.pressed.add('Mouse0');
});
for (let k = 0; k < 6; k++) {
  await wait(0.3);
  await page.evaluate(() => window.__ninjapunk.input.pressed.add('Mouse0'));
}
await page.evaluate(() => window.__ninjapunk.input.keys.delete('Mouse0'));
await wait(0.5);
const r = await page.evaluate(() => {
  const { combat, bots } = window.__ninjapunk;
  const g = combat.local.fighter.guns.sidearm;
  return { hp: bots[0].actor.fighter.hp, heat: g.heat, mag: g.mag, shots: g.burst };
});
check(r.hp < hp2, 'tiro de pistola tira vida', `${hp2} -> ${r.hp.toFixed(1)} (calor ${r.heat.toFixed(2)}) ${JSON.stringify(await page.evaluate(() => { const f = window.__ninjapunk.combat.local.fighter; return { stun: f.st.stun, draw: f.drawT, shield: f.shieldUp, dead: f.dead, cool: f.gun()?.cool, aim: window.__ninjapunk.combat.aimTarget?.fighter.name }; }))}`);

// roda e F
await page.evaluate(() => {
  const c = window.__ninjapunk.combat;
  c.localIntent = ((orig) => (dt, w) => orig.call(c, dt, c._wheelTest ? (c._wheelTest--, 1) : w))(c.localIntent);
  c._wheelTest = 1;
});
await wait(0.4);
const s2 = await page.evaluate(() => window.__ninjapunk.combat.local.fighter.slot);
check(s2 === 'longgun', 'roda passa para a pesada', s2);
await page.keyboard.press('KeyF');
await wait(0.4);
const s3 = await page.evaluate(() => window.__ninjapunk.combat.local.fighter.slot);
check(s3 === 'melee', 'F volta ao corpo a corpo', s3);

// todas as habilidades (peças, armas, acessórios), em sequência, com o bot por perto
const abil = await page.evaluate(async () => {
  const { combat } = window.__ninjapunk;
  const mod = await import('/src/game/catalog.js');
  const me = combat.local;
  const list = [...mod.HEADS, ...mod.ARMS, ...mod.LEGS].map((x) => [x.id, x.ability.fx]);
  for (const w of [...mod.MELEE, ...mod.SIDEARMS, ...mod.LONGGUNS, ...mod.ACCESSORIES]) if (w.active) list.push([w.id, w.active.fx]);
  const errs = [];
  let used = 0;
  for (const [id, fx] of list) {
    try {
      me.fighter.dead = false;
      if (combat._ability(me, fx)) used++;
      combat.update(1 / 30, combat._blankIntent());
    } catch (e) {
      errs.push(`${id}: ${e.message}`);
    }
  }
  me.lock = null;
  return { n: list.length, used, errs };
});
check(abil.errs.length === 0, `todas as ${abil.n} habilidades rodam`, `${abil.used} ativadas ${abil.errs.join('; ')}`);

// bots lutando de verdade por alguns segundos
await page.evaluate(() => {
  const { bots, spawnBot } = window.__ninjapunk;
  delete bots[0].think;
  spawnBot();
  spawnBot();
  window.__ninjapunk.player.position.y += 0;
});
await wait(6);
fs.mkdirSync('screenshots', { recursive: true });
await page.screenshot({ path: 'screenshots/combate.png' });

// morrer e renascer
await page.evaluate(() => {
  const me = window.__ninjapunk.combat.local;
  me.fighter.invulnT = 0;
  me.fighter.shieldUp = false;
  me.fighter.absorb = 0;
  me.fighter.takeHit({ dmg: 99999, kind: 'aoe' });
});
await wait(0.2);
const dead = await page.evaluate(() => window.__ninjapunk.combat.local.fighter.dead && document.querySelector('.death').classList.contains('on'));
check(dead, 'derrota aparece');
await wait(4.5);
const alive = await page.evaluate(() => { const f = window.__ninjapunk.combat.local.fighter; return !f.dead && f.hp === f.maxHp; });
check(alive, 'renasce com vida cheia');
await page.screenshot({ path: 'screenshots/combate-2.png' });

// caixas de suprimento: existem perto e pegar dá munição
const sup = await page.evaluate(() => {
  const { supply, player, combat } = window.__ninjapunk;
  const n = supply.boxes.size;
  const b = [...supply.boxes.values()].find((x) => x.kind === 'ammo') ?? [...supply.boxes.values()][0];
  if (!b) return { n };
  combat.local.fighter.guns.sidearm.reserve = 0;
  player.position.set(b.x, window.__ninjapunk.physics.terrain(b.x, b.z) + 0.05, b.z);
  player.velocity.set(0, 0, 0);
  return { n, kind: b.kind, id: b.id };
});
await wait(0.3);
const after = await page.evaluate((id) => ({ gone: !window.__ninjapunk.supply.boxes.has(id), marks: document.querySelectorAll('.smark').length, toast: document.querySelector('.ctoast').textContent }), sup.id);
check(sup.n > 0 && after.gone, 'caixa de suprimento aparece e é pega', `${sup.n} caixas · ${sup.kind} · ${after.toast}`);

// hunt: alvo a ~400 m, A* no worker, trilha de setas, minimapa com blocos
await page.evaluate(() => {
  const { bots, player, hunt, combat } = window.__ninjapunk;
  const b = bots[0];
  b.think = () => {};
  for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft']) b.vin.hold(k, false);
  b.actor.fighter.respawn();
  b.player.position.set(player.position.x + 300, player.position.y + 30, player.position.z + 260);
  b.player.velocity.set(0, 0, 0);
  hunt.setTarget(b.actor);
});
let hr = null;
for (let i = 0; i < 60 && !(hr && hr.plans > 0 && hr.arrows > 0); i++) {
  await sleep(500);
  hr = await page.evaluate(() => {
    const { hunt, minimap, player } = window.__ninjapunk;
    return { plans: hunt.stats.plans, ms: Math.round(hunt.stats.ms), cells: hunt.stats.cells, found: hunt.found, pts: hunt.path.length / 2, arrows: hunt.arrows.count, rem: Math.round(hunt.remaining(player.position)), tiles: [...minimap.tiles.values()].filter((t) => t.canvas).length };
  });
}
check(hr.found && hr.arrows > 10 && hr.rem >= 390, 'hunt acha caminho e desenha a trilha', JSON.stringify(hr));
await page.keyboard.press('KeyM');
await wait(0.5);
const mapOpen = await page.evaluate(() => document.querySelector('.bigmap').classList.contains('on') && document.querySelectorAll('.bm-row').length);
check(mapOpen >= 1, 'M abre o mapa grande com a lista de jogadores', String(mapOpen));
await page.screenshot({ path: 'screenshots/mapa.png' });
await page.keyboard.press('KeyM');
await wait(0.3);
await page.screenshot({ path: 'screenshots/hunt.png' });

check(problems.length === 0, 'console limpo', problems.slice(0, 8).join('\n'));
await browser.close();
process.exit(failed ? 1 : 0);
