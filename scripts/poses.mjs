// Folha de poses do ninja (com o dev rodando): força cada modo de movimento no jogador e
// fotografa de lado. Gera screenshots/pose-*.png; a montagem fica em screenshots/poses.png.
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-proxy-server'], defaultViewport: { width: 960, height: 720 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(process.env.URL || 'http://localhost:5173/?seed=12345&play', { waitUntil: 'load' });
await page.waitForSelector('#loading.done', { timeout: 120000 });
await page.waitForFunction(() => window.__ninjapunk.chunks.pending === 0, { timeout: 120000 });
fs.mkdirSync('screenshots', { recursive: true });

// acha uma parede alta perto do jogador para as poses de parede
await page.evaluate(() => {
  const n = window.__ninjapunk;
  const p = n.player.position;
  const list = [];
  n.chunks.collidersNear(p.x, p.z, 1, list);
  const ok = list.filter((o) => o.kind !== 'ramp' && o.y1 - o.y0 > 10 && o.hx > 3 && o.hz > 3 && o.y0 < n.world.getGroundHeight(o.x, o.z) + 1);
  ok.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
  const o = ok[0];
  // face local -z: ponto e normal no mundo
  const lx = 0;
  const lz = -o.hz - 0.46;
  const wx = o.x + lx * o.c + lz * o.s;
  const wz = o.z - lx * o.s + lz * o.c;
  const nx = 0 * o.c + -1 * o.s;
  const nz = -0 * o.s + -1 * o.c;
  window.__wall = { x: wx, z: wz, nx, nz, base: o.y0, top: o.y1 };
  window.__base = { x: p.x, z: p.z }; // ponto de spawn: rua aberta
  document.getElementById('hud').classList.add('hidden');
  document.getElementById('status').style.display = 'none';
});

const poses = ['corrida', 'andar', 'slide', 'mortal', 'bullet', 'planando', 'balanco', 'ganchos', 'wallrun', 'escalando'];
for (const name of poses) {
  await page.evaluate((name) => {
    const n = window.__ninjapunk;
    const pl = n.player;
    const W = window.__wall;
    const s = pl.state;
    const reset = () => {
      Object.assign(s, { slide: false, roll: 0, glide: false, latch: false, crawl: false, wallRun: false, bullet: 0, flip: 0 });
      pl.cables.detachAll();
    };
    reset();
    const onWall = name === 'escalando' || name === 'wallrun';
    const base = window.__base;
    const tx = onWall ? -W.nz : 1;
    const tz = onWall ? W.nx : 0; // direção do movimento
    const g = (x, z) => n.physics.floorAt(x, z, 1e9).y;
    let t = 0;
    pl.update = function (dt, input, cam, physics) {
      t += dt;
      const v = this.velocity;
      const p = this.position;
      reset();
      switch (name) {
        case 'corrida':
        case 'andar': {
          const sp = name === 'corrida' ? 17 : 6;
          v.set(tx * sp, 0, tz * sp);
          p.x = base.x + tx * ((t * sp) % 4);
          p.z = base.z + tz * ((t * sp) % 4);
          p.y = g(p.x, p.z);
          this.onGround = true;
          this.surface = 'terrain';
          break;
        }
        case 'slide':
          s.slide = true;
          v.set(tx * 14, 0, tz * 14);
          p.set(base.x, g(base.x, base.z), base.z);
          this.onGround = true;
          break;
        case 'mortal':
          s.flip = 0.45 - ((t * 0.3) % 0.2) - 0.12;
          v.set(tx * 6, 2, tz * 6);
          p.set(base.x, g(base.x, base.z) + 1.6, base.z);
          this.onGround = false;
          break;
        case 'bullet':
          s.bullet = 0.4;
          v.set(tx * 18, 9, tz * 18);
          p.set(base.x, g(base.x, base.z) + 2, base.z);
          this.onGround = false;
          break;
        case 'planando':
          s.glide = true;
          v.set(tx * 10, -3, tz * 10);
          p.set(base.x, g(base.x, base.z) + 3, base.z);
          this.onGround = false;
          break;
        case 'balanco':
          p.set(base.x, g(base.x, base.z) + 5, base.z);
          this.cables.swing.attached = true;
          this.cables.swing.anchor.set(p.x + tx * 3, p.y + 14, p.z + tz * 3);
          v.set(tx * 14, -1, tz * 14);
          this.onGround = false;
          break;
        case 'ganchos':
          p.set(base.x, g(base.x, base.z) + 4, base.z);
          this.cables.hooks[0].attached = this.cables.hooks[1].attached = true;
          this.cables.hooks[0].anchor.set(p.x + tx * 18 + W.nx * 6, p.y + 10, p.z + tz * 18 + W.nz * 6);
          this.cables.hooks[1].anchor.set(p.x + tx * 18 - W.nx * 6, p.y + 10, p.z + tz * 18 - W.nz * 6);
          this.cables.gassing = true;
          v.set(tx * 16, 3, tz * 16);
          this.onGround = false;
          break;
        case 'wallrun':
          s.wallRun = true;
          s.wallMode = 'along';
          s.wallN.x = W.nx;
          s.wallN.z = W.nz;
          s.wallT.x = tx;
          s.wallT.z = tz;
          v.set(tx * 12, 1, tz * 12);
          p.x = W.x + tx * ((t * 12) % 5);
          p.z = W.z + tz * ((t * 12) % 5);
          p.y = W.base + 3;
          this.onGround = false;
          break;
        case 'escalando':
          s.crawl = true;
          s.wallN.x = W.nx;
          s.wallN.z = W.nz;
          s.wallT.x = tx;
          s.wallT.z = tz;
          v.set(0, 4.2, 0);
          p.set(W.x, W.base + 2 + ((t * 4.2) % 3), W.z);
          this.onGround = false;
          break;
      }
      this.animator.update(dt, physics, cam);
    };
    // câmera de lado
    const side = name === 'escalando' || name === 'wallrun';
    const cx = side ? W.nx * 0.6 + tx * 0.8 : 0;
    const cz = side ? W.nz * 0.6 + tz * 0.8 : 1;
    n.camCtrl.yaw = Math.atan2(cx, cz);
    n.camCtrl.pitch = name === 'escalando' ? 0.05 : 0.12;
    n.camCtrl.distance = 4.2;
  }, name);
  await new Promise((r) => setTimeout(r, name === 'corrida' || name === 'andar' ? 5200 : 4500));
  await page.screenshot({ path: `screenshots/pose-${name}.png` });
  console.log('pose', name);
}
await browser.close();
