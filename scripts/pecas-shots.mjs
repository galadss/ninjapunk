// Prints das peças destrutíveis (dev server na 5173): node scripts/pecas-shots.mjs antes.png depois.png
// Quebra o braço direito do jogador, larga uma peça na frente, mostra o aviso e troca segurando F.
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-proxy-server'], defaultViewport: { width: 1400, height: 800 } });
const pg = await b.newPage();
const errs = [];
pg.on('pageerror', (e) => errs.push(String(e)));
await pg.goto('http://localhost:5173/?play&bots=1', { timeout: 60000 });
await pg.waitForSelector('#loading.done', { timeout: 90000 });
await new Promise((r) => setTimeout(r, 3000));
const out = await pg.evaluate(async () => {
  const { combat, supply, player, camCtrl, bots } = window.__ninjapunk;
  const me = combat.local;
  const yaw = camCtrl.yaw;
  const p = player.position;
  supply.dropPart(p.x - Math.sin(yaw) * 1.6, p.z - Math.cos(yaw) * 1.6, { slot: 'armR', id: 'gatling' });
  combat._damage(null, me, { dmg: 9999, kind: 'shot', part: 'armR' });
  combat._damage(null, me, { dmg: 30, kind: 'shot', part: 'head' });
  combat._damage(null, me, { dmg: 40, kind: 'shot', part: 'legs' });
  const bt = bots[0];
  bt.think = () => {};
  bt.player.position.set(p.x - Math.sin(yaw) * 5 + 1, p.y, p.z - Math.cos(yaw) * 5);
  combat._damage(null, bt.actor, { dmg: 9999, kind: 'shot', part: 'armL' });
  await new Promise((r) => setTimeout(r, 1500));
  return { near: combat.partNear?.part, ab3: me.stats.abilities[3], parts: me.fighter.part };
});
console.log(JSON.stringify(out));
await pg.screenshot({ path: process.argv[2] });
// troca segurando F
await pg.keyboard.down('KeyF'); await pg.waitForFunction(() => window.__ninjapunk.combat.fUsed, { timeout: 30000 }).catch(() => {}); console.log(await pg.evaluate(() => JSON.stringify({ fT: window.__ninjapunk.combat.fT, used: window.__ninjapunk.combat.fUsed, keys: [...window.__ninjapunk.input.keys], en: window.__ninjapunk.input.enabled, near: !!window.__ninjapunk.combat.partNear }))); await pg.keyboard.up('KeyF');
await new Promise((r) => setTimeout(r, 800));
console.log(JSON.stringify(await pg.evaluate(() => { const { combat, supply } = window.__ninjapunk; const me = combat.local; return { armR: me.kit.look.armR, hp: me.fighter.part.armR, ab3: me.stats.abilities[3]?.name, parts: [...supply.boxes.values()].filter((b) => b.kind === 'part').map((b) => b.part) }; })));
await pg.screenshot({ path: process.argv[3] });
console.log(errs.join('\n') || 'sem erros');
await b.close();
