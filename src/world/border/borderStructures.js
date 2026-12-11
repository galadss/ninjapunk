import { hashFloat } from '../../core/prng.js';
import { COLORS } from '../lots/chunkOutput.js';
import { CONFIG } from '../../config.js';

const S = CONFIG.worldScale;
const SQ = Math.sqrt(S);

// Estruturas de transição entre cidades vizinhas, escolhidas por par de cidades:
//  - autoestrada interestadual elevada (tabuleiro + pilares), sobre a linha da fronteira;
//  - canal de energia (escavado no relevo) com pontes;
//  - muralha de contenção escalável com portões abertos.
// Âncoras numa grade global de 6 m (determinística e contínua entre chunks).
const STEP = 6 * S;

export function buildBorders(ctx, out) {
  const { x0, z0, size, world } = ctx;
  let count = 0;
  const gx0 = Math.ceil(x0 / STEP) * STEP;
  const gz0 = Math.ceil(z0 / STEP) * STEP;
  for (let gx = gx0; gx < x0 + size; gx += STEP) {
    for (let gz = gz0; gz < z0 + size; gz += STEP) {
      const a = world.atlas.sample(gx, gz);
      if (a.borderDist > 3.2 * S) continue;
      count++;
      const tx = -a.bnz; // tangente da fronteira
      const tz = a.bnx;
      const ry = Math.atan2(tx, tz);
      const ia = Math.round(gx / STEP);
      const ja = Math.round(gz / STEP);
      const h = hashFloat(ia, ja, world.seed + 501);
      const pal = [a.city.palette[0], a.other.palette[0]];
      if (a.borderType === 'highway') highway(ctx, gx, gz, ry, tx, tz, a, h, ia + ja, pal, out);
      else if (a.borderType === 'energy') energy(ctx, gx, gz, ry, a, h, pal, out);
      else wall(ctx, gx, gz, ry, tx, tz, a, ia, ja, pal, out);
    }
  }
  return count;
}

function highway(ctx, x, z, ry, tx, tz, a, h, parity, pal, out) {
  const y = ctx.world.baseElevation(x, z) + 17 * S;
  const W = 16 * S;
  const L = 8.6 * S;
  out.struct(x, y, z, W, 1.2 * SQ, L, ry, 0, COLORS.concrete, true);
  // guarda-corpos com faixas neon e iluminação de pista
  for (const s of [-1, 1]) {
    const ox = Math.cos(ry) * s * (W / 2);
    const oz = -Math.sin(ry) * s * (W / 2);
    out.struct(x + ox, y + 1.1 * SQ, z + oz, 0.4 * SQ, 1.0 * SQ, L, ry, 0, COLORS.steel, true);
    out.neon({ x: x + ox * 1.03, y: y + 0.2, z: z + oz * 1.03, rotY: ry + (s > 0 ? Math.PI / 2 : -Math.PI / 2), w: L, h: 0.25 * SQ, color: s > 0 ? pal[0] : pal[1], kind: 0 });
  }
  out.neon({ x, y: y + 0.62 * SQ, z, rotY: ry, rotX: -Math.PI / 2, w: 0.25 * SQ, h: L * (h < 0.5 ? 0.5 : 0.01), color: [1, 0.85, 0.5], kind: 0 });
  if (parity % 2 === 0) {
    const g = ctx.ghSafe(x, z);
    out.cyl(x, (g - 1 + y) / 2, z, 1.3 * S, y - g + 1, 0, 0, COLORS.concrete, true);
  }
}

function energy(ctx, x, z, ry, a, h, pal, out) {
  const nx = a.bnx;
  const nz = a.bnz;
  if (h < 0.1) {
    // ponte atravessando o canal (perpendicular à fronteira)
    const ya = ctx.ghSafe(x + nx * 11 * S, z + nz * 11 * S);
    const yb = ctx.ghSafe(x - nx * 11 * S, z - nz * 11 * S);
    const y = Math.max(ya, yb) + 0.4;
    const by = Math.atan2(nx, nz);
    out.struct(x, y, z, 6 * SQ, 0.6, 24 * S, by, 0, COLORS.steel, true);
    for (const s of [-1, 1]) {
      const ox = Math.cos(by) * s * 3 * SQ;
      const oz = -Math.sin(by) * s * 3 * SQ;
      out.struct(x + ox, y + 0.8, z + oz, 0.2, 1.0, 24 * S, by, 0, COLORS.metal, false);
      out.neon({ x: x + ox, y: y + 1.35, z: z + oz, rotY: by + Math.PI / 2, w: 24 * S, h: 0.12, color: pal[s > 0 ? 0 : 1], kind: 0 });
    }
  } else if (h < 0.3) {
    // pilone de energia na margem
    for (const s of [-1, 1]) {
      const px = x + nx * 8.5 * S * s;
      const pz = z + nz * 8.5 * S * s;
      const g = ctx.ghSafe(px, pz);
      out.cyl(px, g + 5 * S, pz, 0.35 * S, 10 * S, 0, 0, COLORS.steel, true);
      out.neon({ x: px, y: g + 10.3 * S, z: pz, rotY: ry, w: 1.6 * S, h: 0.6 * S, color: pal[s > 0 ? 0 : 1], kind: 1, phase: h * 10, glyph: h });
    }
  }
}

function wall(ctx, x, z, ry, tx, tz, a, ia, ja, pal, out) {
  const g = ctx.ghSafe(x, z);
  const along = Math.round((x * tx + z * tz) / (30 * S));
  const gate = hashFloat(along, 0, ctx.world.seed + 777) < 0.28;
  const H = 16 * S;
  if (gate) {
    // portão aberto: arco neon sem bloqueio
    out.neon({ x, y: g + H - 1 * S, z, rotY: ry + Math.PI / 2, w: 6.5 * S, h: 0.4 * S, color: pal[0], kind: 0 });
    out.neon({ x, y: g + H - 2.2 * S, z, rotY: ry + Math.PI / 2, w: 5 * S, h: 1.2 * S, color: pal[1], kind: 1, phase: 0.3, glyph: (ia * 31 + ja) % 97 / 97 });
    return;
  }
  out.struct(x, g - 2 + H / 2, z, 3 * S, H, 6.4 * S, ry, 0, COLORS.concrete, true);
  for (const s of [-1, 1]) {
    const ox = Math.cos(ry) * s * 1.52 * S;
    const oz = -Math.sin(ry) * s * 1.52 * S;
    out.neon({ x: x + ox, y: g + H - 3 * S, z: z + oz, rotY: ry + (s > 0 ? Math.PI / 2 : -Math.PI / 2), w: 6.4 * S, h: 0.3 * S, color: pal[s > 0 ? 0 : 1], kind: 0 });
  }
}
