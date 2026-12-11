// Mira com arma de fogo (sem navegador para a animação; o Chrome só fotografa o SVG): boneco de
// palito parado mirando em várias direções com pistola e arma longa, visto de cima e de lado.
// Mede o erro entre o eixo do cano e a linha boca -> alvo (deve ser ~0°).
// Gera screenshots/mira-palito.png. Uso: node scripts/aim-shots.mjs
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { Vector3 } from 'three';
import { Player } from '../src/player/player.js';
import { Physics } from '../src/player/physics.js';
import { applyAppearance, setActiveWeapon } from '../src/player/appearance.js';
import { defaultProfile } from '../src/game/stats.js';
import { CombatPose, gunInfo } from '../src/game/combat/combatPose.js';

const world = { getGroundHeight: () => 0, groundGradient: () => ({ x: 0, z: 0 }) };
const phys = new Physics(world, { collidersNear: (x, z, r, out) => ((out.length = 0), out) });
const cam = { yaw: Math.PI, pitch: 0.2, lookDir: (o) => o.set(0, -0.2, 1).normalize() };
const DT = 1 / 120;
const _v = new Vector3();

function sim(slot, target, o = {}) {
  const body = o.body ?? 'medium';
  const pl = new Player();
  const prof = defaultProfile();
  prof.look.body = body;
  if (o.id) prof.gear[slot] = o.id;
  applyAppearance(pl.rig, prof, pl.animator);
  setActiveWeapon(pl.rig, slot);
  const a = { fighter: { slot, dead: false, reload: o.reload ?? null, shieldUp: false, inCombat: true }, aim: target.clone(), player: pl, atk: null, chargeT: 0 };
  a.pose = new CombatPose(a);
  pl.combatPose = (rig, dt, mode) => a.pose.apply(rig, dt, mode, 0);
  pl.combatAim = (rig, dt, mode) => a.pose.aim(rig, dt, mode);
  pl.faceYaw = Math.atan2(target.x, target.z);
  const vel = o.vel ?? new Vector3();
  for (let i = 0; i < 180; i++) {
    if (o.reload) o.reload.t = (o.reloadP ?? 0.5) * o.reload.dur * Math.min(1, i / 120);
    pl.position.addScaledVector(vel, DT);
    if (!o.vel) pl.position.set(0, 0, 0);
    a.aim.copy(target).add(pl.position);
    pl.velocity.copy(vel);
    pl.onGround = true;
    pl.surface = 'terrain';
    phys.gather(0, 0, 4);
    pl.animator.update(DT, phys, cam);
  }
  const gun = pl.rig.weapons[slot].main;
  const info = gunInfo(gun);
  const m = gun.localToWorld(info.muzzle.clone());
  const tail = gun.localToWorld(new Vector3(info.muzzle.x, info.muzzle.y - 0.3, info.muzzle.z));
  const axis = m.clone().sub(tail).normalize();
  const want = a.aim.clone().sub(m).normalize();
  const err = (Math.acos(Math.min(1, axis.dot(want))) * 180) / Math.PI;
  return { pl, m, tail, err, aim: a.aim.clone() };
}

function skeleton(pl) {
  const r = pl.rig;
  const w = (o, x = 0, y = 0, z = 0) => o.localToWorld(_v.set(x, y, z)).clone();
  const chain = [];
  chain.push({ pts: [w(r.hips), w(r.spine0), w(r.spine1), w(r.chest), w(r.neck), w(r.head), w(r.head, 0, 0.22, 0)], side: 0 });
  chain.push({ pts: [w(r.head, 0, 0.1, 0), w(r.head, 0, 0.1, 0.18)], side: 0 }); // nariz: para onde a cabeça olha
  for (const l of r.legs) chain.push({ pts: [w(r.hips, l.s * 0.1, -0.05, 0), w(l.thigh), w(l.shin), w(l.foot), w(l.toe)], side: l.s });
  for (const a of r.arms) chain.push({ pts: [w(r.chest, 0, 0.2, 0), w(a.clav), w(a.upper), w(a.fore), w(a.hand), w(a.hand, 0, -0.09, 0)], side: a.s });
  chain.push({ pts: [w(r.chest, 0.2, 0.2, 0), w(r.chest, -0.2, 0.2, 0)], side: 0 });
  return chain;
}

function svg(res, target, view) {
  target = res.aim;
  const c = res.pl.position;
  const S = view === 'top' ? 120 : 110;
  const P = (p) => (view === 'top' ? [90 - (p.x - c.x) * S, 150 - (p.z - c.z) * S] : [60 + (p.z - c.z) * S, 260 - p.y * S]);
  let out = '';
  for (const c of skeleton(res.pl)) {
    const col = c.side > 0 ? '#4aa3ff' : c.side < 0 ? '#ff9a3c' : '#eee';
    out += `<path d="${c.pts.map((p, i) => `${i ? 'L' : 'M'}${P(p)[0].toFixed(1)} ${P(p)[1].toFixed(1)}`).join(' ')}" fill="none" stroke="${col}" stroke-width="3" stroke-linejoin="round"/>`;
  }
  const [mx, my] = P(res.m);
  const [tx, ty] = P(res.tail);
  const far = res.m.clone().add(target.clone().sub(res.m).normalize().multiplyScalar(3));
  const [fx, fy] = P(far);
  out += `<line x1="${mx}" y1="${my}" x2="${fx}" y2="${fy}" stroke="#ff3355" stroke-dasharray="4 3"/>`;
  out += `<line x1="${tx}" y1="${ty}" x2="${mx}" y2="${my}" stroke="#7CFF6B" stroke-width="5"/>`;
  return `<svg width="180" height="300" style="background:#1b1b22">${out}</svg>`;
}

const targets = [
  ['frente', new Vector3(0, 1.4, 20)],
  ['esquerda 50°', new Vector3(Math.sin(0.87) * 20, 1.4, Math.cos(0.87) * 20)],
  ['direita 50°', new Vector3(-Math.sin(0.87) * 20, 1.4, Math.cos(0.87) * 20)],
  ['cima 35°', new Vector3(0, 1.4 + Math.tan(0.6) * 20, 20)],
  ['baixo 30°', new Vector3(0, 1.4 - Math.tan(0.52) * 8, 8)],
  ['perto (3 m)', new Vector3(0.4, 0.9, 3)],
];
const rows = [];
let worst = 0;
for (const slot of ['sidearm', 'longgun']) {
  for (const view of ['top', 'side']) {
    const frames = [];
    for (const [label, t] of targets) {
      const r = sim(slot, t);
      worst = Math.max(worst, r.err);
      frames.push({ svg: svg(r, t, view), cap: `${label} · erro ${r.err.toFixed(1)}°` });
    }
    rows.push({ label: `${slot === 'sidearm' ? 'Pistola' : 'Arma longa'} · ${view === 'top' ? 'de cima (frente = para baixo)' : 'de lado'} · verde = cano, vermelho = linha até o alvo`, frames });
  }
}
// posturas por arma, recarga e andando mirando (alvo à frente)
const front = new Vector3(0, 1.4, 20);
const extra = [
  ['Weaver (revólver)', 'sidearm', { id: 'revolver' }],
  ['uma mão (taser)', 'sidearm', { id: 'taser' }],
  ['quadril (rotativa)', 'longgun', { id: 'minigun' }],
  ['recarga pente 40%', 'sidearm', { id: 'revolver', reload: { slot: 'sidearm', kind: 'mag', t: 0, dur: 1.6 }, reloadP: 0.4 }],
  ['recarga célula 45%', 'longgun', { id: 'plasma', reload: { slot: 'longgun', kind: 'vent', t: 0, dur: 1.4 }, reloadP: 0.45 }],
  ['de lado 4 m/s', 'sidearm', { vel: new Vector3(-4, 0, 0) }],
  ['de costas 3 m/s', 'longgun', { vel: new Vector3(0, 0, -3) }],
];
for (const view of ['top', 'side']) {
  const frames = [];
  for (const [label, slot, o] of extra) {
    const r = sim(slot, front, o);
    if (!o.reload) worst = Math.max(worst, r.err);
    frames.push({ svg: svg(r, front, view), cap: `${label}${o.reload ? '' : ` · ${r.err.toFixed(1)}°`}` });
  }
  rows.push({ label: `Posturas, recarga e movimento · ${view === 'top' ? 'de cima' : 'de lado'}`, frames });
}
console.log(`maior erro cano x alvo: ${worst.toFixed(2)}°`);
const html = `<html><body style="margin:0;background:#111;color:#ddd;font:13px sans-serif">${rows
  .map((r) => `<div style="padding:6px 8px">${r.label}</div><div style="display:flex;gap:2px">${r.frames.map((f) => `<div style="text-align:center">${f.svg}<div>${f.cap}</div></div>`).join('')}</div>`)
  .join('')}</body></html>`;
fs.mkdirSync('screenshots', { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--no-proxy-server'] });
const page = await browser.newPage();
await page.setViewport({ width: 1290, height: 100 });
await page.setContent(html, { waitUntil: 'load' });
await page.screenshot({ path: 'screenshots/mira-palito.png', fullPage: true });
await browser.close();
console.log('screenshots/mira-palito.png');
if (process.argv.includes('--check') && worst > 3) process.exit(1);
