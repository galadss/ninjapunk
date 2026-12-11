import { makeObb, toWorld } from './obb.js';
import { poissonRect } from './poisson.js';
import { COLORS } from './chunkOutput.js';
import { CONFIG } from '../../config.js';

// S multiplica massas e letreiros grandes; SQ (√S) engrossa detalhes que precisam ser vistos
// de longe. Escadas, saliências, contêineres e letreiros de loja continuam em metros.
const S = CONFIG.worldScale;
const SQ = Math.sqrt(S);
const SK = Math.sqrt(Math.max(1, S / 5)); // 1 em 5x; afasta detalhes repetidos nas escalas grandes

// Kits de construção por arquétipo. Cada função recebe a folha do BSP (OBB alinhada à rua,
// frente = +Z local), calcula a fundação no relevo e emite blocos, neons, adereços e colisores.
// Retorna um "nó aéreo" usado pelo WFC das conexões entre telhados.

const _p = { x: 0, z: 0 };

export function faces(o) {
  const a = o.ang;
  const mk = (lx, lz, rotY, len) => {
    toWorld(o, lx, lz, _p);
    return { px: _p.x, pz: _p.z, nx: Math.sin(rotY), nz: Math.cos(rotY), tx: Math.cos(rotY), tz: -Math.sin(rotY), rotY, len };
  };
  return {
    front: mk(0, o.hz, a, o.hx * 2),
    back: mk(0, -o.hz, a + Math.PI, o.hx * 2),
    right: mk(o.hx, 0, a + Math.PI / 2, o.hz * 2),
    left: mk(-o.hx, 0, a - Math.PI / 2, o.hz * 2),
  };
}

// Fundação: mede o chão nos cantos; se houver desnível, cria um embasamento até o ponto
// mais baixo para o prédio não flutuar nem ficar enterrado na ladeira.
function foundation(ctx, o, out, rng) {
  if (ctx.pad != null) return { base: ctx.pad, gMin: ctx.pad }; // já está sobre o embasamento
  let gMin = Infinity;
  let gMax = -Infinity;
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) {
    toWorld(o, sx * o.hx, sz * o.hz, _p);
    const g = ctx.gh(_p.x, _p.z);
    gMin = Math.min(gMin, g);
    gMax = Math.max(gMax, g);
  }
  if (gMax - gMin > 0.25) {
    const base = gMax + 0.3;
    out.box(o, gMin - 1.5, base - gMin + 1.5, [rng.next(), 0, 0, 0.15], [0.035, 0.032, 0.04]);
    return { base, gMin };
  }
  return { base: gMin, gMin };
}

function signColor(rng, palette) {
  return rng.pick(palette);
}

// Letreiros nas fachadas (loja no térreo, bandeiras verticais, outdoor, anel no topo)
function facadeNeons(o, base, top, palette, rng, out, density = 1) {
  const f = faces(o);
  const fr = f.front;
  if (rng.chance(0.75 * density)) {
    const w = fr.len * rng.range(0.3, 0.65);
    const off = rng.range(-0.5, 0.5) * (fr.len - w);
    out.neon({ x: fr.px + fr.nx * 0.06 + fr.tx * off, y: base + rng.range(3.2, 4.6), z: fr.pz + fr.nz * 0.06 + fr.tz * off, rotY: fr.rotY, w, h: rng.range(0.9, 1.5), color: signColor(rng, palette), kind: 1, phase: rng.next(), glyph: rng.next(), flicker: rng.chance(0.15) ? 0.7 : 0 });
  }
  const blades = rng.chance(0.6 * density) ? rng.int(1, 2) : 0;
  for (let i = 0; i < blades; i++) {
    const w = rng.range(1.6, 2.8) * SQ;
    const h = rng.range(4, 12) * SQ;
    const yLo = base + h / 2 + 5;
    const yHi = Math.min(top - 2, base + 40 * S) - h / 2;
    if (yHi < yLo) break;
    const off = rng.range(-0.42, 0.42) * fr.len;
    out.neon({ x: fr.px + fr.nx * (w / 2 + 0.25) + fr.tx * off, y: rng.range(yLo, yHi), z: fr.pz + fr.nz * (w / 2 + 0.25) + fr.tz * off, rotY: fr.rotY + Math.PI / 2, w, h, color: signColor(rng, palette), kind: 1, phase: rng.next(), glyph: rng.next(), flicker: rng.chance(0.2) ? 0.6 : 0 });
  }
  if (top - base > 26 * S && rng.chance(0.4 * density)) {
    const fc = rng.pick([f.front, f.left, f.right, f.back]);
    const w = fc.len * rng.range(0.45, 0.8);
    const h = rng.range(3, 7) * S;
    out.neon({ x: fc.px + fc.nx * 0.08, y: base + rng.range(12 * S, Math.max(13 * S, top - base - h)), z: fc.pz + fc.nz * 0.08, rotY: fc.rotY, w, h, color: signColor(rng, palette), kind: 1, phase: rng.next(), glyph: rng.next() });
  }
}

function roofRing(o, y, color, out) {
  for (const fc of Object.values(faces(o))) {
    out.neon({ x: fc.px + fc.nx * 0.07, y, z: fc.pz + fc.nz * 0.07, rotY: fc.rotY, w: fc.len, h: 0.32 * SQ, color, kind: 0 });
  }
}

// Adereços de telhado com Poisson Disk (antenas, dutos, caixas d'água, coberturas)
function roofProps(o, y, rng, out, palette, opts = {}) {
  const r = (opts.spacing ?? 3.2) * SQ;
  const pts = poissonRect(rng, Math.max(0, o.hx * 2 - 1.6), Math.max(0, o.hz * 2 - 1.6), r, 12, Math.round((opts.max ?? 6) * 1.5));
  for (const p of pts) {
    const lx = p.x - (o.hx - 0.8);
    const lz = p.z - (o.hz - 0.8);
    toWorld(o, lx, lz, _p);
    const t = rng.next();
    if (t < 0.4) {
      const s = rng.range(1.2, 2.4) * SQ;
      const h = rng.range(0.8, 1.8) * SQ;
      out.struct(_p.x, y + h / 2, _p.z, s, h, s * rng.range(0.8, 1.4), o.ang, 0, COLORS.steel, s > 1.6);
    } else if (t < 0.6) {
      const h = rng.range(4, 14) * SQ;
      out.cyl(_p.x, y + h / 2, _p.z, 0.12 * SQ, h, 0, 0, COLORS.steel, false);
      out.neon({ x: _p.x, y: y + h + 0.2, z: _p.z, rotY: rng.next() * 3, w: 0.5, h: 0.5, color: palette[2] || palette[0], kind: 2, phase: rng.next() });
    } else if (t < 0.78) {
      const rad = rng.range(0.8, 1.4) * SQ;
      const h = rng.range(1.6, 2.6) * SQ;
      out.cyl(_p.x, y + 0.6 + h / 2, _p.z, rad, h, 0, 0, opts.tankColor ?? COLORS.tank, true);
    } else if (t < 0.9) {
      const len = rng.range(2.5, 5);
      out.cyl(_p.x, y + 0.6, _p.z, 0.35, len, o.ang + (rng.chance(0.5) ? Math.PI / 2 : 0), Math.PI / 2, COLORS.metal, false);
    } else {
      // cobertura elevada: plataforma extra para saltar
      const s = rng.range(2.2, 3.4);
      out.struct(_p.x, y + 2.6, _p.z, s, 0.2, s, o.ang, 0, COLORS.metal, true);
      out.cyl(_p.x, y + 1.25, _p.z, 0.08, 2.5, 0, 0, COLORS.metal, false);
    }
  }
}

// Saliências na fachada lateral: escada de plataformas para escalar com salto/salto duplo
function wallLedges(o, base, top, rng, out, color) {
  const f = faces(o);
  const fc = rng.chance(0.5) ? f.left : f.right;
  let y = base + rng.range(3.2, 3.8);
  let side = rng.range(-0.25, 0.25);
  const maxY = Math.min(top - 1.5, base + 48 * SQ);
  let n = 0;
  while (y < maxY && n++ < 40) {
    const off = side * fc.len;
    out.struct(fc.px + fc.nx * 0.65 + fc.tx * off, y, fc.pz + fc.nz * 0.65 + fc.tz * off, 2.4, 0.25, 1.3, fc.rotY, 0, COLORS.metal, true);
    out.neon({ x: fc.px + fc.nx * 1.31 + fc.tx * off, y: y - 0.05, z: fc.pz + fc.nz * 1.31 + fc.tz * off, rotY: fc.rotY, w: 2.4, h: 0.1, color, kind: 0 });
    y += rng.range(3.0, 3.6) * Math.min(1.8, SK); // até ~6,5 m: alcançável com um pulo
    side = Math.max(-0.35, Math.min(0.35, side + rng.range(-0.25, 0.25)));
  }
}

// ---------------- Metrópole: torres modernas com recuos ----------------
function metropolisTower(ctx, o, city, rng, out) {
  const r = city.rules;
  const pal = city.palette;
  const { base, gMin } = foundation(ctx, o, out, rng);
  const hTotal = r.height[0] + Math.pow(rng.next(), 2.1) * (r.height[1] - r.height[0]);
  const style = rng.range(0.3, 1);
  const lit = rng.range(0.08, 0.4);
  const tint = [0.018 + rng.next() * 0.01, 0.02 + rng.next() * 0.01, 0.03 + rng.next() * 0.015];
  const hb = hTotal > 60 * S ? hTotal * rng.range(0.4, 0.65) : hTotal;
  const y0 = base === gMin ? gMin - 0.5 : base;
  out.box(o, y0, base + hb - y0, [rng.next(), 1, lit, style], tint);
  let cur = o;
  let top = base + hb;
  let remaining = hTotal - hb;
  let tiers = 0;
  while (remaining > 5 * S && tiers < 2) {
    const ix = rng.range(1.2 * S, Math.max(1.3 * S, cur.hx * 0.3));
    const iz = rng.range(1.2 * S, Math.max(1.3 * S, cur.hz * 0.3));
    if (cur.hx - ix < 2.5 * S || cur.hz - iz < 2.5 * S) break;
    const h = tiers === 0 && remaining > 50 * S ? remaining * rng.range(0.55, 0.75) : remaining;
    const c = ChunkLocal(cur, rng.range(-0.4, 0.4) * ix, rng.range(-0.4, 0.4) * iz);
    cur = makeObb(c.x, c.z, cur.hx - ix, cur.hz - iz, cur.ang);
    out.box(cur, top, h, [rng.next(), 1, lit, style], tint);
    top += h;
    remaining -= h;
    tiers++;
  }
  facadeNeons(o, base, base + hb, pal, rng, out, r.neon);
  if (rng.chance(0.55)) roofRing(cur, top - 0.7, rng.pick(pal), out);
  if (rng.chance(0.3)) {
    const c = rng.pick(pal);
    for (const [sx, sz] of [[1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      toWorld(o, sx * (o.hx + 0.08 * SQ), sz * (o.hz + 0.08 * SQ), _p);
      out.neon({ x: _p.x, y: base + hb / 2, z: _p.z, rotY: o.ang + Math.atan2(sx, sz), w: 0.3 * SQ, h: hb, color: c, kind: 0 });
    }
  }
  if (rng.chance(0.5)) wallLedges(o, base, base + hb, rng, out, rng.pick(pal));
  roofProps(cur, top, rng, out, pal);
  return { obb: o, roofObb: cur, top, base, baseTop: base + hb };
}

function ChunkLocal(o, lx, lz) {
  toWorld(o, lx, lz, _p);
  return { x: _p.x, z: _p.z };
}

// ---------------- Megafavela: blocos empilhados em balanço ----------------
const FAVELA_TINTS = [
  [0.06, 0.025, 0.02], [0.02, 0.045, 0.05], [0.055, 0.045, 0.018], [0.04, 0.02, 0.05], [0.035, 0.035, 0.04], [0.02, 0.04, 0.025],
];
function favelaStack(ctx, o, city, rng, out) {
  const r = city.rules;
  const pal = city.palette;
  const { base, gMin } = foundation(ctx, o, out, rng);
  const floors = rng.int(2, Math.max(2, Math.round(r.height[1] / (3.4 * S))));
  let y = base === gMin ? gMin - 0.4 : base;
  let first = true;
  let cur = o;
  let top = base;
  const lit = rng.range(0.25, 0.6);
  for (let k = 0; k < floors; k++) {
    const h = rng.range(2.8, 3.6) * S * (rng.chance(0.2) ? 2 : 1);
    const hx = Math.min(o.hx, o.hx * rng.range(0.7, 1.0));
    const hz = Math.min(o.hz, o.hz * rng.range(0.7, 1.0));
    const c = ChunkLocal(o, rng.range(-1, 1) * (o.hx - hx), rng.range(-1, 1) * (o.hz - hz));
    cur = makeObb(c.x, c.z, hx, hz, o.ang + (rng.chance(0.15) ? rng.range(-0.12, 0.12) : 0));
    const hh = first ? base + h - y : h;
    out.box(cur, y, hh, [rng.next(), 1, lit, rng.range(0, 0.3)], rng.pick(FAVELA_TINTS));
    y += hh;
    top = y;
    first = false;
    if (rng.chance(0.25)) {
      const fc = rng.pick(Object.values(faces(cur)));
      out.neon({ x: fc.px + fc.nx * 0.06, y: y - rng.range(0.8, 1.6) * SQ, z: fc.pz + fc.nz * 0.06, rotY: fc.rotY, w: Math.min(fc.len * 0.6, rng.range(1.5, 3.5) * SQ), h: rng.range(0.5, 0.9) * SQ, color: rng.pick(pal), kind: 1, phase: rng.next(), glyph: rng.next(), flicker: rng.chance(0.3) ? 0.8 : 0 });
    }
    if (top - base > r.height[1]) break;
  }
  // telhado de zinco + caixas d'água
  out.struct(cur.x, top + 0.08, cur.z, cur.hx * 2 + 0.4, 0.16, cur.hz * 2 + 0.4, cur.ang, 0, COLORS.rust, false);
  roofProps(cur, top + 0.16, rng, out, pal, { spacing: 2.6, max: 4, tankColor: [0.03, 0.08, 0.16] });
  facadeNeons(o, base, top, pal, rng, out, 0.5);
  return { obb: o, roofObb: cur, top: top + 0.16, base, baseTop: top };
}

// ---------------- Cidadela: torres monumentais simétricas ----------------
function citadelTower(ctx, o, city, rng, out) {
  const r = city.rules;
  const pal = city.palette;
  const { base, gMin } = foundation(ctx, o, out, rng);
  const hTotal = r.height[0] + Math.pow(rng.next(), 1.6) * (r.height[1] - r.height[0]);
  const lit = rng.range(0.1, 0.3);
  const tint = [0.03, 0.03, 0.04];
  const style = rng.range(0, 0.4);
  const y0 = base === gMin ? gMin - 0.5 : base;
  const n = rng.int(2, 4);
  let cur = o;
  let y = y0;
  let top = base;
  let firstTop = base;
  for (let k = 0; k < n; k++) {
    const h = (k === 0 ? base - y0 : 0) + (hTotal / n) * rng.range(0.85, 1.15);
    out.box(cur, y, h, [rng.next(), 1, lit, style], tint);
    y += h;
    top = y;
    if (k === 0) firstTop = y;
    roofRing(cur, y - 0.4 * SQ, pal[k % pal.length], out);
    const s = rng.range(0.72, 0.85);
    cur = makeObb(cur.x, cur.z, cur.hx * s, cur.hz * s, cur.ang);
    if (cur.hx < 2 * S) break;
  }
  const crown = rng.range(4, 12) * S;
  out.cyl(cur.x, top + crown / 2, cur.z, 0.25 * SQ, crown, 0, 0, COLORS.steel);
  out.neon({ x: cur.x, y: top + crown + 0.3, z: cur.z, rotY: 0, w: 0.7 * SQ, h: 0.7 * SQ, color: pal[0], kind: 2, phase: rng.next() });
  facadeNeons(o, base, top, pal, rng, out, r.neon);
  if (rng.chance(0.6)) wallLedges(o, base, top, rng, out, pal[1]);
  return { obb: o, roofObb: o, top: firstTop, base, baseTop: firstTop };
}

// ---------------- Industrial: galpões, chaminés, pátios de contêineres ----------------
const CONTAINER_COLORS = [[0.2, 0.05, 0.03], [0.03, 0.08, 0.18], [0.03, 0.14, 0.12], [0.22, 0.1, 0.02], [0.12, 0.12, 0.13], [0.15, 0.03, 0.1]];
function warehouse(ctx, o, city, rng, out) {
  const r = city.rules;
  const pal = city.palette;
  const { base, gMin } = foundation(ctx, o, out, rng);
  const h = rng.range(r.height[0], r.height[1]);
  const y0 = base === gMin ? gMin - 0.5 : base;
  out.box(o, y0, base + h - y0, [rng.next(), rng.chance(0.4) ? 1 : 0, 0.15, 0.95], [0.035, 0.035, 0.03]);
  // faixa âmbar de segurança + portão iluminado
  const fr = faces(o).front;
  out.neon({ x: fr.px + fr.nx * 0.07, y: base + h - 1.2 * SQ, z: fr.pz + fr.nz * 0.07, rotY: fr.rotY, w: fr.len, h: 0.25 * SQ, color: pal[0], kind: 0 });
  out.neon({ x: fr.px + fr.nx * 0.07, y: base + 3, z: fr.pz + fr.nz * 0.07, rotY: fr.rotY, w: Math.min(8 * S, fr.len * 0.5), h: 0.2 * SQ, color: pal[1], kind: 0 });
  // dutos e exaustores no telhado
  roofProps(o, base + h, rng, out, pal, { spacing: 4.5, max: 6 });
  const node = { obb: o, roofObb: o, top: base + h, base, baseTop: base + h };
  // chaminé
  if (rng.chance(0.45)) {
    const rad = rng.range(1.2, 2.2) * S;
    const ch = rng.range(25, 48) * S;
    const c = ChunkLocal(o, rng.range(-0.5, 0.5) * o.hx, rng.range(-0.5, 0.5) * o.hz);
    out.cyl(c.x, base + h + ch / 2, c.z, rad, ch, 0, 0, [0.09, 0.08, 0.08], true);
    for (const yy of [ch * 0.6, ch - 1.5 * S]) {
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2;
        out.neon({ x: c.x + Math.sin(a) * (rad + 0.05), y: base + h + yy, z: c.z + Math.cos(a) * (rad + 0.05), rotY: a, w: rad * 1.45, h: 0.3 * SQ, color: pal[0], kind: 0 });
      }
    }
    out.neon({ x: c.x, y: base + h + ch + 0.4 * S, z: c.z, rotY: 0, w: 0.8 * S, h: 0.8 * S, color: [1, 0.08, 0.1], kind: 2, phase: rng.next() });
    node.chimney = { x: c.x, z: c.z, top: base + h + ch };
  }
  return node;
}

export function containerYard(ctx, o, city, rng, out) {
  const L = 6.1;
  const W = 2.45;
  const H = 2.6;
  const cols = Math.floor((o.hx * 2) / (L + 0.6));
  const rows = Math.floor((o.hz * 2) / (W + 0.4));
  // pátios 5x maiores: corredores largos a cada 4 colunas / 6 fileiras e no máximo ~70 pilhas
  const keep = Math.min(0.82, 70 / Math.max(1, cols * rows * 0.6));
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      if (i % 5 === 4 || j % 7 === 6 || !rng.chance(keep)) continue;
      const lx = -o.hx + (i + 0.5) * (L + 0.6);
      const lz = -o.hz + (j + 0.5) * (W + 0.4);
      const c = ChunkLocal(o, lx, lz);
      const g = ctx.gh(c.x, c.z);
      const stack = rng.int(1, 3);
      for (let k = 0; k < stack; k++) {
        out.struct(c.x, g + H * (k + 0.5), c.z, L, H, W, o.ang, 0, rng.pick(CONTAINER_COLORS), false);
      }
      out.colliders.push(makeObb(c.x, c.z, L / 2, W / 2, o.ang, g - 1, g + H * stack, { kind: 'solid' }));
    }
  }
  // poste de luz do pátio
  const c = ChunkLocal(o, o.hx - 1, o.hz - 1);
  const g = ctx.gh(c.x, c.z);
  out.cyl(c.x, g + 6 * SQ, c.z, 0.15 * SQ, 12 * SQ, 0, 0, COLORS.steel);
  out.neon({ x: c.x, y: g + 12 * SQ + 0.1, z: c.z, rotY: o.ang, rotX: Math.PI / 2, w: 2.5 * SQ, h: 0.6 * SQ, color: city.palette[0], kind: 0 });
}

// Praça aberta com adereços por Poisson Disk
export function plaza(ctx, o, city, rng, out) {
  const pal = city.palette;
  const pts = poissonRect(rng, o.hx * 2 - 2, o.hz * 2 - 2, 4.5 * SQ, 15, 30);
  for (const p of pts) {
    const c = ChunkLocal(o, p.x - (o.hx - 1), p.z - (o.hz - 1));
    const g = ctx.pad ?? ctx.gh(c.x, c.z);
    const t = rng.next();
    if (t < 0.35) {
      // floreira / banco (bom para saltar)
      out.struct(c.x, g + 0.35, c.z, rng.range(1.5, 3), 0.7, rng.range(0.8, 1.4), o.ang, 0, COLORS.concrete, true);
    } else if (t < 0.6) {
      // totem neon
      const h = rng.range(3, 6);
      out.struct(c.x, g + h / 2, c.z, 0.6, h, 0.6, o.ang, 0, COLORS.metal, true);
      out.neon({ x: c.x, y: g + h / 2, z: c.z, rotY: o.ang + Math.PI / 4, w: 0.7, h: h * 0.85, color: rng.pick(pal), kind: 1, phase: rng.next(), glyph: rng.next() });
    } else if (t < 0.8) {
      // quiosque com cobertura (plataforma)
      out.struct(c.x, g + 1.3, c.z, 2.6, 2.6, 2.6, o.ang, 0, COLORS.steel, true);
      out.struct(c.x, g + 2.75, c.z, 3.6, 0.2, 3.6, o.ang, 0, COLORS.metal, true);
      const fr = faces(makeObb(c.x, c.z, 1.3, 1.3, o.ang)).front;
      out.neon({ x: fr.px + fr.nx * 0.05, y: g + 2.2, z: fr.pz + fr.nz * 0.05, rotY: fr.rotY, w: 2.2, h: 0.6, color: rng.pick(pal), kind: 1, phase: rng.next(), glyph: rng.next() });
    } else {
      out.cyl(c.x, g + 3, c.z, 0.12, 6, 0, 0, COLORS.steel);
      out.neon({ x: c.x, y: g + 6.1, z: c.z, rotY: 0, rotX: Math.PI / 2, w: 1.2, h: 1.2, color: pal[2] || pal[0], kind: 0 });
    }
  }
}

export function buildLeaf(ctx, o, city, rng, out) {
  switch (city.archetype) {
    case 'metropolis':
      return metropolisTower(ctx, o, city, rng, out);
    case 'favela':
      return favelaStack(ctx, o, city, rng, out);
    case 'citadel':
      return citadelTower(ctx, o, city, rng, out);
    default:
      return warehouse(ctx, o, city, rng, out);
  }
}
