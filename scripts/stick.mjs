// Tiras de quadros em "boneco de palito" (sem navegador para a animação; o Chrome só fotografa
// o SVG): caminhada, trote, sprint, corrida ninja, pulo parado e pulo correndo, vistos de lado e
// de frente. Serve para conferir as poses com as tabelas do estudo de biomecânica.
// Gera screenshots/ciclos-palito.png.
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { Vector3 } from 'three';
import { Player } from '../src/player/player.js';
import { Physics } from '../src/player/physics.js';

const world = { getGroundHeight: () => 0, groundGradient: () => ({ x: 0, z: 0 }) };
const phys = new Physics(world, { collidersNear: (x, z, r, out) => ((out.length = 0), out) });
const cam = { yaw: Math.PI, pitch: 0.2, lookDir: (o) => o.set(0, -0.2, 1).normalize() };
const DT = 1 / 120;

function makeSim() {
  const pl = new Player();
  const st = { t: 0, z: 0, y: 0, vy: 0, sp: 0 };
  const reset = () => Object.assign(pl.state, { slide: false, roll: 0, glide: false, latch: false, crawl: false, wallRun: false, bullet: 0, flip: 0 });
  const step = (air) => {
    reset();
    if (st.bullet > 0) {
      pl.state.bullet = st.bullet;
      st.bullet -= DT;
    }
    st.z += st.sp * DT;
    if (air && st.landedAt === undefined) {
      st.vy -= 26 * DT;
      st.y += st.vy * DT;
      if (st.y <= 0) {
        pl.state.impact = -st.vy;
        st.landedAt = st.t;
        st.y = 0;
        st.vy = 0;
      }
    }
    pl.state.landed = st.landedAt !== undefined ? Math.max(0, 0.25 - (st.t - st.landedAt)) : 0;
    pl.position.set(0, st.y, st.z);
    pl.velocity.set(0, st.y > 0 ? st.vy : 0, st.sp);
    pl.onGround = st.y <= 0;
    pl.surface = 'terrain';
    phys.gather(0, st.z, 4);
    pl.animator.update(DT, phys, cam);
    st.t += DT;
  };
  return { pl, st, step };
}

// pontos do esqueleto em coordenadas do mundo
const _v = new Vector3();
function skeleton(pl) {
  const r = pl.rig;
  const w = (o, x = 0, y = 0, z = 0) => o.localToWorld(_v.set(x, y, z)).clone();
  const chain = [];
  const spine = [w(r.hips), w(r.spine0), w(r.spine1), w(r.chest), w(r.neck), w(r.head), w(r.head, 0, 0.22, 0)];
  chain.push({ pts: spine, side: 0 });
  for (const l of r.legs) chain.push({ pts: [w(r.hips, l.s * 0.1, -0.05, 0), w(l.thigh), w(l.shin), w(l.foot), w(l.toe), w(l.toe, 0, 0, 0.065)], heel: w(l.foot, 0, -0.075, -0.06), side: l.s });
  for (const a of r.arms) chain.push({ pts: [w(r.chest, 0, 0.2, 0), w(a.clav), w(a.upper), w(a.fore), w(a.hand), w(a.hand, 0, -0.09, 0)], side: a.s });
  chain.push({ pts: [w(r.hips, 0.1, -0.05, 0), w(r.hips, -0.1, -0.05, 0)], side: 0 });
  chain.push({ pts: [w(r.chest, 0.2, 0.2, 0), w(r.chest, -0.2, 0.2, 0)], side: 0 });
  return chain;
}

// SVG de um quadro: vista lateral (z -> direita) e frontal (x -> direita)
function frameSvg(chain, cx, cy, view) {
  const S = 110;
  const px = (p) => (view === 'side' ? (p.z - cx) * S + 90 : (-(p.x - cx)) * S + 90);
  const py = (p) => 250 - (p.y - cy) * S;
  let out = `<line x1="0" x2="180" y1="${250 + cy * S}" y2="${250 + cy * S}" stroke="#555"/>`;
  for (const c of chain) {
    // perna/braço do lado +x em azul, do lado −x em laranja; tronco branco
    const col = c.side > 0 ? '#4aa3ff' : c.side < 0 ? '#ff9a3c' : '#eee';
    const d = c.pts.map((p, i) => `${i ? 'L' : 'M'}${px(p).toFixed(1)} ${py(p).toFixed(1)}`).join(' ');
    out += `<path d="${d}" fill="none" stroke="${col}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (c.heel) out += `<path d="M${px(c.pts[3]).toFixed(1)} ${py(c.pts[3]).toFixed(1)} L${px(c.heel).toFixed(1)} ${py(c.heel).toFixed(1)} L${px(c.pts[4]).toFixed(1)} ${py(c.pts[4]).toFixed(1)}" fill="none" stroke="${col}" stroke-width="2"/>`;
  }
  const head = chain[0].pts[5];
  out += `<circle cx="${px(head).toFixed(1)}" cy="${(py(head) - 12).toFixed(1)}" r="11" fill="none" stroke="#eee" stroke-width="2"/>`;
  return `<svg width="180" height="290" style="background:#1b1b22">${out}</svg>`;
}

const rows = [];
const gaits = [
  ['Caminhada 1,5 m/s', 1.5],
  ['Trote 3,5 m/s', 3.5],
  ['Sprint 16 m/s (corrida normal)', 16],
  ['Corrida ninja 42 m/s', 42],
];
for (const [label, sp] of gaits) {
  const { pl, st, step } = makeSim();
  st.sp = sp;
  for (let i = 0; i < 240; i++) step(false);
  const a = pl.animator;
  const side = [];
  const front = [];
  for (let k = 0; k < 8; k++) {
    const u = k / 8;
    for (let i = 0; i < 4000; i++) {
      const b = a.phase;
      step(false);
      const c = a.phase;
      if (b <= c ? b < u && c >= u : b < u || c >= u) break;
    }
    const ch = skeleton(pl);
    side.push({ svg: frameSvg(ch, pl.position.z, 0, 'side'), cap: `${Math.round(u * 100)}%` });
    front.push({ svg: frameSvg(ch, pl.position.x, 0, 'front'), cap: `${Math.round(u * 100)}%` });
  }
  rows.push({ label: `${label} · de lado (0% = pé azul pousa)`, frames: side });
  rows.push({ label: `${label} · de frente`, frames: front });
}
for (const [label, sp] of [['Pulo parado (19,5 m/s para cima)', 0], ['Pulo correndo (16 m/s)', 16]]) {
  const { pl, st, step } = makeSim();
  st.sp = sp;
  for (let i = 0; i < 240; i++) step(false);
  if (sp > 0) {
    const a = pl.animator;
    for (let i = 0; i < 4000; i++) {
      const b = a.phase;
      step(false);
      if (b < 0.15 && a.phase >= 0.15) break;
    }
  }
  st.vy = 19.5;
  st.y = 0.01;
  st.t = 0;
  st.landedAt = undefined;
  const frames = [];
  for (const t of [0.02, 0.08, 0.3, 0.75, 1.2, 1.42, 1.58, 1.7]) {
    while (st.t < t) step(true);
    frames.push({ svg: frameSvg(skeleton(pl), pl.position.z, pl.position.y, 'side'), cap: `${t.toFixed(2)} s · ${st.y > 0 ? `${st.y.toFixed(1)} m` : 'chão'}` });
  }
  rows.push({ label: `${label} · de lado (câmera acompanha a altura)`, frames });
}

// voo balístico: bullet jump (39 m/s para a frente, 20 m/s para cima) e pulo na corrida ninja
for (const [label, sp, vy, bullet] of [['Bullet jump (39 m/s à frente, 20 m/s para cima)', 39, 20, 0.6], ['Pulo na corrida ninja (42 m/s)', 42, 19.5, 0]]) {
  const { pl, st, step } = makeSim();
  st.sp = sp;
  for (let i = 0; i < 240; i++) step(false);
  st.vy = vy;
  st.y = 0.01;
  st.t = 0;
  st.bullet = bullet;
  st.landedAt = undefined;
  const frames = [];
  for (const t of [0.05, 0.2, 0.4, 0.6, 0.9, 1.2, 1.4, 1.5]) {
    while (st.t < t) step(true);
    frames.push({ svg: frameSvg(skeleton(pl), pl.position.z, pl.position.y, 'side'), cap: `${t.toFixed(2)} s · ${pl.animator.mode} · ${st.y > 0 ? `${st.y.toFixed(1)} m` : 'chão'}` });
  }
  rows.push({ label: `${label} · de lado`, frames });
}

const html = `<html><body style="margin:0;background:#111;color:#ddd;font:13px sans-serif">${rows
  .map((r) => `<div style="padding:6px 8px">${r.label}</div><div style="display:flex;gap:2px">${r.frames.map((f) => `<div style="text-align:center">${f.svg}<div>${f.cap}</div></div>`).join('')}</div>`)
  .join('')}</body></html>`;
fs.mkdirSync('screenshots', { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--no-proxy-server'] });
const page = await browser.newPage();
await page.setViewport({ width: 1470, height: 100 });
await page.setContent(html, { waitUntil: 'load' });
await page.screenshot({ path: 'screenshots/ciclos-palito.png', fullPage: true });
await browser.close();
console.log('screenshots/ciclos-palito.png');
