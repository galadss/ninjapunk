// Teste do áudio no navegador (precisa do servidor de dev na 5173): o som liga no primeiro clique,
// todas as receitas tocam sem erro e fazem barulho de verdade, as vozes voltam a zero (sem
// vazamento), trilha e ambiência reagem ao jogo, opções de acessibilidade aplicam e as
// onomatopeias aparecem na tela.
// Uso: npm run dev (em outro terminal) e depois npm run check:audio
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const URL_ = process.env.URL || 'http://localhost:5173/?play&bots=2';
const CHROME = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1280,720', '--no-proxy-server', '--autoplay-policy=no-user-gesture-required'],
  defaultViewport: { width: 1280, height: 720 },
  protocolTimeout: 600000,
});
const page = await browser.newPage();
const problems = [];
page.on('console', (m) => {
  const line = `[${m.type()}] ${m.text()}`;
  if ((m.type() === 'error' || m.type() === 'warn' || m.type() === 'warning') && !/GPU stall due to ReadPixels|AudioContext was not allowed/.test(line)) problems.push(line);
});
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, name, extra = '') => {
  console.log(`${ok ? 'ok' : 'FALHOU'} ${name} ${extra}`);
  if (!ok) failed++;
};

await page.goto(URL_, { waitUntil: 'load', timeout: 60000 });
await page.waitForSelector('#loading.done', { timeout: 90000 });
await sleep(1500);
await page.mouse.click(640, 360); // gesto: libera o AudioContext
await sleep(800);
const st = await page.evaluate(() => {
  const E = window.__ninjapunk.audio.E;
  return { ready: E.ready, state: E.ctx?.state, music: !!window.__ninjapunk.audio.music, amb: !!window.__ninjapunk.audio.amb };
});
check(st.ready && st.state === 'running', 'contexto de áudio ligado no clique', JSON.stringify(st));
check(st.music && st.amb, 'trilha e ambiência criadas');

// medidor de volume na saída
await page.evaluate(() => {
  const E = window.__ninjapunk.audio.E;
  const an = E.ctx.createAnalyser();
  an.fftSize = 2048;
  E.mono.connect(an);
  window.__meter = () => {
    const b = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(b);
    let s = 0;
    for (const x of b) s += x * x;
    return Math.sqrt(s / b.length);
  };
});

// todas as receitas
const rec = await page.evaluate(async () => {
  const { audio } = window.__ninjapunk;
  const E = audio.E;
  const m = await import('/src/audio/synth.js');
  const R = m.R;
  const errs = [];
  const loud = {};
  const fx = ['scan', 'nova', 'barrier', 'stealth', 'buff', 'heal', 'decoy', 'shot', 'turret', 'shieldUp', 'blink', 'leap', 'dash', 'grab', 'mine', 'zip', 'smoke', 'reflect', 'drone', 'stream', 'zone'];
  const list = [
    ...m.SHOT_IDS.map((id) => [`shot:${id}`, R.shot(id, 1)]),
    ...fx.map((t) => [`abl:${t}`, R.ability({ type: t, radius: 5, count: 3, homing: 1, stun: 1 })]),
    ...['blade', 'dual', 'great', 'staff', 'chain', 'claw', 'spear', 'fan'].map((k) => [`swing:${k}`, R.swing({ kind: k, heavy: true })]),
    ['step', R.step({ bulk: 1.38, surface: 'roof', speed: 16 })], ['land', R.land(25)], ['jump', R.jump()], ['airJump', R.airJump()],
    ['bullet', R.bullet()], ['roll', R.roll()], ['slide', R.slide()], ['wallrun', R.wallrun()], ['grab', R.grab()], ['hook', R.hook(true)],
    ['release', R.release()], ['dodge', R.dodge()], ['ninja', R.ninja(true)], ['noStamina', R.noStamina()], ['glide', R.glide()],
    ['hit', R.hit({ kind: 'melee', heavy: true, crit: true, head: true })], ['block', R.block()], ['parry', R.parry()], ['shieldBreak', R.shieldBreak()],
    ['partBroken', R.partBroken()], ['dry', R.dry()], ['reload', R.reload({ kind: 'mag', dur: 1.2 })], ['vent', R.reload({ kind: 'vent', dur: 1 })],
    ['overheat', R.overheat()], ['impact', R.impact({ size: 0.1 })], ['bounce', R.bounce()], ['explode', R.explode(5)], ['vortex', R.vortex()],
    ['tinnitus', R.tinnitus()], ['hitMarker', R.hitMarker(true, true)], ['hurt', R.hurt(1)], ['death', R.death()], ['respawn', R.respawn()],
    ['heartbeat', R.heartbeat()], ['lockWarn', R.lockWarn()], ['abilityReady', R.abilityReady(1)], ['pickup', R.pickup()], ['partSwap', R.partSwap()],
    ['uiMove', R.uiMove()], ['uiConfirm', R.uiConfirm()], ['uiBack', R.uiBack()], ['stinger', R.stinger('win')], ['voice', R.voice({ head: 'oni', mood: 'hurt' })],
  ];
  // silencia música e ambiente para medir só a receita
  E.duckMusic.gain.value = 0;
  E.duckAmb.gain.value = 0;
  E.duckMusic.gain.setValueAtTime(0, E.now);
  E.duckAmb.gain.setValueAtTime(0, E.now);
  E.duck = () => {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // cada receita renderizada fora de tempo real (OfflineAudioContext): mede o pico de verdade
  for (const [name, r] of list) {
    try {
      const ctx = new OfflineAudioContext(1, 44100 * 1.6, 44100);
      const F = { ctx, white: E.white, pink: E.pink, brown: E.brown, now: 0 };
      const out = ctx.createGain();
      out.connect(ctx.destination);
      r(F, out, 0.01);
      const buf = await ctx.startRendering();
      const d = buf.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
      loud[name] = peak;
      if (!Number.isFinite(peak)) errs.push(`${name}: NaN`);
      if (peak > 4) errs.push(`${name}: estoura (${peak.toFixed(2)})`);
    } catch (e) {
      errs.push(`${name}: ${e.message}`);
    }
  }
  // e tocadas no motor de verdade (3D) para pegar erro de ligação
  for (const [name, r] of list.slice(0, 12)) {
    if (!E.play(r, { pos: window.__ninjapunk.player.position.clone().setX(window.__ninjapunk.player.position.x + 5) })) errs.push(`${name}: não tocou no motor`);
  }
  return { errs, loud, n: list.length };
});
check(rec.errs.length === 0, `${rec.n} receitas tocam sem erro`, rec.errs.join('; '));
if (process.env.VERBOSE) console.log(Object.entries(rec.loud).sort((a, b) => a[1] - b[1]).map(([k, v]) => `${k} ${v.toFixed(3)}`).join(' | '));
const quiet = Object.entries(rec.loud).filter(([, v]) => v < 0.01).map(([k]) => k);
check(quiet.length === 0, 'receitas fazem som de verdade (pico na saída)', quiet.length ? `quietas: ${quiet.join(', ')}` : '');

// vozes voltam ao normal (sem vazamento de nós)
await sleep(4000);
const voices = await page.evaluate(() => ({ v: window.__ninjapunk.audio.E.voices, h: window.__ninjapunk.audio.E.hrtf }));
check(voices.v <= 12 && voices.h <= 8, 'vozes liberadas depois de tocar (só sobram as da partida rolando)', JSON.stringify(voices));

// jogo de verdade: eventos do combate e do movimento chegam ao áudio e às onomatopeias
await page.evaluate(() => {
  const s = window.__ninjapunk.settings;
  s.set('audio.onomato', 2);
  s.set('audio.soundViz', true);
});
const live = await page.evaluate(async () => {
  const { audio, combat, onomato } = window.__ninjapunk;
  const E = audio.E;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let played = 0;
  const play = E.play.bind(E);
  E.play = (...a) => {
    const r = play(...a);
    if (r) played++;
    return r;
  };
  const me = combat.local;
  const bot = combat.actors.find((a) => a !== me);
  // tiro meu com arma pesada, golpe de espada no bot, parry, explosão
  me.fighter.switchTo('longgun');
  const { sfx } = await import('/src/audio/bus.js');
  sfx.emit('fire', { a: me, w: me.fighter.weapon(), mult: 1 });
  if (bot) {
    sfx.emit('fire', { a: bot, w: bot.fighter.stats.sidearm, mult: 1 });
    combat._damage(me, bot, { dmg: 5, kind: 'melee', parryable: true, heavy: true });
    sfx.emit('explode', { at: bot.pos.clone(), r: 5 });
  }
  me.player.event = 'gancho';
  sfx.emit('land', { pl: me.player, impact: 25 });
  await sleep(300);
  const onos = document.querySelectorAll('#onomato .ono').length;
  return { played, onos, voices: E.voices };
});
check(live.played >= 5, 'eventos do jogo tocam sons', JSON.stringify(live));
check(live.onos >= 2, 'onomatopeias aparecem na tela', `(${live.onos})`);

// trilha muda de estado em combate
await sleep(2500);
const lv = await page.evaluate(() => ({ level: window.__ninjapunk.audio.music.level, want: window.__ninjapunk.audio.music.want }));
check(lv.want === 3, 'trilha pede o estado de combate depois de lutar', JSON.stringify(lv));

// opções
const opt = await page.evaluate(() => {
  const { settings, audio } = window.__ninjapunk;
  settings.set('audio.mono', true);
  settings.set('audio.dynamic', 0);
  settings.set('audio.softHighs', true);
  settings.set('audio.master', 50);
  const E = audio.E;
  const r = { mono: E.mono.channelCount, th: E.comp.threshold.value, shelf: E.shelf.gain.value };
  settings.reset('audio.');
  return r;
});
check(opt.mono === 1 && opt.th <= -30 && opt.shelf < 0, 'mono, faixa dinâmica e agudos suaves aplicam', JSON.stringify(opt));

// alguns segundos de partida com bots sem erros
await sleep(5000);
check(problems.length === 0, 'console sem erros', problems.slice(0, 5).join('\n'));
await browser.close();
console.log(failed ? `\n${failed} falha(s)` : '\ntudo certo');
process.exit(failed ? 1 : 0);
