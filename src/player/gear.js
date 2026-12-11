import { Object3D } from 'three';
import { DIM } from './rig.js';
import { G, M, ball, blk, bolts, cyl, hull, lightLine, mergeContainer, panel, prism, torus, vents } from './kit.js';

// Armas e acessórios no estilo aprovado (dez/2026): blocos chanfrados, punhos dourados, filetes de luz.
// Convenção das armas: punho na origem. Lâminas ao longo de +Y. Armas de fogo: cano ao longo de +Y,
// topo da arma em -Z e empunhadura descendo em +Z (como antes, para a mão e os coldres continuarem certos).

const O = () => new Object3D();
const done = (o) => {
  mergeContainer(o);
  return o;
};

// ---------------- corpo a corpo ----------------
function hilt(o, m, len = 0.22) {
  M(o, blk(0.03, len, 0.03, 0.008), m.frame, 0, -len / 2 + 0.03, 0);
  const n = Math.round(len / 0.055);
  for (let i = 0; i < n; i++) M(o, blk(0.034, 0.012, 0.034, 0.004), m.gold, 0, -len + 0.06 + i * 0.05, 0, 0, Math.PI / 4);
  M(o, cyl(0.022, 0.022, 0.03, 6), m.gold, 0, -len + 0.03, 0);
}
function sword(m, len, w = 0.026, guard = 0.04) {
  const o = O();
  hilt(o, m, Math.max(0.14, len * 0.27));
  M(o, cyl(guard, guard, 0.014, 6), m.gold, 0, 0.035, 0);
  M(o, prism([[-0.008, 0], [w * 0.7, 0], [w * 0.62, len * 0.9], [-0.008, len]], 0.008, 0.002), m.white, 0, 0.045, 0, 0, Math.PI / 2, 0);
  lightLine(o, m.blade, [[0, 0.06, -0.019], [0, len + 0.02, -0.017]], 0.006, 0.006);
  return done(o);
}

export const WEAPON_BUILD = {
  katana: (m) => ({ main: sword(m, 0.8), mount: 'back' }),
  wakizashi: (m) => ({ main: sword(m, 0.5, 0.024, 0.032), off: sword(m, 0.5, 0.024, 0.032), mount: 'hips' }),
  nodachi: (m) => ({ main: sword(m, 1.25, 0.032, 0.05), mount: 'back' }),
  bo(m) {
    const o = O();
    M(o, cyl(0.022, 0.022, 1.8, 6), m.frame, 0, 0.35, 0);
    for (const y of [-0.52, 1.22]) {
      M(o, cyl(0.03, 0.03, 0.14, 6), m.armor, 0, y, 0);
      M(o, torus(0.031, 0.005, 3, 6), m.blade, 0, y + (y < 0 ? 0.08 : -0.08), 0, Math.PI / 2);
    }
    M(o, cyl(0.027, 0.027, 0.2, 6), m.armor2, 0, 0.0, 0);
    return { main: done(o), mount: 'back' };
  },
  kusarigama(m) {
    const o = O();
    M(o, cyl(0.02, 0.02, 0.36, 6), m.frame, 0, 0.05, 0);
    M(o, blk(0.04, 0.06, 0.04, 0.01), m.armor, 0, 0.24, 0);
    M(o, prism([[0, -0.02], [0.3, 0.0], [0.26, 0.03], [0, 0.025]], 0.01, 0.002), m.white, 0.01, 0.25, 0, 0, Math.PI / 2, 0.25);
    lightLine(o, m.blade, [[0.02, 0.255, -0.007], [0.27, 0.32, -0.007]], 0.005, 0.004);
    for (let i = 0; i < 6; i++) M(o, torus(0.018, 0.005, 3, 6), m.joint, 0, -0.16 - i * 0.03, 0, 0, (i % 2) * Math.PI / 2, 0);
    M(o, ball(0.035, 0), m.armor2, 0, -0.37, 0);
    return { main: done(o), mount: 'hips' };
  },
  tonfa(m) {
    const mk = () => {
      const o = O();
      M(o, cyl(0.02, 0.02, 0.12, 6), m.frame, 0, 0, 0);
      M(o, blk(0.04, 0.52, 0.04, 0.01), m.armor, 0, 0.12, 0.05);
      M(o, blk(0.044, 0.06, 0.044, 0.01), m.armor2, 0, 0.36, 0.05);
      lightLine(o, m.blade, [[0, -0.1, 0.071], [0, 0.32, 0.071]], 0.007, 0.004);
      return done(o);
    };
    return { main: mk(), off: mk(), mount: 'hips' };
  },
  claws(m) {
    const mk = () => {
      const o = O();
      M(o, blk(0.085, 0.08, 0.06, 0.016), m.armor, 0, -0.02, 0);
      M(o, blk(0.09, 0.02, 0.065, 0.006), m.armor2, 0, 0.025, 0);
      for (let i = -1; i <= 1; i++) {
        M(o, prism([[-0.006, 0], [0.006, 0], [0.002, 0.27], [-0.004, 0.25]], 0.014, 0.002), m.white, i * 0.027, 0.03, 0.01, 0.08, Math.PI / 2, 0);
        lightLine(o, m.blade, [[i * 0.027, 0.04, 0.0], [i * 0.027, 0.26, 0.022]], 0.004, 0.004);
      }
      return done(o);
    };
    return { main: mk(), off: mk(), mount: 'hands' };
  },
  yari(m) {
    const o = O();
    M(o, cyl(0.02, 0.02, 1.9, 6), m.frame, 0, 0.5, 0);
    M(o, blk(0.2, 0.025, 0.03, 0.008, { tx: 0.6 }), m.gold, 0, 1.44, 0);
    M(o, cyl(0.028, 0.028, 0.08, 6), m.armor, 0, 1.4, 0);
    M(o, prism([[-0.035, 0], [0.035, 0], [0.012, 0.22], [0, 0.32], [-0.012, 0.22]], 0.012, 0.003), m.white, 0, 1.46, 0, 0, Math.PI / 2, 0);
    lightLine(o, m.blade, [[0, 1.48, -0.01], [0, 1.74, -0.01]], 0.006, 0.006);
    return { main: done(o), mount: 'back' };
  },
  hammer(m) {
    const o = O();
    M(o, cyl(0.024, 0.024, 0.95, 6), m.frame, 0, 0.3, 0);
    for (const y of [-0.12, 0.1]) M(o, cyl(0.03, 0.03, 0.04, 6), m.gold, 0, y, 0);
    const h = G(o, 0, 0.85, 0);
    M(h, blk(0.18, 0.17, 0.17, 0.03), m.armor2);
    for (const s of [1, -1]) {
      M(h, blk(0.08, 0.2, 0.2, 0.03, { tx: 0.9, tz: 0.9 }), m.armor, s * 0.12, 0, 0);
      M(h, cyl(0.06, 0.06, 0.012, 6), m.blade, s * 0.166, 0, 0, 0, 0, Math.PI / 2);
    }
    lightLine(h, m.blade, [[-0.09, 0.0, 0.088], [0.09, 0.0, 0.088]], 0.008, 0.005);
    return { main: done(o), mount: 'back' };
  },
  tessen(m) {
    const o = O();
    M(o, blk(0.03, 0.12, 0.03, 0.008), m.frame, 0, -0.02, 0);
    M(o, cyl(0.02, 0.02, 0.04, 6), m.gold, 0, 0.04, 0, Math.PI / 2);
    for (let i = 0; i < 7; i++) {
      const a = -0.9 + i * 0.3;
      M(o, prism([[-0.012, 0], [0.012, 0], [0.02, 0.32], [-0.02, 0.32]], 0.006, 0.001), i % 2 ? m.armor2 : m.white, 0, 0.04, 0, 0, 0, -a);
    }
    lightLine(o, m.blade, Array.from({ length: 8 }, (_, i) => {
      const a = -0.95 + i * 0.27;
      return [Math.sin(a) * 0.35, 0.04 + Math.cos(a) * 0.35, 0.008];
    }), 0.006, 0.004);
    return { main: done(o), mount: 'hips' };
  },
};

// ---------------- armas de fogo ----------------
// corpo (receptor) + empunhadura + guarda-mato; len = comprimento à frente do punho
function body(o, m, len, h = 0.065, w = 0.05, mat = m.armor2, top = m.armor) {
  M(o, blk(w, len, h, 0.012, { tx: 0.88 }), mat, 0, len / 2 - 0.03, -0.025);
  M(o, blk(w * 0.88, len * 0.8, 0.03, 0.008, { tx: 0.85 }), top, 0, len * 0.42 - 0.02, -0.025 - h / 2 - 0.012);
  M(o, blk(w * 0.84, 0.05, 0.115, 0.012), m.frame, 0, -0.01, 0.055, -0.28);
  M(o, cyl(0.006, 0.006, w * 0.95, 6), m.gold, 0, 0.03, 0.02, 0, 0, Math.PI / 2);
  // painéis laterais, aletas e guarda-mato
  for (const s of [1, -1]) {
    panel(o, m.frame, len * 0.4, h * 0.55, s * (w / 2 + 0.003), len * 0.45, -0.025, 0, s * Math.PI / 2, Math.PI / 2, 0.006);
    for (const y of [len * 0.15, len * 0.75]) M(o, cyl(0.005, 0.005, 0.006, 6), m.joint, s * (w / 2 + 0.004), y, -0.02, 0, 0, Math.PI / 2);
  }
  vents(o, m.frame, 3, w * 0.7, 0, len * 0.65, -0.025 + h / 2 + 0.002, 0.014, -Math.PI / 2 * 0, 0, 0);
  M(o, torus(0.022, 0.004, 3, 6, Math.PI), m.frame, 0, 0.035, 0.04, 0, Math.PI / 2, Math.PI / 2);
}
function stock(o, m, mat = m.frame, l = 0.24) {
  M(o, blk(0.058, l, 0.09, 0.02, { bx: 0.8, bz: 1.35 }), mat, 0, -l / 2 - 0.06, -0.02);
}
function muzzle(o, m, y, z = -0.045, r = 0.022) {
  M(o, cyl(r, r * 1.15, 0.05, 6), m.frame, 0, y, z);
  M(o, torus(r * 0.8, 0.005, 3, 6), m.neon, 0, y + 0.027, z, Math.PI / 2);
}
function rails(o, m, y0, y1, w = 0.028, z = -0.04, mat = m.neon) {
  for (const s of [1, -1]) lightLine(o, mat, [[s * w, y0, z], [s * w, y1, z]], 0.005, 0.004);
}
function sight(o, m, y, z = -0.11) {
  M(o, cyl(0.022, 0.022, 0.16, 6), m.frame, 0, y, z);
  M(o, cyl(0.017, 0.017, 0.004, 6), m.eye, 0, y + 0.082, z);
}

export const GUN_BUILD = {
  pulse(m) {
    const o = O();
    body(o, m, 0.22);
    muzzle(o, m, 0.215, -0.05, 0.02);
    rails(o, m, 0.0, 0.16, 0.026, -0.035);
    return done(o);
  },
  revolver(m) {
    const o = O();
    M(o, blk(0.045, 0.14, 0.07, 0.01), m.joint, 0, 0.05, -0.03);
    M(o, cyl(0.04, 0.04, 0.065, 6), m.frame, 0, 0.07, -0.045);
    for (let i = 0; i < 6; i++) M(o, cyl(0.008, 0.008, 0.066, 6), m.neon, Math.cos(i * 1.047 + 0.52) * 0.026, 0.07, -0.045 + Math.sin(i * 1.047 + 0.52) * 0.026);
    M(o, cyl(0.016, 0.016, 0.2, 6), m.joint, 0, 0.2, -0.05);
    M(o, blk(0.03, 0.2, 0.02, 0.006), m.armor2, 0, 0.2, -0.075);
    M(o, blk(0.042, 0.05, 0.12, 0.012), m.armor2, 0, -0.03, 0.05, -0.32);
    M(o, cyl(0.007, 0.007, 0.046, 6), m.gold, 0, -0.02, 0.06, 0, 0, Math.PI / 2);
    M(o, blk(0.01, 0.03, 0.012, 0.002), m.accent, 0, 0.29, -0.09);
    return done(o);
  },
  vespa(m) {
    const o = O();
    body(o, m, 0.3, 0.07);
    M(o, blk(0.032, 0.045, 0.17, 0.008), m.frame, 0, 0.12, 0.085);
    muzzle(o, m, 0.29, -0.045, 0.016);
    for (let i = 0; i < 3; i++) M(o, blk(0.054, 0.012, 0.03, 0.003), m.neon, 0, 0.05 + i * 0.07, -0.075);
    return done(o);
  },
  crossbow(m) {
    const o = O();
    body(o, m, 0.28, 0.05);
    for (const s of [1, -1]) {
      M(o, prism([[0, -0.012], [0.2, 0.02], [0.2, 0.04], [0, 0.012]], 0.022, 0.004), m.armor, 0, 0.24, -0.045, Math.PI / 2, s > 0 ? 0 : Math.PI, 0);
    }
    lightLine(o, m.neon, [[0.2, 0.25, -0.045], [0, 0.12, -0.05], [-0.2, 0.25, -0.045]], 0.004, 0.004);
    M(o, prism([[-0.004, 0], [0.004, 0], [0.004, 0.26], [0, 0.31], [-0.004, 0.26]], 0.006, 0.001), m.white, 0, 0.0, -0.065, 0, Math.PI / 2, 0);
    return done(o);
  },
  needler(m) {
    const o = O();
    body(o, m, 0.2, 0.06, 0.05, m.frame, m.armor2);
    for (let i = 0; i < 5; i++) M(o, cyl(0, 0.008, 0.08, 4), m.accent, (i - 2) * 0.012, 0.12, -0.09 - Math.abs(i - 2) * 0.004);
    M(o, ball(0.032, 0), m.accent, 0, 0.02, -0.075);
    return done(o);
  },
  ricochet(m) {
    const o = O();
    body(o, m, 0.2, 0.06, 0.046);
    M(o, cyl(0.03, 0.03, 0.04, 6), m.joint, 0, 0.21, -0.045);
    for (let i = 0; i < 3; i++) M(o, torus(0.032, 0.005, 3, 6), m.neon, 0, 0.06 + i * 0.05, -0.045, Math.PI / 2);
    return done(o);
  },
  flare(m, x) {
    const o = O();
    body(o, m, 0.16, 0.06, 0.05, m.armor, m.armor2);
    M(o, cyl(0.042, 0.042, 0.16, 6), m.armor2, 0, 0.18, -0.045);
    M(o, cyl(0.032, 0.032, 0.008, 6), x.red, 0, 0.262, -0.045);
    return done(o);
  },
  taser(m) {
    const o = O();
    body(o, m, 0.16, 0.07, 0.06, m.white, m.armor);
    for (const s of [1, -1]) M(o, blk(0.012, 0.035, 0.012, 0.003), m.neon, s * 0.02, 0.15, -0.045);
    M(o, blk(0.062, 0.03, 0.02, 0.004), m.accent, 0, 0.05, -0.085);
    return done(o);
  },
  disc(m) {
    const o = O();
    body(o, m, 0.24, 0.05);
    M(o, cyl(0.1, 0.1, 0.016, 8), m.joint, 0, 0.14, -0.09, Math.PI / 2);
    M(o, torus(0.1, 0.006, 3, 8), m.neon, 0, 0.14, -0.09);
    M(o, cyl(0.03, 0.03, 0.02, 6), m.accent, 0, 0.14, -0.09, Math.PI / 2);
    return done(o);
  },
  seeker(m) {
    const o = O();
    body(o, m, 0.24, 0.07);
    M(o, ball(0.034, 1), m.neon, 0, 0.12, -0.1);
    M(o, cyl(0.004, 0.004, 0.1, 4), m.frame, 0.02, 0.1, -0.13, 0.6);
    M(o, cyl(0.03, 0.0, 0.06, 6), m.frame, 0, 0.26, -0.03);
    return done(o);
  },
  railgun(m) {
    const o = O();
    M(o, blk(0.07, 0.4, 0.1, 0.018), m.armor2, 0, 0.15, -0.04);
    for (const s of [1, -1]) {
      M(o, blk(0.02, 0.8, 0.035, 0.006), m.frame, s * 0.03, 0.72, -0.05);
      lightLine(o, m.neon, [[s * 0.019, 0.34, -0.05], [s * 0.019, 1.1, -0.05]], 0.006, 0.02);
    }
    for (let i = 0; i < 3; i++) {
      M(o, cyl(0.055, 0.055, 0.03, 6), m.armor, 0, 0.45 + i * 0.22, -0.05);
      M(o, torus(0.057, 0.006, 3, 6), m.neon, 0, 0.45 + i * 0.22, -0.05, Math.PI / 2, 0, Math.PI / 6);
    }
    sight(o, m, 0.25, -0.12);
    M(o, blk(0.05, 0.05, 0.11, 0.012), m.frame, 0, -0.01, 0.06, -0.25);
    stock(o, m, m.armor, 0.26);
    return done(o);
  },
  shotgun(m, x) {
    const o = O();
    body(o, m, 0.5, 0.08, 0.06, m.frame, m.armor);
    for (const s of [1, -1]) M(o, cyl(0.02, 0.02, 0.5, 6), m.joint, s * 0.022, 0.5, -0.07);
    M(o, blk(0.075, 0.16, 0.07, 0.016), m.armor2, 0, 0.38, -0.02);
    for (let i = 0; i < 3; i++) M(o, blk(0.078, 0.012, 0.072, 0.003), m.frame, 0, 0.33 + i * 0.045, -0.02);
    M(o, blk(0.066, 0.02, 0.07, 0.004), x.red, 0, 0.52, -0.025);
    stock(o, m, m.armor);
    return done(o);
  },
  plasma(m) {
    const o = O();
    M(o, blk(0.07, 0.46, 0.1, 0.018, { tx: 0.9 }), m.armor2, 0, 0.2, -0.04);
    M(o, blk(0.06, 0.3, 0.035, 0.01), m.armor, 0, 0.27, -0.1);
    M(o, cyl(0.036, 0.042, 0.3, 6), m.armor, 0, 0.57, -0.05);
    M(o, cyl(0.022, 0.022, 0.06, 6), m.frame, 0, 0.74, -0.05);
    M(o, torus(0.03, 0.006, 3, 6), m.neon, 0, 0.72, -0.05, Math.PI / 2);
    M(o, cyl(0.03, 0.03, 0.14, 8), m.neon, 0, 0.2, 0.025);
    for (const y of [0.27, 0.13]) M(o, cyl(0.036, 0.036, 0.02, 8), m.frame, 0, y, 0.025);
    M(o, blk(0.05, 0.05, 0.11, 0.012), m.frame, 0, -0.01, 0.06, -0.25);
    stock(o, m, m.frame, 0.22);
    M(o, blk(0.03, 0.12, 0.04, 0.008), m.frame, 0, 0.3, -0.135);
    M(o, cyl(0.014, 0.014, 0.005, 6), m.eye, 0, 0.36, -0.135);
    for (const s of [1, -1]) lightLine(o, m.neon, [[s * 0.036, 0.05, -0.06], [s * 0.036, 0.38, -0.06], [s * 0.04, 0.45, -0.04]], 0.006, 0.004);
    return done(o);
  },
  rocket(m) {
    const o = O();
    M(o, cyl(0.08, 0.08, 1.0, 8), m.armor, 0, 0.35, -0.09);
    M(o, cyl(0.09, 0.08, 0.1, 8), m.armor2, 0, 0.88, -0.09);
    M(o, torus(0.074, 0.008, 3, 8), m.accent, 0, 0.935, -0.09, Math.PI / 2);
    M(o, cyl(0.09, 0.09, 0.08, 8), m.armor2, 0, -0.16, -0.09);
    lightLine(o, m.neon, [[0, -0.1, -0.172], [0, 0.8, -0.172]], 0.008, 0.006);
    M(o, blk(0.05, 0.05, 0.11, 0.012), m.frame, 0, -0.01, 0.04, -0.25);
    M(o, blk(0.04, 0.2, 0.06, 0.01), m.frame, 0.1, 0.4, -0.1);
    sight(o, m, 0.4, -0.2);
    return done(o);
  },
  arc(m) {
    const o = O();
    body(o, m, 0.55, 0.1, 0.08, m.frame, m.armor2);
    for (let i = 0; i < 4; i++) M(o, torus(0.05, 0.01, 3, 6), m.neon, 0, 0.3 + i * 0.09, -0.06, Math.PI / 2);
    M(o, ball(0.04, 0), m.accent, 0, 0.68, -0.06);
    stock(o, m, m.armor, 0.2);
    return done(o);
  },
  minigun(m) {
    const o = O();
    M(o, blk(0.15, 0.3, 0.15, 0.03), m.armor, 0, 0.12, -0.08);
    M(o, blk(0.16, 0.04, 0.16, 0.01), m.armor2, 0, 0.27, -0.08);
    M(o, blk(0.05, 0.05, 0.11, 0.012), m.frame, 0, -0.01, 0.04, -0.25);
    const b = G(o, 0, 0.55, -0.08);
    for (let i = 0; i < 6; i++) M(b, cyl(0.016, 0.016, 0.55, 6), m.frame, Math.cos(i * 1.047) * 0.045, 0, Math.sin(i * 1.047) * 0.045);
    for (const y of [0.2, -0.15]) M(b, cyl(0.07, 0.07, 0.03, 6), m.joint, 0, y, 0);
    M(b, torus(0.07, 0.006, 3, 6), m.neon, 0, 0.24, 0, Math.PI / 2);
    mergeContainer(b);
    b.userData.spinY = 0.0001; // fica separado (o combate pode girar o tambor)
    M(o, blk(0.1, 0.12, 0.1, 0.02), m.armor2, 0.12, 0.1, -0.06);
    return done(o);
  },
  grenade(m) {
    const o = O();
    body(o, m, 0.4, 0.08, 0.07);
    M(o, cyl(0.075, 0.075, 0.14, 6), m.frame, 0, 0.2, -0.06);
    for (let i = 0; i < 6; i++) M(o, cyl(0.016, 0.016, 0.142, 6), m.neon, Math.cos(i * 1.047) * 0.045, 0.2, -0.06 + Math.sin(i * 1.047) * 0.045);
    M(o, cyl(0.045, 0.045, 0.28, 6), m.armor, 0, 0.42, -0.06);
    M(o, cyl(0.035, 0.035, 0.01, 6), m.accent, 0, 0.565, -0.06);
    stock(o, m, m.frame, 0.2);
    return done(o);
  },
  laser(m) {
    const o = O();
    body(o, m, 0.62, 0.08, 0.07, m.white, m.armor);
    for (let i = 0; i < 3; i++) M(o, ball(0.035, 0), m.neon, 0, 0.3 + i * 0.12, -0.1);
    M(o, cyl(0.012, 0.03, 0.12, 6), m.joint, 0, 0.68, -0.045);
    stock(o, m, m.white, 0.22);
    return done(o);
  },
  flamer(m, x) {
    const o = O();
    body(o, m, 0.5, 0.07, 0.06, m.frame, m.armor2);
    for (const s of [1, -1]) {
      M(o, cyl(0.04, 0.04, 0.3, 6), m.armor, s * 0.065, 0.15, 0.03);
      M(o, torus(0.041, 0.005, 3, 6), x.red, s * 0.065, 0.22, 0.03, Math.PI / 2);
    }
    M(o, cyl(0.03, 0.05, 0.12, 6), m.joint, 0, 0.53, -0.045);
    M(o, ball(0.02, 0), x.red, 0, 0.6, -0.085);
    return done(o);
  },
  gravity(m, x) {
    const o = O();
    body(o, m, 0.5, 0.09, 0.08, m.frame, m.armor);
    for (let i = 0; i < 3; i++) {
      const r = M(o, torus(0.08 - i * 0.012, 0.01, 3, 8), m.accent, 0, 0.42 + i * 0.07, -0.06, Math.PI / 2);
      r.userData.spinY = 1.5 + i;
    }
    M(o, ball(0.04, 1), x.holo, 0, 0.5, -0.06);
    stock(o, m, m.armor2, 0.2);
    return done(o);
  },
};

// ---------------- acessórios ----------------
// add(osso, x, y, z) devolve um contêiner da parte certa (cabeca/pernas/...), já registrado no rig
export const ACC_BUILD = {
  scarf(rig, m, x, add) {
    // gola do lenço; as pontas em verlet são do animador (só aparecem com este acessório)
    const o = add(rig.neck, 0, 0.03, 0);
    M(o, torus(0.09, 0.035, 4, 8), m.accent, 0, 0, 0, Math.PI / 2);
  },
  pack(rig, m, x, add) {
    const o = add(rig.chest, 0, 0.12, -0.24);
    M(o, blk(0.28, 0.3, 0.1, 0.03), m.armor2);
    for (const s of [1, -1]) {
      M(o, cyl(0.045, 0.045, 0.34, 6), m.armor, s * 0.095, 0, -0.07);
      M(o, cyl(0.048, 0.048, 0.035, 6), m.accent, s * 0.095, 0.09, -0.07);
      M(o, cyl(0.035, 0.045, 0.06, 6), m.frame, s * 0.095, -0.2, -0.07);
    }
    lightLine(o, m.neon, [[-0.1, 0.12, 0.052], [0.1, 0.12, 0.052]]);
  },
  pauldron(rig, m, x, add) {
    const o = add(rig.arms[1].upper, -0.06, 0.08, 0);
    for (let i = 0; i < 3; i++) M(o, blk(0.2 - i * 0.025, 0.06, 0.24 - i * 0.02, 0.02, { tx: 0.8 }), i ? m.armor2 : m.armor, -0.015 * i, -0.045 * i, 0, 0, 0, 0.45);
    M(o, cyl(0, 0.025, 0.12, 4), m.gold, -0.04, 0.08, 0, 0, 0, 0.6);
    lightLine(o, m.neon, [[-0.09, -0.01, 0.12], [0.07, 0.07, 0.12]], 0.006, 0.004);
  },
  eye(rig, m, x, add) {
    const o = add(rig.head, -0.1, 0.05, 0.15);
    M(o, cyl(0.035, 0.035, 0.06, 6), m.armor2, 0, 0, 0, Math.PI / 2);
    M(o, cyl(0.026, 0.026, 0.008, 6), x.red, 0, 0, 0.032, Math.PI / 2);
    M(o, blk(0.012, 0.012, 0.14, 0.003), m.frame, -0.04, 0.03, -0.06);
  },
  filter(rig, m, x, add) {
    const o = add(rig.head, 0, -0.01, 0.17);
    M(o, blk(0.13, 0.065, 0.07, 0.016), m.frame);
    for (const s of [1, -1]) {
      M(o, cyl(0.034, 0.034, 0.07, 6), m.armor2, s * 0.085, -0.01, 0.01, 0, 0, Math.PI / 2 + s * 0.4);
      M(o, cyl(0.026, 0.026, 0.006, 6), m.accent, s * 0.115, -0.025, 0.01, 0, 0, Math.PI / 2 + s * 0.4);
    }
  },
  boots(rig, m, x, add) {
    for (const l of rig.legs) {
      const o = add(l.foot, 0, 0, 0);
      M(o, blk(0.2, 0.014, 0.3, 0.004), m.neon, 0, -DIM.ankle - 0.004, 0.02);
      for (const s of [1, -1]) lightLine(o, m.neon, [[s * 0.1, -0.05, -0.1], [s * 0.1, -0.02, 0.12]], 0.006, 0.006);
    }
  },
  shuriken(rig, m, x, add) {
    const o = add(rig.hips, 0, 0.04, 0);
    M(o, torus(0.24, 0.022, 3, 10), m.frame, 0, 0, 0, Math.PI / 2, 0, 0, 1, 0.8, 1);
    const star = prism([[0, 0.06], [0.014, 0.014], [0.06, 0], [0.014, -0.014], [0, -0.06], [-0.014, -0.014], [-0.06, 0], [-0.014, 0.014]], 0.008, 0.002);
    for (let i = 0; i < 5; i++) {
      const a = 0.9 + i * 0.32;
      M(o, star, m.white, Math.sin(a) * 0.255, 0, Math.cos(a) * 0.2, 0, a, Math.PI / 4);
      M(o, cyl(0.012, 0.012, 0.012, 6), m.neon, Math.sin(a) * 0.262, 0, Math.cos(a) * 0.206, Math.PI / 2, a, 0);
    }
  },
  cloak(rig, m, x, add) {
    const o = add(rig.chest, 0, 0.3, -0.2);
    // o pano é um tecido simulado pelo animador (13 x 22 partículas); aqui só a barra dos ombros
    rig.clothSpec = { holder: o, width: 0.62, length: 1.15, material: x.cloak };
    M(o, blk(0.44, 0.045, 0.06, 0.012), m.armor2, 0, 0, 0.02);
    lightLine(o, m.neon, [[-0.2, 0, 0.052], [0.2, 0, 0.052]], 0.006, 0.004);
  },
  spine(rig, m, x, add) {
    for (const [j, n, z] of [[rig.spine0, 2, -0.13], [rig.spine1, 2, -0.14], [rig.chest, 4, -0.2]]) {
      const o = add(j, 0, 0, z);
      for (let i = 0; i < n; i++) {
        M(o, blk(0.07, 0.04, 0.045, 0.01), m.joint, 0, 0.03 + i * 0.065, 0);
        M(o, blk(0.09, 0.008, 0.02, 0.002), m.neon, 0, 0.052 + i * 0.065, -0.012);
      }
    }
  },
  amulet(rig, m, x, add) {
    const o = add(rig.chest, 0, 0.2, 0.19);
    M(o, torus(0.1, 0.006, 3, 8, Math.PI), m.gold, 0, 0.06, -0.02, 0, 0, Math.PI);
    M(o, ball(0.036, 0), m.accent, 0, -0.04, 0.01);
  },
};

export function buildMelee(id, m, x) {
  return (WEAPON_BUILD[id] ?? WEAPON_BUILD.katana)(m, x);
}
export function buildGun(id, m, x, fallback = 'pulse') {
  const g = (GUN_BUILD[id] ?? GUN_BUILD[fallback])(m, x);
  g.userData.weaponId = GUN_BUILD[id] ? id : fallback; // a mira escolhe a postura por arma
  return g;
}
