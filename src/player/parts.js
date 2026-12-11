import { DIM } from './rig.js';
import { G, M, ball, blk, bolts, cyl, hull, lightLine, mirror, panel, prism, sp, torus, vents } from './kit.js';

// Peças do robô de peças (estilo aprovado em dez/2026: placas chanfradas grossas sobre armação escura,
// juntas à vista, punho-luva branco, botas grandes, contorno escuro e filetes de luz nas costuras).
// Materiais (m): armor = blindagem (cor 1), armor2 = detalhes (cor 2), neon = filetes (cor 3),
// accent = gema (cor 4), eye = olhos, frame = armação, joint = juntas, white = luva, gold, glass, dark,
// e extras (chrome, red, green, ice, holo).
// Convenções do rig: corpo olha +Z, ossos pendem em -Y; s = +1 é o lado +X (braço/perna ESQUERDO).

export { M };

// ---------------- armação interna (por corpo; k = espessura) ----------------
export function frame(P, rig, m, k = 1) {
  const h = P(rig.hips), s0 = P(rig.spine0), s1 = P(rig.spine1), n = P(rig.neck);
  M(h, blk(0.22 * k, 0.13, 0.16 * k, 0.03), m.frame, 0, 0.0, 0);
  M(s0, blk(0.17 * k, 0.11, 0.13 * k, 0.025), m.frame, 0, 0.07, 0);
  for (let i = 0; i < 2; i++) M(s0, blk(0.19 * k, 0.018, 0.14 * k, 0.006), m.joint, 0, 0.035 + i * 0.07, 0);
  M(s1, blk(0.21 * k, 0.12, 0.15 * k, 0.03), m.frame, 0, 0.07, 0);
  M(s1, blk(0.25 * k, 0.09, 0.18 * k, 0.025, { bx: 0.85 }), m.armor2, 0, 0.06, 0.005);
  M(n, cyl(0.038, 0.045, 0.1, 8), m.frame, 0, 0.05, 0);
  M(n, torus(0.05, 0.008, 3, 8), m.neon, 0, 0.03, 0, Math.PI / 2);
  for (const a of rig.arms) {
    const u = P(a.upper), f = P(a.fore), hd = P(a.hand);
    M(u, ball(0.05), m.joint);
    M(u, cyl(0.034 * k, 0.03 * k, 0.24, 8), m.frame, 0, -0.14, 0);
    M(f, cyl(0.045, 0.045, 0.085, 8), m.joint, 0, 0, 0, 0, 0, Math.PI / 2);
    M(f, cyl(0.03 * k, 0.028 * k, 0.24, 8), m.frame, 0, -0.13, 0);
    M(hd, ball(0.028), m.joint);
  }
  for (const l of rig.legs) {
    const t = P(l.thigh), sh = P(l.shin), ft = P(l.foot);
    M(t, ball(0.055), m.joint);
    M(t, cyl(0.045 * k, 0.04 * k, 0.4, 8), m.frame, 0, -0.22, 0);
    M(sh, cyl(0.055, 0.055, 0.11, 8), m.joint, 0, 0, 0, 0, 0, Math.PI / 2);
    M(sh, cyl(0.04 * k, 0.034 * k, 0.38, 8), m.frame, 0, -0.21, 0);
    M(ft, ball(0.042), m.joint);
  }
  // dispositivos de gancho da cintura (origem dos cabos)
  for (const g of rig.gear) {
    const c = P(g);
    const s = Math.sign(g.position.x) || 1;
    M(c, blk(0.07, 0.1, 0.17, 0.02, { tz: 0.8 }), m.dark);
    lightLine(c, s > 0 ? m.accent : m.neon, [[s * 0.036, 0.03, -0.06], [s * 0.036, 0.03, 0.06]], 0.008, 0.006);
  }
}

// ---------------- esqueleto robótico (o que sobra de uma peça destruída) ----------------
// Armação mais grossa que a interna, com pistões, juntas em disco, garra no lugar da mão e fios
// vermelhos arrebentados no ombro/quadril. Fica escondido até a peça quebrar (setPartBroken).
function boneBars(c, m, len, y0, w, r) {
  for (const sx of [1, -1]) M(c, cyl(r, r * 0.85, len, 6), m.joint, sx * w, y0 - len / 2, 0);
  M(c, cyl(r * 1.4, r * 1.4, len * 0.55, 6), m.frame, 0, y0 - len * 0.45, -w * 1.2); // pistão
  M(c, cyl(r * 0.7, r * 0.7, len * 0.4, 6), m.joint, 0, y0 - len * 0.82, -w * 1.2);
  for (const f of [0.3, 0.7]) M(c, blk(w * 2.6, r * 1.2, r * 2.4, 0.003), m.frame, 0, y0 - len * f, 0); // travessas
}
function frayed(c, m, x, y = 0) {
  M(c, torus(0.06, 0.012, 3, 10), x.red, 0, y, 0, Math.PI / 2);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    M(c, cyl(0.005, 0.003, 0.09, 4), x.red, Math.cos(a) * 0.045, y + 0.03, Math.sin(a) * 0.045, Math.cos(a) * 0.8, 0, Math.sin(a) * 0.8);
  }
}
export function skeletonArm(P, arm, m, x, k = 1) {
  const s = Math.sign(arm.upper.position.x) || 1;
  const u = P(arm.upper), f = P(arm.fore), hd = P(arm.hand);
  frayed(u, m, x, 0.01);
  M(u, ball(0.055), m.joint);
  boneBars(u, m, 0.24, -0.03, 0.026 * k, 0.014 * k);
  M(f, cyl(0.055, 0.055, 0.07, 10), m.joint, 0, 0, 0, 0, 0, Math.PI / 2);
  M(f, cyl(0.02, 0.02, 0.09, 6), m.frame, 0, 0, 0, 0, 0, Math.PI / 2);
  boneBars(f, m, 0.22, -0.03, 0.022 * k, 0.012 * k);
  M(f, cyl(0.003, 0.003, 0.2, 4), x.red, -s * 0.03, -0.12, 0.02, 0.1, 0, 0);
  // garra: palma, 3 dedos e polegar
  M(hd, ball(0.03), m.joint);
  M(hd, blk(0.06, 0.035, 0.05, 0.008), m.frame, 0, -0.04, 0);
  for (let i = 0; i < 3; i++) {
    M(hd, blk(0.012, 0.05, 0.012, 0.003), m.joint, (i - 1) * 0.02, -0.08, 0.01, 0.25);
    M(hd, blk(0.01, 0.035, 0.01, 0.003), m.frame, (i - 1) * 0.02, -0.115, 0.025, 0.6);
  }
  M(hd, blk(0.012, 0.04, 0.012, 0.003), m.joint, -s * 0.035, -0.055, 0.02, 0.3, 0, -s * 0.5);
}
export function skeletonLeg(P, rig, l, m, x, k = 1) {
  const t = P(l.thigh), sh = P(l.shin), ft = P(l.foot);
  frayed(t, m, x, 0.02);
  M(t, ball(0.06), m.joint);
  boneBars(t, m, 0.38, -0.03, 0.032 * k, 0.017 * k);
  M(sh, cyl(0.06, 0.06, 0.08, 10), m.joint, 0, 0, 0, 0, 0, Math.PI / 2);
  M(sh, blk(0.06, 0.05, 0.03, 0.008), m.frame, 0, 0.0, 0.05); // rótula
  boneBars(sh, m, 0.36, -0.03, 0.028 * k, 0.015 * k);
  M(ft, ball(0.045), m.joint);
  M(ft, blk(0.07, 0.025, 0.16, 0.006), m.frame, 0, -0.05, 0.04);
  for (let i = 0; i < 3; i++) M(ft, blk(0.014, 0.014, 0.06, 0.003), m.joint, (i - 1) * 0.025, -0.055, 0.14, 0.15);
  M(ft, blk(0.04, 0.02, 0.04, 0.004), m.joint, 0, -0.05, -0.06);
}

// punho-luva grosso (assinatura do robô de peças)
export function fist(c, m, s, k = 1, mat = m.white) {
  const g = G(c, 0, 0, 0, 0, 0, 0, k);
  M(g, blk(0.075, 0.075, 0.088, 0.016), mat, 0, -0.045, 0);
  M(g, blk(0.08, 0.052, 0.075, 0.018, { tz: 0.9 }), mat, 0, -0.095, 0.01, 0.35);
  M(g, blk(0.03, 0.045, 0.036, 0.01), mat, -s * 0.02, -0.055, 0.05, 0.2, 0, s * 0.2);
  for (let i = 0; i < 3; i++) M(g, blk(0.004, 0.02, 0.06, 0.001), m.frame, (i - 1) * 0.02, -0.12, 0.012, 0.35);
  return g;
}

// =====================================================================================
// CABEÇAS (origem: topo do pescoço; o contêiner já vem escalado 1,5x e baixado 7 cm)
// =====================================================================================
function face(o, m, { w = 0.17, glass = true } = {}) {
  M(o, blk(0.16, 0.13, 0.14, 0.02), m.frame, 0, 0.1, 0.02);
  if (glass) M(o, blk(w, 0.06, 0.05, 0.012, { tx: 0.88 }), m.glass, 0, 0.115, 0.085);
}
function slitEyes(o, m, { y = 0.117, z = 0.112, x = 0.038, slant = 0.18, mat = m.eye, sc = 1 } = {}) {
  for (const s of [1, -1]) {
    M(o, prism(mirror([[-0.034, -0.007], [0.03, -0.012], [0.036, 0.011], [-0.03, 0.009]], s), 0.008, 0.002), mat, s * x, y, z, 0, 0, s * slant, sc, sc, 1);
  }
}

export const HEAD_BUILD = {
  kage(o, m) {
    face(o, m);
    slitEyes(o, m);
    M(o, blk(0.27, 0.15, 0.28, 0.045, { tx: 0.78, tz: 0.82, sz: -0.015 }), m.armor, 0, 0.195, -0.005);
    const brow = G(o, 0, 0.168, 0.112, -0.32);
    M(brow, blk(0.235, 0.055, 0.07, 0.016, { tx: 0.82 }), m.armor2);
    lightLine(brow, m.neon, [[-0.09, -0.02, 0.037], [0, -0.03, 0.037], [0.09, -0.02, 0.037]], 0.007, 0.005);
    M(o, cyl(0.022, 0.022, 0.016, 6), m.accent, 0, 0.183, 0.152, Math.PI / 2 - 0.32);
    for (const s of [1, -1]) {
      M(o, blk(0.05, 0.14, 0.17, 0.016, { tz: 0.55, sz: 0.035 }), m.armor, s * 0.122, 0.09, 0.03, 0, s * 0.1);
      M(o, cyl(0.056, 0.056, 0.042, 6), m.armor2, s * 0.15, 0.125, -0.005, 0, 0, Math.PI / 2);
      M(o, torus(0.034, 0.0065, 3, 6), m.neon, s * 0.172, 0.125, -0.005, 0, Math.PI / 2, Math.PI / 6);
      const c = G(o, s * 0.03, 0.215, 0.1, -0.42, 0, -s * 0.38);
      M(c, prism(mirror([[0, 0], [0.024, 0], [0.075, 0.17], [0.056, 0.18]], s), 0.014, 0.004), m.armor2);
      lightLine(c, m.neon, [[s * 0.016, 0.02, 0.012], [s * 0.06, 0.16, 0.012]], 0.006, 0.004);
    }
    M(o, blk(0.1, 0.04, 0.07, 0.012, { bx: 0.7 }), m.armor2, 0, 0.038, 0.082);
    M(o, blk(0.25, 0.11, 0.08, 0.02, { bx: 0.85 }), m.armor, 0, 0.09, -0.115, 0.22);
  },
  oni(o, m) {
    face(o, m, { glass: false });
    M(o, blk(0.3, 0.14, 0.29, 0.045, { tx: 0.75, tz: 0.8 }), m.armor, 0, 0.2, -0.01);
    M(o, blk(0.18, 0.05, 0.05, 0.01), m.glass, 0, 0.125, 0.085);
    M(o, blk(0.27, 0.05, 0.085, 0.016, { bx: 0.8 }), m.armor2, 0, 0.158, 0.105, 0.18);
    slitEyes(o, m, { y: 0.124, z: 0.11, x: 0.045, slant: 0.42 });
    for (const s of [1, -1]) {
      M(o, blk(0.06, 0.13, 0.17, 0.018, { tz: 0.6, sz: 0.035 }), m.armor, s * 0.13, 0.09, 0.03, 0, s * 0.12);
      const h1 = G(o, s * 0.12, 0.235, 0.02, 0, 0, -s * 0.75);
      M(h1, blk(0.055, 0.09, 0.055, 0.012, { tx: 0.75, tz: 0.75 }), m.gold);
      const h2 = G(h1, 0, 0.075, 0, 0, 0, s * 0.45);
      M(h2, blk(0.04, 0.08, 0.04, 0.01, { tx: 0.65, tz: 0.65 }), m.gold);
      M(h2, cyl(0, 0.014, 0.07, 5), m.gold, 0, 0.07, 0);
      M(o, cyl(0, 0.012, 0.045, 4), m.white, s * 0.065, 0.075, 0.118);
    }
    M(o, blk(0.2, 0.07, 0.1, 0.016, { tx: 1.1 }), m.armor, 0, 0.032, 0.07);
    for (let i = -2; i <= 2; i++) M(o, cyl(0.009, 0, 0.022, 4), m.white, i * 0.022, 0.06, 0.122);
    M(o, cyl(0.022, 0.022, 0.016, 6), m.accent, 0, 0.2, 0.135, Math.PI / 2 - 0.3);
    for (let i = 0; i < 2; i++) M(o, blk(0.28 - i * 0.03, 0.05, 0.08, 0.012, { bx: 1.1 }), i ? m.armor2 : m.armor, 0, 0.11 - i * 0.05, -0.12 - i * 0.015, 0.3);
  },
  kabuto(o, m) {
    face(o, m, { glass: false });
    M(o, blk(0.19, 0.03, 0.05, 0.008), m.glass, 0, 0.118, 0.085);
    lightLine(o, m.eye, [[-0.075, 0.118, 0.112], [0.075, 0.118, 0.112]], 0.012, 0.006);
    M(o, blk(0.28, 0.12, 0.28, 0.045, { tx: 0.7, tz: 0.75 }), m.armor, 0, 0.2, -0.01);
    M(o, blk(0.24, 0.045, 0.06, 0.014, { tx: 0.9 }), m.armor2, 0, 0.152, 0.11, -0.25);
    // protetor de nuca em 3 lâminas sobrepostas
    for (let i = 0; i < 3; i++) {
      const g = G(o, 0, 0.15 - i * 0.042, -0.04 - i * 0.012, 0.32 + i * 0.12);
      M(g, blk(0.33 + i * 0.035, 0.035, 0.26 + i * 0.02, 0.01, { bz: 1.05 }), i % 2 ? m.armor2 : m.armor);
    }
    lightLine(o, m.neon, [[-0.16, 0.105, 0.05], [-0.18, 0.105, -0.1]], 0.006, 0.005);
    lightLine(o, m.neon, [[0.16, 0.105, 0.05], [0.18, 0.105, -0.1]], 0.006, 0.005);
    // meia-lua frontal de luz
    for (const s of [1, -1]) {
      const c = G(o, s * 0.01, 0.2, 0.12, -0.25, 0, 0);
      M(c, prism(mirror([[0, 0], [0.02, 0.0], [0.1, 0.09], [0.13, 0.17], [0.09, 0.12], [0.03, 0.04]], s), 0.01, 0.003), m.neon);
    }
    M(o, cyl(0.026, 0.026, 0.02, 6), m.accent, 0, 0.2, 0.135, Math.PI / 2 - 0.25);
    M(o, blk(0.1, 0.05, 0.07, 0.012, { bx: 0.7 }), m.armor2, 0, 0.04, 0.08);
  },
  hood(o, m) {
    M(o, blk(0.15, 0.12, 0.12, 0.02), m.frame, 0, 0.1, 0.02);
    for (const s of [1, -1]) M(o, blk(0.022, 0.014, 0.01, 0.003), m.eye, s * 0.035, 0.115, 0.084);
    M(o, hull([[0, 0.3, -0.02], [0.13, 0.2, -0.05], [-0.13, 0.2, -0.05], [0.14, 0.05, -0.05], [-0.14, 0.05, -0.05], [0.11, 0.0, 0.06], [-0.11, 0.0, 0.06],
      [0.1, 0.24, 0.1], [-0.1, 0.24, 0.1], [0, 0.26, 0.16], [0.08, -0.05, -0.14], [-0.08, -0.05, -0.14], [0, 0.22, -0.18]]), m.armor2);
    // abertura do rosto (escura) e borda do capuz
    M(o, hull([[0.07, 0.17, 0.11], [-0.07, 0.17, 0.11], [0.08, 0.05, 0.08], [-0.08, 0.05, 0.08], [0, 0.21, 0.12], [0, 0.1, 0.05]]), m.frame);
    lightLine(o, m.neon, [[0.085, 0.04, 0.085], [0.075, 0.18, 0.115], [0, 0.225, 0.13], [-0.075, 0.18, 0.115], [-0.085, 0.04, 0.085]], 0.006, 0.005);
    M(o, blk(0.12, 0.05, 0.06, 0.012, { bx: 0.6 }), m.armor, 0, 0.04, 0.085);
  },
  chrome(o, m, x) {
    M(o, blk(0.14, 0.11, 0.12, 0.02), m.frame, 0, 0.09, 0.0);
    M(o, hull([[0, 0.27, 0.0], [0.12, 0.22, 0.02], [-0.12, 0.22, 0.02], [0.13, 0.13, 0.05], [-0.13, 0.13, 0.05], [0.09, 0.13, 0.12], [-0.09, 0.13, 0.12],
      [0, 0.17, 0.15], [0.1, 0.1, -0.1], [-0.1, 0.1, -0.1], [0, 0.22, -0.12], [0.06, 0.06, 0.1], [-0.06, 0.06, 0.1]]), x.chrome);
    for (const s of [1, -1]) {
      M(o, hull(sp(s, [[0.02, 0.135, 0.13], [0.075, 0.13, 0.11], [0.07, 0.105, 0.11], [0.025, 0.11, 0.13], [0.05, 0.12, 0.08]])), m.glass);
      M(o, prism(mirror([[-0.022, -0.005], [0.02, -0.008], [0.022, 0.006], [-0.02, 0.006]], s), 0.006, 0.002), x.red, s * 0.045, 0.122, 0.128, 0, 0, s * 0.25);
    }
    // mandíbula articulada
    M(o, hull([[0.08, 0.07, 0.09], [-0.08, 0.07, 0.09], [0.07, 0.01, 0.06], [-0.07, 0.01, 0.06], [0, 0.0, 0.12], [0.08, 0.06, -0.02], [-0.08, 0.06, -0.02]]), x.chrome);
    for (let i = -2; i <= 2; i++) M(o, blk(0.012, 0.025, 0.01, 0.002), m.frame, i * 0.022, 0.055, 0.108);
    M(o, cyl(0.025, 0.025, 0.2, 6), m.joint, 0, 0.07, 0.0, 0, 0, Math.PI / 2);
  },
  mempo(o, m, x) {
    face(o, m);
    slitEyes(o, m, { slant: 0.05, sc: 0.9 });
    M(o, hull([[0, 0.29, -0.01], [0.13, 0.22, 0.0], [-0.13, 0.22, 0.0], [0.14, 0.13, -0.02], [-0.14, 0.13, -0.02], [0.1, 0.2, 0.11], [-0.1, 0.2, 0.11],
      [0, 0.22, 0.13], [0.11, 0.08, -0.11], [-0.11, 0.08, -0.11], [0, 0.2, -0.14]]), m.armor);
    lightLine(o, x.green, [[-0.12, 0.2, 0.06], [-0.04, 0.215, 0.12], [-0.02, 0.24, 0.115], [0.0, 0.19, 0.125], [0.02, 0.215, 0.12], [0.12, 0.2, 0.06]], 0.008, 0.006);
    // meia-máscara com filtros
    M(o, hull([[0.09, 0.09, 0.08], [-0.09, 0.09, 0.08], [0.08, 0.02, 0.06], [-0.08, 0.02, 0.06], [0, 0.04, 0.14], [0, 0.09, 0.12]]), m.armor2);
    for (const s of [1, -1]) {
      M(o, cyl(0.03, 0.03, 0.05, 8), m.dark, s * 0.075, 0.05, 0.1, Math.PI / 2, 0, s * 0.5);
      M(o, torus(0.024, 0.005, 3, 8), x.green, s * 0.085, 0.05, 0.125, 0, s * 0.5, 0);
      M(o, cyl(0.007, 0.007, 0.09, 5), m.joint, s * 0.06, 0.31, -0.03, -0.2, 0, -s * 0.2);
      M(o, ball(0.012, 0), m.accent, s * 0.07, 0.355, -0.04);
      M(o, cyl(0.05, 0.05, 0.03, 8), m.armor2, s * 0.14, 0.13, -0.01, 0, 0, Math.PI / 2);
    }
  },
  holo(o, m, x) {
    M(o, blk(0.1, 0.08, 0.1, 0.02), m.frame, 0, 0.04, 0);
    M(o, torus(0.12, 0.012, 3, 8), m.armor2, 0, 0.03, 0, Math.PI / 2, 0, Math.PI / 8);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI;
      M(o, blk(0.025, 0.24, 0.03, 0.008, { tx: 0.6 }), m.armor, Math.sin(a) * 0.13, 0.15, Math.cos(a) * 0.13, Math.cos(a) * 0.15, 0, -Math.sin(a) * 0.15);
    }
    M(o, torus(0.15, 0.01, 3, 12), m.neon, 0, 0.27, 0, Math.PI / 2 + 0.2);
    const h = M(o, ball(0.11, 1), x.holo, 0, 0.14, 0.01);
    h.userData.spin = 0.8;
    const c = M(o, ball(0.05, 0), m.eye, 0, 0.14, 0.01);
    c.userData.keep = true;
  },
  kitsune(o, m) {
    M(o, blk(0.15, 0.12, 0.13, 0.02), m.frame, 0, 0.1, 0.02);
    M(o, blk(0.24, 0.13, 0.25, 0.04, { tx: 0.75, tz: 0.8 }), m.armor, 0, 0.19, -0.01);
    M(o, hull([[0.06, 0.05, 0.05], [-0.06, 0.05, 0.05], [0.06, 0.14, 0.07], [-0.06, 0.14, 0.07],
      [0.014, 0.06, 0.215], [-0.014, 0.06, 0.215], [0.0, 0.09, 0.22]]), m.armor);
    M(o, hull([[0.016, 0.075, 0.214], [-0.016, 0.075, 0.214], [0, 0.093, 0.224], [0, 0.07, 0.226]]), m.glass);
    for (const s of [1, -1]) {
      M(o, prism(mirror([[-0.03, -0.004], [0.03, -0.01], [0.034, 0.006], [-0.026, 0.006]], s), 0.008, 0.002), m.eye, s * 0.045, 0.128, 0.118, -0.35, s * 0.45, s * 0.32);
      lightLine(o, m.neon, [[s * 0.05, 0.08, 0.12], [s * 0.03, 0.075, 0.17]], 0.005, 0.004);
      const e = G(o, s * 0.075, 0.245, -0.02, -0.15, 0, -s * 0.22);
      M(e, prism([[-0.045, 0], [0.045, 0], [0.004, 0.18]], 0.026, 0.006), m.armor2);
      M(e, prism([[-0.025, 0.02], [0.025, 0.02], [0.003, 0.13]], 0.01, 0.002), m.neon, 0, 0, 0.018);
      M(o, blk(0.045, 0.12, 0.15, 0.014, { tz: 0.55, sz: 0.03 }), m.armor, s * 0.11, 0.1, 0.02, 0, s * 0.1);
    }
    for (let i = 0; i < 3; i++) {
      const h = G(o, (i - 1) * 0.06, 0.2 - Math.abs(i - 1) * 0.03, -0.13, 0.5, 0, (i - 1) * 0.25);
      M(h, prism([[-0.03, 0], [0.03, 0], [0.0, -0.13]], 0.02, 0.005), m.armor2);
    }
  },
  tactical(o, m) {
    M(o, blk(0.15, 0.12, 0.13, 0.02), m.frame, 0, 0.1, 0.0);
    M(o, hull([[0.12, 0.22, -0.1], [-0.12, 0.22, -0.1], [0.13, 0.06, -0.1], [-0.13, 0.06, -0.1], [0.1, 0.2, 0.06], [-0.1, 0.2, 0.06],
      [0.1, 0.06, 0.08], [-0.1, 0.06, 0.08], [0, 0.17, 0.16], [0, 0.08, 0.16], [0, 0.26, -0.04]]), m.armor);
    M(o, hull([[0.08, 0.17, 0.1], [-0.08, 0.17, 0.1], [0.08, 0.08, 0.11], [-0.08, 0.08, 0.11], [0, 0.155, 0.158], [0, 0.09, 0.16]]), m.glass);
    for (const [lx, ly, r] of [[-0.035, 0.14, 0.02], [0.035, 0.14, 0.02], [0, 0.105, 0.014]]) {
      M(o, cyl(r + 0.006, r + 0.006, 0.02, 8), m.armor2, lx, ly, 0.155, Math.PI / 2);
      M(o, cyl(r, r, 0.024, 8), m.eye, lx, ly, 0.158, Math.PI / 2);
    }
    for (const s of [1, -1]) M(o, blk(0.04, 0.1, 0.12, 0.012), m.armor2, s * 0.135, 0.13, -0.02);
    M(o, cyl(0.005, 0.004, 0.3, 4), m.dark, 0.13, 0.33, -0.06, 0.1, 0, -0.12);
    M(o, ball(0.012, 0), m.accent, 0.148, 0.48, -0.045);
    lightLine(o, m.neon, [[-0.12, 0.2, -0.05], [0, 0.245, -0.04], [0.12, 0.2, -0.05]], 0.006, 0.005);
  },
  mohawk(o, m, x) {
    face(o, m, { glass: false });
    M(o, blk(0.27, 0.11, 0.27, 0.04, { tx: 0.8, tz: 0.8 }), m.armor, 0, 0.18, -0.01);
    M(o, blk(0.22, 0.05, 0.06, 0.012, { tx: 0.92 }), x.chrome, 0, 0.122, 0.09);
    for (const s of [1, -1]) M(o, blk(0.07, 0.035, 0.012, 0.004), m.eye, s * 0.045, 0.122, 0.121);
    for (let i = 0; i < 6; i++) {
      const g = G(o, 0, 0.23 - Math.abs(i - 2.5) * 0.008, 0.1 - i * 0.045, -0.35 + i * 0.13);
      M(g, prism([[-0.03, 0], [0.03, 0], [0.006, 0.1 + (i % 2) * 0.03], [-0.006, 0.1 + (i % 2) * 0.03]], 0.014, 0.003), m.neon);
    }
    for (const s of [1, -1]) M(o, blk(0.05, 0.12, 0.15, 0.015, { tz: 0.6, sz: 0.03 }), m.armor2, s * 0.125, 0.09, 0.02, 0, s * 0.1);
    M(o, blk(0.12, 0.05, 0.07, 0.012, { bx: 0.6 }), m.armor2, 0, 0.04, 0.08);
  },
};

// =====================================================================================
// TRONCOS (origem: junta do peito; peito centrado em y 0.1)
// =====================================================================================
function core(o, m, w = 0.27) {
  M(o, blk(w, 0.26, 0.19, 0.03, { bx: 0.8, bz: 0.85 }), m.frame, 0, 0.11, 0);
  // aletas laterais e cabos do peito
  for (const s of [1, -1]) {
    vents(o, m.joint, 4, 0.08, s * w * 0.47, 0.08, 0, 0.02, 0, s * Math.PI / 2, 0);
    M(o, cyl(0.01, 0.01, 0.14, 6), m.joint, s * 0.06, -0.01, 0.1, 0.3);
  }
}
function yokes(o, m, w = 0.085) {
  for (const s of [1, -1]) M(o, blk(w, 0.075, 0.15, 0.02), m.armor2, s * 0.165, 0.225, 0);
}
function collar(o, m, w = 0.3) {
  M(o, blk(w, 0.06, 0.22, 0.02, { tx: 0.85 }), m.armor2, 0, 0.265, -0.01);
}
function backpack(o, m, mat = m.armor2) {
  const b = G(o, 0, 0.14, -0.13);
  M(b, blk(0.28, 0.24, 0.1, 0.028, { tx: 0.9 }), mat);
  lightLine(b, m.neon, [[-0.1, 0.08, -0.051], [-0.1, -0.06, -0.051]]);
  lightLine(b, m.neon, [[0.1, 0.08, -0.051], [0.1, -0.06, -0.051]]);
  vents(b, m.frame, 5, 0.12, 0, 0.0, -0.052, 0.022, 0, Math.PI, 0);
  bolts(b, m.joint, [[0.12, 0.1, -0.052], [-0.12, 0.1, -0.052], [0.12, -0.1, -0.052], [-0.12, -0.1, -0.052]], 0.008, Math.PI);
  return b;
}

// abdômen comum (parte da cabeça+tronco): placas sobre a coluna para o tronco não parecer vazio
export function abdomen(P, rig, m, w = 1) {
  const s1 = P(rig.spine1), s0 = P(rig.spine0);
  M(s1, hull([[0.11 * w, 0.14, 0.1], [-0.11 * w, 0.14, 0.1], [0.08 * w, 0.0, 0.11], [-0.08 * w, 0.0, 0.11], [0, -0.05, 0.12],
    [0.12 * w, 0.14, -0.06], [-0.12 * w, 0.14, -0.06], [0.08 * w, 0.0, -0.06], [-0.08 * w, 0.0, -0.06]]), m.armor2);
  lightLine(s1, m.neon, [[0.07 * w, 0.11, 0.118], [0, 0.0, 0.126], [-0.07 * w, 0.11, 0.118]], 0.006, 0.004);
  M(s1, blk(0.2 * w, 0.12, 0.05, 0.016), m.armor, 0, 0.08, -0.09);
  for (let i = 0; i < 2; i++) M(s0, blk((0.21 - i * 0.02) * w, 0.04, 0.17, 0.012), i ? m.frame : m.joint, 0, 0.09 - i * 0.05, 0.005);
}

export const TORSO_BUILD = {
  kage(o, m) {
    core(o, m);
    for (const s of [1, -1]) {
      const p = G(o, s * 0.095, 0.17, 0.088, 0, s * 0.3, -s * 0.05);
      M(p, blk(0.19, 0.15, 0.07, 0.022, { tx: 1.04, bx: 0.78 }), m.armor);
      lightLine(p, m.neon, [[-s * 0.07, -0.05, 0.036], [s * 0.02, -0.065, 0.036], [s * 0.085, -0.035, 0.036]]);
      M(o, cyl(0.035, 0.045, 0.08, 8), m.frame, s * 0.08, 0.02, -0.165, 0.25);
      M(o, cyl(0.03, 0.03, 0.01, 8), m.neon, s * 0.08, -0.02, -0.176, 0.25);
    }
    yokes(o, m);
    M(o, blk(0.06, 0.18, 0.065, 0.014, { bx: 0.5 }), m.armor2, 0, 0.15, 0.122);
    M(o, cyl(0.03, 0.03, 0.022, 6), m.accent, 0, 0.17, 0.158, Math.PI / 2);
    collar(o, m);
    M(o, blk(0.2, 0.07, 0.06, 0.016, { bx: 0.75 }), m.armor2, 0, 0.005, 0.092, 0.15);
    backpack(o, m);
  },
  ronin(o, m) {
    M(o, blk(0.3, 0.26, 0.21, 0.035, { bx: 0.8 }), m.frame, 0, 0.11, 0);
    const c = G(o, 0, 0.16, 0.08);
    M(c, blk(0.36, 0.2, 0.1, 0.035, { tx: 1.1, bx: 0.72 }), m.armor);
    lightLine(c, m.neon, [[-0.13, 0.05, 0.051], [-0.05, -0.07, 0.051], [0.05, -0.07, 0.051], [0.13, 0.05, 0.051]]);
    M(o, cyl(0.04, 0.04, 0.025, 6), m.gold, 0, 0.17, 0.135, Math.PI / 2);
    M(o, cyl(0.022, 0.022, 0.03, 6), m.accent, 0, 0.17, 0.142, Math.PI / 2);
    M(o, blk(0.22, 0.08, 0.07, 0.018, { bx: 0.75 }), m.armor2, 0, 0.0, 0.095, 0.15);
    M(o, blk(0.38, 0.08, 0.26, 0.03, { tx: 0.78 }), m.armor2, 0, 0.27, -0.01);
    M(o, torus(0.2, 0.011, 3, 12), m.neon, 0, 0.255, 0, Math.PI / 2, 0, 0, 1, 0.7, 1);
    for (const s of [1, -1]) {
      M(o, blk(0.1, 0.09, 0.17, 0.02), m.armor2, s * 0.18, 0.22, 0);
      M(o, cyl(0.032, 0.032, 0.22, 8), m.frame, s * 0.09, 0.27, -0.15, -0.2);
      M(o, cyl(0.038, 0.038, 0.035, 8), m.gold, s * 0.09, 0.38, -0.175, -0.2);
    }
    M(o, blk(0.3, 0.22, 0.1, 0.03, { tx: 0.9 }), m.armor, 0, 0.13, -0.135);
  },
  do(o, m) {
    core(o, m, 0.29);
    for (let i = 0; i < 4; i++) {
      const g = G(o, 0, 0.21 - i * 0.06, 0.085 + i * 0.006, -0.08);
      M(g, blk(0.36 - i * 0.025, 0.065, 0.06, 0.016, { bx: 0.95 }), i % 2 ? m.armor2 : m.armor);
      if (i < 3) lightLine(g, m.neon, [[-0.14 + i * 0.01, -0.034, 0.031], [0.14 - i * 0.01, -0.034, 0.031]], 0.006, 0.004);
    }
    M(o, cyl(0.03, 0.03, 0.02, 6), m.accent, 0, 0.21, 0.13, Math.PI / 2);
    yokes(o, m, 0.1);
    collar(o, m, 0.32);
    M(o, blk(0.3, 0.24, 0.1, 0.028, { tx: 0.9 }), m.armor, 0, 0.13, -0.13);
    for (let i = 0; i < 3; i++) M(o, blk(0.31, 0.01, 0.102, 0.002), m.armor2, 0, 0.06 + i * 0.06, -0.13);
  },
  gi(o, m) {
    core(o, m, 0.25);
    for (const s of [1, -1]) {
      const p = G(o, s * 0.085, 0.16, 0.085, 0, s * 0.28, 0);
      M(p, blk(0.16, 0.17, 0.06, 0.02, { bx: 0.8 }), m.armor);
      const sash = G(o, s * 0.02, 0.13, 0.12, 0, 0, s * 0.55);
      M(sash, blk(0.05, 0.32, 0.03, 0.008), m.armor2);
    }
    lightLine(o, m.neon, [[-0.13, -0.02, 0.1], [0, -0.035, 0.12], [0.13, -0.02, 0.1]], 0.008, 0.006);
    yokes(o, m, 0.075);
    collar(o, m, 0.26);
    M(o, blk(0.24, 0.22, 0.08, 0.025, { tx: 0.9 }), m.armor2, 0, 0.13, -0.12);
  },
  chrome(o, m, x) {
    M(o, blk(0.2, 0.26, 0.15, 0.03), m.frame, 0, 0.11, 0);
    const c = M(o, cyl(0.045, 0.045, 0.16, 6), m.neon, 0, 0.12, 0);
    c.userData.pulse = true;
    for (let i = 0; i < 4; i++) {
      const g = G(o, 0, 0.22 - i * 0.05, 0.0, Math.PI / 2, 0, 0, 1);
      M(g, torus(0.15 - i * 0.012, 0.012, 3, 12, Math.PI * 1.25), x.chrome, 0, 0, 0, 0, 0, -Math.PI * 0.125 + Math.PI / 2 + Math.PI * 0.375 - Math.PI * 0.25, 1.15, 0.8, 1);
    }
    M(o, blk(0.05, 0.3, 0.05, 0.012), x.chrome, 0, 0.12, -0.11);
    M(o, blk(0.05, 0.22, 0.04, 0.012), x.chrome, 0, 0.12, 0.12);
    collar(o, m, 0.28);
    yokes(o, m, 0.08);
  },
  vest(o, m, x) {
    core(o, m);
    M(o, blk(0.32, 0.2, 0.1, 0.03, { tx: 1.05, bx: 0.8 }), m.armor, 0, 0.16, 0.06);
    for (const s of [1, -1]) {
      for (let i = 0; i < 2; i++) M(o, blk(0.07, 0.055, 0.04, 0.01), m.dark, s * 0.085, 0.02 + i * 0.075, 0.12);
      for (let i = 0; i < 2; i++) M(o, cyl(0.012, 0.012, 0.06, 6), x.green, s * (0.065 + i * 0.03), 0.17, 0.125);
    }
    lightLine(o, x.green, [[-0.14, 0.24, 0.115], [-0.04, 0.24, 0.12], [-0.02, 0.27, 0.12], [0.0, 0.21, 0.12], [0.02, 0.24, 0.12], [0.14, 0.24, 0.115]], 0.007, 0.005);
    yokes(o, m);
    collar(o, m);
    backpack(o, m, m.armor);
  },
  haori(o, m) {
    core(o, m);
    M(o, blk(0.26, 0.22, 0.09, 0.025, { bx: 0.8 }), m.armor, 0, 0.14, 0.07);
    lightLine(o, m.neon, [[0, 0.24, 0.118], [0, 0.03, 0.118]], 0.008, 0.006);
    for (const s of [1, -1]) {
      const sh = G(o, s * 0.17, 0.25, 0, 0, 0, -s * 0.35);
      M(sh, blk(0.17, 0.03, 0.26, 0.01, { tz: 0.9 }), m.armor2);
      lightLine(sh, m.neon, [[s * 0.086, -0.016, -0.11], [s * 0.086, -0.016, 0.11]], 0.006, 0.004);
      M(o, blk(0.12, 0.26, 0.025, 0.008, { bx: 1.2 }), m.armor2, s * 0.09, -0.08, 0.1, 0.1);
    }
    M(o, cyl(0.026, 0.026, 0.02, 6), m.accent, 0, 0.21, 0.118, Math.PI / 2);
    collar(o, m, 0.28);
    M(o, blk(0.26, 0.24, 0.08, 0.025), m.armor2, 0, 0.12, -0.12);
  },
  coat(o, m) {
    M(o, blk(0.24, 0.25, 0.17, 0.03, { bx: 0.78, bz: 0.85 }), m.frame, 0, 0.11, 0);
    M(o, hull([[0.11, 0.24, 0.06], [-0.11, 0.24, 0.06], [0.12, 0.1, 0.1], [-0.12, 0.1, 0.1], [0.0, 0.03, 0.13],
      [0.1, 0.24, -0.02], [-0.1, 0.24, -0.02], [0.08, 0.04, 0.0], [-0.08, 0.04, 0.0]]), m.armor);
    lightLine(o, m.neon, [[-0.09, 0.2, 0.09], [0.0, 0.06, 0.124], [0.09, 0.2, 0.09]]);
    M(o, cyl(0.022, 0.022, 0.02, 6), m.accent, 0, 0.09, 0.122, Math.PI / 2 - 0.3);
    for (const s of [1, -1]) {
      M(o, blk(0.05, 0.13, 0.17, 0.015, { tz: 0.7 }), m.armor2, s * 0.09, 0.31, -0.01, 0, 0, s * 0.32);
      M(o, blk(0.08, 0.06, 0.13, 0.016), m.armor2, s * 0.15, 0.22, 0);
      const t = G(o, s * 0.065, -0.07, -0.11, 0.22, 0, s * 0.06);
      M(t, blk(0.11, 0.38, 0.03, 0.012, { bx: 0.6 }), m.armor2, 0, -0.19, 0);
      lightLine(t, m.neon, [[0, -0.04, -0.017], [0, -0.33, -0.017]], 0.006, 0.004);
    }
    M(o, blk(0.22, 0.2, 0.08, 0.025, { tx: 0.9 }), m.armor, 0, 0.13, -0.11);
  },
  exo(o, m, x) {
    core(o, m);
    for (const s of [1, -1]) {
      M(o, hull(sp(s, [[0.015, 0.25, 0.1], [0.19, 0.24, 0.05], [0.18, 0.12, 0.08], [0.05, 0.03, 0.13], [0.015, 0.05, 0.13],
        [0.02, 0.25, 0.03], [0.17, 0.23, -0.01], [0.05, 0.04, 0.05]])), m.armor);
      M(o, cyl(0.016, 0.016, 0.3, 6), x.chrome, s * 0.07, 0.1, -0.15, 0, 0, s * 0.1);
    }
    M(o, blk(0.06, 0.36, 0.05, 0.014), m.armor2, 0, 0.08, -0.14);
    for (let i = 0; i < 4; i++) M(o, blk(0.08, 0.012, 0.03, 0.003), m.neon, 0, -0.04 + i * 0.08, -0.165);
    M(o, cyl(0.026, 0.026, 0.02, 6), m.accent, 0, 0.12, 0.14, Math.PI / 2);
    yokes(o, m, 0.1);
    collar(o, m);
  },
  reactor(o, m, x) {
    core(o, m);
    M(o, blk(0.32, 0.2, 0.09, 0.03, { tx: 1.05, bx: 0.8 }), m.armor, 0, 0.15, 0.06);
    M(o, cyl(0.075, 0.075, 0.04, 10), x.chrome, 0, 0.14, 0.115, Math.PI / 2);
    M(o, torus(0.062, 0.008, 3, 10), m.neon, 0, 0.14, 0.137);
    const c = M(o, cyl(0.045, 0.045, 0.03, 10), m.accent, 0, 0.14, 0.13, Math.PI / 2);
    c.userData.pulse = true;
    yokes(o, m);
    collar(o, m);
    backpack(o, m);
  },
};

// =====================================================================================
// BRAÇOS — P(osso) devolve o contêiner da parte naquele osso; k = escala das placas (corpo)
// =====================================================================================
function pad(c, m, s, k = 1, mat = m.armor) {
  k *= 1.22;
  const p = G(c, s * 0.045, 0.03, 0, 0, 0, -s * 0.12, k);
  M(p, blk(0.16, 0.12, 0.19, 0.032, { tx: 0.78, tz: 0.85 }), mat);
  M(p, blk(0.17, 0.03, 0.2, 0.01), m.armor2, 0, -0.068, 0);
  lightLine(p, m.neon, [[s * 0.081, -0.025, -0.07], [s * 0.081, -0.025, 0.07]], 0.008, 0.006);
  // crista central e painel lateral com parafusos
  M(p, blk(0.05, 0.03, 0.17, 0.008, { tx: 0.6 }), mat, s * 0.01, 0.068, 0);
  panel(p, m.armor2, 0.1, 0.05, s * 0.074, 0.012, 0, 0, s * Math.PI / 2 - s * 0.12 * 0, 0);
  bolts(p, m.joint, [[s * 0.08, 0.012, 0.06], [s * 0.08, 0.012, -0.06]], 0.007, 0, 0);
  for (const b of p.children.slice(-2)) b.rotation.set(0, 0, Math.PI / 2);
  return p;
}
function bicep(c, m, w = 0.08, mat = m.armor2) {
  M(c, blk(w, 0.11, w + 0.01, 0.015), mat, 0, -0.15, 0);
}
function gauntlet(c, m, k = 1, mat = m.armor) {
  k *= 1.2;
  M(c, blk(0.12 * k, 0.21, 0.13 * k, 0.028, { tx: 0.78, tz: 0.8 }), mat, 0, -0.145, 0);
  M(c, blk(0.13 * k, 0.035, 0.14 * k, 0.012), m.armor2, 0, -0.25, 0);
  // painel frontal escuro com luz, aletas atrás e anel do punho
  panel(c, m.frame, 0.06 * k, 0.11, 0, -0.13, 0.066 * k, -0.12);
  M(c, blk(0.03 * k, 0.012, 0.006, 0.002), m.accent, 0, -0.1, 0.072 * k, -0.12);
  vents(c, m.frame, 4, 0.07 * k, 0, -0.16, -0.066 * k, 0.018, 0.1);
  M(c, blk(0.11 * k, 0.02, 0.12 * k, 0.006), m.joint, 0, -0.272, 0);
}
function base(P, a, m, k, { pk = 1, gk = 1, fk = 1, hand = true } = {}) {
  const up = P(a.upper), fo = P(a.fore), hd = P(a.hand);
  pad(up, m, a.s, pk * k);
  bicep(up, m);
  gauntlet(fo, m, gk * k);
  if (hand) fist(hd, m, a.s, fk);
  return { up, fo, hd };
}

export const ARM_BUILD = {
  // ---- esquerdos ----
  tower(P, a, m, k) {
    const { fo } = base(P, a, m, k);
    const sh = G(fo, a.s * 0.1, -0.13, 0.02, 0, a.s * Math.PI / 2, 0);
    const kite = [[-0.12, 0.19], [0.12, 0.19], [0.14, 0.04], [0.0, -0.25], [-0.14, 0.04]];
    M(sh, prism(kite, 0.028, 0.008), m.armor);
    const inner = kite.map(([x, y]) => [x * 0.78, y * 0.78 - 0.005]);
    M(sh, prism(inner, 0.012, 0.004), m.armor2, 0, 0, 0.02);
    lightLine(sh, m.neon, [...inner, inner[0]].map(([x, y]) => [x * 1.08, y * 1.08, 0.024]), 0.007, 0.005);
    M(sh, cyl(0.03, 0.03, 0.014, 6), m.accent, 0, 0.0, 0.03, Math.PI / 2);
  },
  magnet(P, a, m, k, x) {
    const { fo } = base(P, a, m, k);
    const g = G(fo, 0, -0.33, 0.06);
    M(g, torus(0.065, 0.02, 4, 8, Math.PI), x.red, 0, 0, 0, 0, 0, Math.PI);
    for (const s of [1, -1]) M(g, blk(0.04, 0.03, 0.045, 0.008), m.gold, s * 0.065, 0.005, 0);
    lightLine(g, m.neon, [[-0.055, -0.01, 0], [0, -0.04, 0], [0.055, -0.01, 0]], 0.005, 0.005);
    M(fo, blk(0.05, 0.12, 0.05, 0.01), m.armor2, 0, -0.24, 0.07);
  },
  whip(P, a, m, k) {
    const { fo } = base(P, a, m, k, { pk: 0.85, gk: 0.8, fk: 0.9 });
    for (let i = 0; i < 4; i++) M(fo, torus(0.068, 0.009, 3, 8), m.neon, 0, -0.075 - i * 0.04, 0, Math.PI / 2, 0, 0.4 * i);
    M(fo, blk(0.04, 0.06, 0.05, 0.01), m.gold, a.s * 0.055, -0.2, 0);
  },
  medic(P, a, m, k, x) {
    const { fo } = base(P, a, m, k);
    const r = G(fo, a.s * 0.085, -0.14, 0);
    M(r, blk(0.04, 0.2, 0.12, 0.01), m.armor2);
    for (let i = 0; i < 3; i++) {
      M(r, cyl(0.016, 0.016, 0.13, 6), x.green, a.s * 0.025, 0, (i - 1) * 0.038);
      M(r, cyl(0.019, 0.019, 0.015, 6), m.white, a.s * 0.025, 0.07, (i - 1) * 0.038);
    }
    M(fo, cyl(0.004, 0.018, 0.08, 6), m.joint, 0, -0.3, 0.08, Math.PI);
  },
  mines(P, a, m, k) {
    const { fo } = base(P, a, m, k);
    const d = G(fo, a.s * 0.1, -0.13, 0, 0, 0, Math.PI / 2);
    M(d, cyl(0.065, 0.065, 0.13, 6), m.dark);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      M(d, ball(0.018, 0), m.accent, Math.cos(ang) * 0.06, a.s * 0.0, Math.sin(ang) * 0.06);
    }
    M(d, cyl(0.07, 0.07, 0.015, 6), m.armor2, 0, 0.065, 0);
    M(d, cyl(0.07, 0.07, 0.015, 6), m.armor2, 0, -0.065, 0);
  },
  grapple(P, a, m, k) {
    const { fo } = base(P, a, m, k);
    M(fo, cyl(0.04, 0.04, 0.09, 8), m.dark, a.s * 0.085, -0.12, 0, 0, 0, Math.PI / 2);
    M(fo, torus(0.032, 0.008, 3, 8), m.neon, a.s * 0.13, -0.12, 0, 0, Math.PI / 2, 0);
    M(fo, blk(0.03, 0.18, 0.03, 0.006), m.armor2, 0, -0.24, 0.075);
    M(fo, hull([[0.025, -0.33, 0.06], [-0.025, -0.33, 0.06], [0.025, -0.33, 0.09], [-0.025, -0.33, 0.09], [0, -0.42, 0.075]]), m.joint);
    lightLine(fo, m.neon, [[0, -0.15, 0.095], [0, -0.33, 0.095]], 0.004, 0.004);
  },
  cryo(P, a, m, k, x) {
    const { fo } = base(P, a, m, k);
    for (const z of [-0.035, 0.035]) {
      M(fo, cyl(0.025, 0.025, 0.17, 8), x.ice, a.s * 0.09, -0.13, z);
      M(fo, cyl(0.028, 0.028, 0.015, 8), m.armor2, a.s * 0.09, -0.04, z);
      M(fo, cyl(0.028, 0.028, 0.015, 8), m.armor2, a.s * 0.09, -0.22, z);
    }
    M(fo, ball(0.035, 0), x.ice, 0, -0.34, 0.07, 0, 0, 0, 1, 1.5, 1);
  },
  smoke(P, a, m, k) {
    const { fo } = base(P, a, m, k);
    for (let i = 0; i < 3; i++) {
      M(fo, cyl(0.022, 0.022, 0.08, 6), m.dark, a.s * 0.08, -0.07 - i * 0.055, 0.02, 0, 0, Math.PI / 2);
      M(fo, cyl(0.024, 0.024, 0.012, 6), m.gold, a.s * 0.12, -0.07 - i * 0.055, 0.02, 0, 0, Math.PI / 2);
    }
    lightLine(fo, m.neon, [[a.s * 0.078, -0.03, -0.05], [a.s * 0.078, -0.21, -0.05]], 0.006, 0.005);
  },
  deflector(P, a, m, k) {
    const { fo } = base(P, a, m, k, { pk: 1.15, gk: 1.2, fk: 1.15 });
    const d = G(fo, a.s * 0.11, -0.15, 0.0, 0, 0, Math.PI / 2);
    M(d, cyl(0.16, 0.16, 0.024, 6), m.armor2);
    M(d, cyl(0.11, 0.12, 0.03, 6), m.armor, 0, 0.012 * a.s, 0);
    const r = M(d, torus(0.135, 0.008, 3, 6), m.neon, 0, 0.016 * a.s, 0, Math.PI / 2, 0, Math.PI / 6);
    r.userData.spinY = 0;
    M(d, cyl(0.035, 0.035, 0.04, 6), m.accent, 0, 0.02 * a.s, 0);
  },
  drone(P, a, m, k, x) {
    const { up } = base(P, a, m, k, { pk: 1.1 });
    M(up, blk(0.1, 0.02, 0.1, 0.006), m.armor2, a.s * 0.05, 0.12, 0);
    const d = G(up, a.s * 0.05, 0.18, -0.03);
    d.userData.bob = true;
    M(d, hull([[0.05, 0, 0.07], [-0.05, 0, 0.07], [0.06, 0.03, -0.05], [-0.06, 0.03, -0.05], [0.06, -0.02, -0.05], [-0.06, -0.02, -0.05], [0, 0.0, 0.1]]), m.armor);
    for (const s2 of [1, -1]) {
      M(d, cyl(0.035, 0.035, 0.008, 8), m.dark, s2 * 0.08, 0.02, -0.02);
      M(d, torus(0.035, 0.004, 3, 8), m.neon, s2 * 0.08, 0.025, -0.02, Math.PI / 2);
    }
    M(d, ball(0.012, 0), x.green, 0, 0.0, 0.095);
  },
  // ---- direitos ----
  buster(P, a, m, k) {
    const { fo } = base(P, a, m, k);
    const c = G(fo, a.s * 0.085, -0.15, 0.005);
    M(c, blk(0.075, 0.2, 0.1, 0.02, { tx: 0.85 }), m.armor2);
    M(c, cyl(0.034, 0.034, 0.2, 6), m.frame, 0, -0.17, 0);
    M(c, cyl(0.04, 0.04, 0.04, 6), m.armor, 0, -0.26, 0);
    M(c, torus(0.026, 0.006, 3, 6), m.neon, 0, -0.282, 0, Math.PI / 2);
    lightLine(c, m.neon, [[a.s * 0.039, 0.07, -0.03], [a.s * 0.039, -0.07, -0.03]]);
    for (const y of [0.06, -0.06]) M(c, cyl(0.008, 0.008, 0.012, 6), m.gold, a.s * 0.04, y, 0.03, 0, 0, Math.PI / 2);
  },
  saber(P, a, m, k) {
    const { fo } = base(P, a, m, k);
    const r = G(fo, a.s * 0.085, -0.14, 0);
    M(r, blk(0.035, 0.22, 0.05, 0.01), m.armor2);
    M(r, cyl(0.022, 0.022, 0.06, 6), m.joint, 0, -0.13, 0);
    M(r, prism([[-0.008, 0], [0.008, 0], [0.004, 0.32], [-0.004, 0.3]], 0.01, 0.002), m.neon, a.s * 0.022, -0.16, 0, 0, Math.PI / 2, 0);
  },
  drill(P, a, m, k, x) {
    const { fo } = base(P, a, m, k, { gk: 1.2, hand: false });
    M(fo, cyl(0.07, 0.07, 0.03, 8), m.armor2, 0, -0.27, 0);
    const d = M(fo, lathe8(), x.chrome, 0, -0.29, 0, Math.PI);
    d.userData.spinY = 12;
  },
  missile(P, a, m, k) {
    const { fo } = base(P, a, m, k);
    const b = G(fo, a.s * 0.1, -0.12, 0);
    M(b, blk(0.1, 0.18, 0.12, 0.02), m.armor2);
    for (let i = 0; i < 4; i++) {
      const px = ((i % 2) - 0.5) * 0.045, pz = ((i >> 1) - 0.5) * 0.05;
      M(b, cyl(0.017, 0.017, 0.02, 6), m.frame, px, -0.09, pz);
      M(b, cyl(0, 0.014, 0.03, 6), m.accent, px, -0.105, pz, Math.PI);
    }
    lightLine(b, m.neon, [[a.s * 0.051, 0.07, -0.05], [a.s * 0.051, 0.07, 0.05]]);
  },
  rocketfist(P, a, m, k) {
    const { fo } = base(P, a, m, k, { pk: 1.15, gk: 1.35, fk: 1.25 });
    for (const s2 of [1, -1]) {
      M(fo, cyl(0.022, 0.03, 0.07, 8), m.frame, s2 * 0.05, -0.06, -0.08, -0.3);
      M(fo, cyl(0.02, 0.02, 0.006, 8), m.neon, s2 * 0.05, -0.025, -0.09, -0.3);
    }
    lightLine(fo, m.neon, [[-0.08, -0.25, 0.09], [0.08, -0.25, 0.09]], 0.008, 0.006);
  },
  gatling(P, a, m, k) {
    const { fo } = base(P, a, m, k, { gk: 1.15 });
    const g = G(fo, a.s * 0.0, -0.33, 0.085);
    g.userData.spinY = 0.0001;
    for (let i = 0; i < 5; i++) M(g, cyl(0.012, 0.012, 0.26, 6), m.dark, Math.cos(i * 1.256) * 0.03, 0, Math.sin(i * 1.256) * 0.03);
    M(g, cyl(0.048, 0.048, 0.03, 8), m.armor2, 0, 0.08, 0);
    M(g, torus(0.042, 0.006, 3, 8), m.neon, 0, -0.12, 0, Math.PI / 2);
    M(fo, blk(0.07, 0.12, 0.05, 0.012), m.armor2, 0, -0.2, 0.085);
  },
  chainsaw(P, a, m, k, x) {
    const { fo } = base(P, a, m, k, { gk: 1.1 });
    const b = G(fo, a.s * 0.085, -0.15, 0);
    M(b, blk(0.06, 0.1, 0.09, 0.016), m.armor2, 0, 0.06, 0);
    M(b, blk(0.022, 0.34, 0.08, 0.008, { bz: 0.7 }), x.chrome, 0, -0.14, 0);
    for (let i = 0; i < 7; i++) for (const z of [0.045, -0.045]) M(b, cyl(0, 0.01, 0.02, 3), x.red, 0, -0.01 - i * 0.045, z * (1 - i * 0.04), z > 0 ? Math.PI / 2 : -Math.PI / 2);
    lightLine(b, m.neon, [[a.s * 0.012, -0.0, 0.0], [a.s * 0.012, -0.28, 0.0]], 0.005, 0.004);
  },
  hammerfist(P, a, m, k) {
    const up = P(a.upper), fo = P(a.fore), hd = P(a.hand);
    const p = pad(up, m, a.s, 1.25 * k);
    M(p, cyl(0, 0.02, 0.06, 4), m.gold, 0, 0.08, 0);
    bicep(up, m, 0.1);
    gauntlet(fo, m, 1.35 * k);
    lightLine(fo, m.neon, [[a.s * 0.1, -0.08, -0.05], [a.s * 0.1, -0.08, 0.05]]);
    lightLine(fo, m.neon, [[a.s * 0.105, -0.13, -0.05], [a.s * 0.105, -0.13, 0.05]]);
    M(hd, blk(0.16, 0.14, 0.16, 0.03), m.armor2, 0, -0.08, 0.005);
    M(hd, blk(0.165, 0.045, 0.12, 0.012), m.gold, 0, -0.15, 0.025);
    M(hd, blk(0.166, 0.012, 0.166, 0.003), m.neon, 0, -0.04, 0.005);
  },
  claw(P, a, m, k) {
    const { fo } = base(P, a, m, k, { pk: 0.9, gk: 0.9, fk: 0.9 });
    const c = G(fo, a.s * 0.05, -0.2, 0.02);
    M(c, blk(0.05, 0.12, 0.09, 0.012), m.armor2);
    for (let i = -1; i <= 1; i++) {
      const b = G(c, a.s * 0.012, -0.05, i * 0.03, 0.12 * i, 0, a.s * 0.12);
      M(b, prism([[-0.008, 0], [0.008, 0], [0.004, -0.2], [-0.012, -0.24]], 0.006, 0.002), m.white);
      lightLine(b, m.neon, [[0.0, -0.01, 0.0045], [-0.004, -0.19, 0.0045]], 0.004, 0.003);
    }
  },
  railarm(P, a, m, k) {
    const { fo } = base(P, a, m, k);
    const r = G(fo, 0, -0.17, 0.085);
    for (const s2 of [1, -1]) M(r, blk(0.014, 0.4, 0.03, 0.004), m.frame, s2 * 0.035, 0, 0);
    for (let i = 0; i < 3; i++) M(r, blk(0.1, 0.025, 0.045, 0.006), m.armor2, 0, 0.12 - i * 0.12, 0);
    lightLine(r, m.neon, [[0, 0.18, 0], [0, -0.2, 0]], 0.012, 0.02);
  },
};

// broca facetada em espiral
let _drill = null;
function lathe8() {
  if (!_drill) _drill = cyl(0.065, 0.0, 0.3, 7);
  return _drill;
}

// =====================================================================================
// PERNAS (incluem as placas do quadril, como no robô de peças)
// =====================================================================================
function legBase(P, rig, l, m, o = {}) {
  let { k = 1, greaveMat = m.armor, boot = 1, toe = true, greave = 1 } = o;
  k *= 1.2;
  const s = l.s;
  const hp = P(rig.hips), th = P(l.thigh), sh = P(l.shin), ft = P(l.foot), to = P(l.toe);
  const side = G(hp, s * 0.165 * k, -0.03, 0, 0, 0, s * 0.18);
  M(side, blk(0.055, 0.18, 0.19 * k, 0.018, { bz: 1.15, tz: 0.9 }), m.armor);
  lightLine(side, m.neon, [[s * 0.029, 0.03, -0.06], [s * 0.029, -0.04, 0], [s * 0.029, 0.03, 0.06]]);
  M(hp, blk(0.1, 0.15, 0.05, 0.014, { bx: 0.5 }), m.armor2, s * 0.05, -0.055, 0.1, 0.12);
  M(hp, blk(0.11, 0.13, 0.045, 0.014, { bx: 0.7 }), m.armor2, s * 0.06, -0.04, -0.1, -0.12);
  M(th, blk(0.165 * k, 0.32, 0.18 * k, 0.03, { bx: 0.8, bz: 0.82 }), m.armor2, 0, -0.2, 0.012);
  lightLine(th, m.neon, [[s * 0.084 * k, -0.08, 0.04], [s * 0.07 * k, -0.3, 0.035]], 0.006, 0.005);
  M(th, blk(0.1 * k, 0.05, 0.03, 0.01), m.armor, 0, -0.08, 0.1 * k);
  const kn = G(sh, 0, -0.01, 0.065, -0.1);
  M(kn, blk(0.1 * k, 0.12, 0.07, 0.022, { tx: 0.7 }), m.armor);
  const gr = G(sh, 0, -0.215, 0);
  M(gr, blk(0.16 * k * greave, 0.31, 0.17 * k * greave, 0.034, { tx: 0.74, tz: 0.78 }), greaveMat);
  lightLine(gr, m.neon, [[0, 0.1, 0.072 * k * greave], [0, -0.12, 0.087 * k * greave]]);
  M(ft, blk(0.13 * k, 0.06, 0.13 * k, 0.016), m.armor, 0, 0.045, -0.005);
  M(ft, blk(0.15 * k * boot, 0.12, 0.24 * boot, 0.032, { tx: 0.8, tz: 0.7, sz: -0.02 }), m.armor2, 0, -DIM.ankle + 0.06, 0.02);
  M(ft, blk(0.155 * k * boot, 0.012, 0.245 * boot, 0.004), m.neon, 0, -DIM.ankle + 0.02, 0.02);
  if (toe) M(to, blk(0.15 * k * boot, 0.07, 0.1 * boot, 0.025, { tx: 0.85, tz: 0.6, sz: -0.015 }), m.armor, 0, 0.035, 0.045);
  // detalhes: painel na canela, parafusos do joelho, aletas da bota, placa lateral da coxa
  panel(gr, m.armor2, 0.07 * k * greave, 0.12, 0, -0.04, 0.08 * k * greave, -0.06);
  vents(gr, m.frame, 3, 0.05 * k * greave, 0, 0.06, -0.083 * k * greave, 0.02, -0.08);
  bolts(kn, m.joint, [[0.035 * k, 0.03, 0.036], [-0.035 * k, 0.03, 0.036]], 0.007);
  M(kn, blk(0.05, 0.015, 0.012, 0.004), m.neon, 0, -0.03, 0.037);
  vents(ft, m.frame, 3, 0.012, s * 0.076 * k * boot, -DIM.ankle + 0.06, 0.04, 0.02, 0, s * Math.PI / 2, 0);
  panel(th, m.armor, 0.012, 0.16, s * 0.084 * k, -0.2, 0, 0, s * Math.PI / 2, 0, 0.06);
  return { hp, th, sh, ft, to, gr, kn, k };
}

// cintura comum (parte das pernas): cinto com fivela
export function belt(P, rig, m, k = 1) {
  const hp = P(rig.hips);
  M(hp, blk(0.3 * k, 0.075, 0.22 * k, 0.022, { bx: 0.9 }), m.armor2, 0, 0.055, 0);
  M(hp, blk(0.085, 0.07, 0.03, 0.014, { tx: 0.8 }), m.gold, 0, 0.05, 0.112 * k);
  M(hp, cyl(0.018, 0.018, 0.01, 6), m.accent, 0, 0.05, 0.128 * k, Math.PI / 2);
  M(hp, hull([[0.06, 0.02, 0.1 * k], [-0.06, 0.02, 0.1 * k], [0, -0.13, 0.115 * k], [0.05, 0.02, 0.06], [-0.05, 0.02, 0.06], [0, -0.12, 0.07]]), m.armor);
}

export const LEG_BUILD = {
  dash(P, rig, l, m, k) {
    const { ft } = legBase(P, rig, l, m, { k });
    M(ft, cyl(0.022, 0.03, 0.05, 6), m.frame, l.s * 0.07, -0.02, -0.07, Math.PI / 2 + 0.3);
    M(ft, cyl(0.02, 0.02, 0.008, 6), m.neon, l.s * 0.07, -0.028, -0.097, Math.PI / 2 + 0.3);
  },
  spring(P, rig, l, m, k, x) {
    const { sh } = legBase(P, rig, l, m, { k, greave: 0.8 });
    for (let i = 0; i < 6; i++) M(sh, torus(0.045, 0.009, 3, 8), i % 2 ? x.chrome : m.neon, 0, -0.08 - i * 0.045, -0.085, Math.PI / 2);
    M(sh, cyl(0.012, 0.012, 0.28, 6), m.joint, 0, -0.19, -0.085);
  },
  hover(P, rig, l, m, k) {
    const { ft } = legBase(P, rig, l, m, { k, boot: 0.9 });
    M(ft, cyl(0.075, 0.06, 0.05, 8), m.dark, 0, -DIM.ankle + 0.005, 0.02);
    M(ft, torus(0.055, 0.008, 3, 8), m.neon, 0, -DIM.ankle - 0.02, 0.02, Math.PI / 2);
    M(ft, cyl(0.04, 0.04, 0.006, 8), m.accent, 0, -DIM.ankle - 0.022, 0.02);
  },
  tank(P, rig, l, m, k) {
    const { kn, sh, th } = legBase(P, rig, l, m, { k: 1.3 * k, boot: 1.15 });
    M(kn, cyl(0, 0.022, 0.06, 4), m.gold, 0, 0.0, 0.05, Math.PI / 2);
    M(sh, cyl(0.018, 0.018, 0.22, 6), m.joint, 0, -0.18, -0.11);
    M(sh, cyl(0.026, 0.026, 0.12, 6), m.frame, 0, -0.26, -0.11);
    M(th, blk(0.06, 0.16, 0.04, 0.01), m.gold, l.s * 0.11, -0.17, 0.0);
  },
  raptor(P, rig, l, m, k) {
    const { ft, to } = legBase(P, rig, l, m, { k: 0.85 * k, boot: 0.85, toe: false });
    const mt = G(ft, 0, 0.05, -0.07, 0.55);
    M(mt, blk(0.07, 0.22, 0.06, 0.014, { tx: 0.6 }), m.armor);
    lightLine(mt, m.neon, [[0, 0.09, -0.031], [0, -0.08, -0.031]], 0.006, 0.004);
    for (const s of [-1, 0, 1]) {
      const t = G(to, s * 0.035, 0.02, 0.02, 0, s * 0.25, 0);
      M(t, blk(0.03, 0.04, 0.09, 0.008, { bz: 0.9 }), m.armor);
      M(t, cyl(0, 0.012, 0.05, 4), m.white, 0, -0.01, 0.065, Math.PI / 2 + 0.4);
    }
  },
  magboots(P, rig, l, m, k) {
    const { ft } = legBase(P, rig, l, m, { k, boot: 1.05 });
    for (const s of [1, -1]) {
      M(ft, blk(0.025, 0.08, 0.16, 0.008), m.dark, s * 0.1 * k, -0.02, 0.02);
      lightLine(ft, m.accent, [[s * 0.114 * k, -0.04, -0.05], [s * 0.114 * k, -0.04, 0.09]], 0.006, 0.006);
    }
    M(ft, blk(0.18 * k, 0.02, 0.26, 0.006), m.neon, 0, -DIM.ankle + 0.006, 0.02);
  },
  roller(P, rig, l, m, k) {
    const { ft } = legBase(P, rig, l, m, { k });
    for (const z of [-0.06, 0.1]) {
      M(ft, cyl(0.032, 0.032, 0.03, 8), m.dark, l.s * 0.095, -DIM.ankle + 0.02, z, 0, 0, Math.PI / 2);
      M(ft, torus(0.032, 0.005, 3, 8), m.neon, l.s * 0.112, -DIM.ankle + 0.02, z, 0, Math.PI / 2, 0);
    }
  },
  silent(P, rig, l, m, k) {
    const { ft } = legBase(P, rig, l, m, { k: 0.85 * k, boot: 0.85, greave: 0.85 });
    for (let i = 0; i < 4; i++) M(ft, blk(0.12 * k, 0.02, 0.05, 0.008), m.dark, 0, -DIM.ankle + 0.005, -0.06 + i * 0.055);
  },
  anchor(P, rig, l, m, k) {
    const { ft } = legBase(P, rig, l, m, { k: 1.1 * k, boot: 1.1 });
    for (const s of [1, -1]) {
      const c = G(ft, s * 0.085, -0.03, 0.06, 0, 0, s * 0.3);
      M(c, blk(0.03, 0.08, 0.04, 0.008), m.armor);
      M(c, cyl(0, 0.016, 0.06, 4), m.gold, 0, -0.06, 0.0, Math.PI);
    }
  },
  jet(P, rig, l, m, k) {
    const { sh } = legBase(P, rig, l, m, { k });
    M(sh, blk(0.08, 0.16, 0.06, 0.014), m.armor2, 0, -0.16, -0.1);
    M(sh, cyl(0.035, 0.045, 0.08, 8), m.dark, 0, -0.27, -0.1);
    M(sh, cyl(0.035, 0.035, 0.008, 8), m.accent, 0, -0.312, -0.1);
  },
};
