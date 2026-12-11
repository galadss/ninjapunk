import { makeObb, obbOverlap, samplePoints, toWorld } from './obb.js';
import { poissonRect } from './poisson.js';
import { buildLeaf, containerYard, faces, plaza } from './buildingKits.js';
import { COLORS } from './chunkOutput.js';
import { CONFIG } from '../../config.js';

const S = CONFIG.worldScale;

// Lotes alinhados às ruas:
//  1. candidatos por Poisson Disk na área edificável do chunk;
//  2. cada candidato vira uma OBB orientada pela borda da rua mais próxima (gradiente do
//     campo de distância), encostada no recuo de calçada e encolhida até caber;
//  3. subdivisão BSP do lote em prédios, deixando becos estreitos (bons para wall-run).
const _p = { x: 0, z: 0 };

export function planLots(ctx, rng, out) {
  const { x0, z0, size, world } = ctx;
  const center = world.atlas.sample(x0 + size / 2, z0 + size / 2).city;
  const spacing = center.rules.lotSpacing;
  const cands = poissonRect(rng, size - 2, size - 2, spacing * 0.65, 20, 400);
  const lots = [];
  const nodes = [];

  for (const c of cands) {
    const px = x0 + 1 + c.x;
    const pz = z0 + 1 + c.z;
    const a = world.atlas.sample(px, pz);
    const city = a.city;
    const r = city.rules;
    if (!buildable(ctx, px, pz, r, city)) continue;

    // orientação: frente (+Z local) aponta para a rua
    const gx = ctx.gc(px + 1, pz) - ctx.gc(px - 1, pz);
    const gz = ctx.gc(px, pz + 1) - ctx.gc(px, pz - 1);
    const gl = Math.hypot(gx, gz);
    const ang = gl > 1e-3 ? Math.atan2(-gx, -gz) : city.rot;
    const fx = Math.sin(ang);
    const fz = Math.cos(ang);

    let W = rng.range(r.lotW[0], r.lotW[1]);
    let D = rng.range(r.lotD[0], r.lotD[1]);
    // encosta a frente no recuo da calçada
    const clear = ctx.gc(px, pz);
    const shift = Math.max(0, Math.min(8 * S, clear - D / 2 - r.setback - 0.3));
    let ox = px + fx * shift;
    let oz = pz + fz * shift;
    let placed = null;
    for (let tries = 0; tries < 12 && !placed; tries++) {
      const o = makeObb(ox, oz, W / 2, D / 2, ang);
      const v = violation(ctx, o, r, city, lots);
      if (v.ok) placed = o;
      else if (v.canMove && tries < 8) {
        // desliza a OBB para longe da rua / da borda do chunk
        ox += v.mx;
        oz += v.mz;
      } else {
        W *= 0.85;
        D *= 0.85;
        if (W < r.lotW[0] * 0.45 || D < r.lotD[0] * 0.45) break;
      }
    }
    if (!placed) continue;
    lots.push({ obb: placed, city, alley: rng.range(r.alley[0], r.alley[1]) });
  }

  for (const lot of lots) {
    const { obb, city } = lot;
    const r = city.rules;
    ctx.pad = null;
    if (city.archetype === 'industrial' && rng.chance(r.yardChance)) {
      containerYard(ctx, obb, city, rng, out);
      continue;
    }
    ctx.pad = podium(ctx, obb, city, rng, out);
    if (rng.chance(r.plazaChance)) {
      plaza(ctx, obb, city, rng, out);
      ctx.pad = null;
      continue;
    }
    for (const leaf of bsp(obb, r.maxPiece, lot.alley, rng, 0)) {
      if (leaf.hx < 1.4 * S || leaf.hz < 1.4 * S) continue;
      const node = buildLeaf(ctx, leaf, city, rng, out);
      if (node) {
        node.city = city;
        nodes.push(node);
      }
    }
    ctx.pad = null;
  }
  return { lots, nodes };
}

// Embasamento do lote: plataforma plana na altura do platô (degraus absolutos de 3 m,
// então lotes vizinhos se alinham formando a "cidade alta"). As laterais são muros de
// contenção verticais e escaláveis; se o desnível até a rua passar de 1 m, uma escadaria
// larga encostada na fachada da frente liga a calçada ao topo.
const STEP = 3;
function podium(ctx, o, city, rng, out) {
  let gMin = Infinity;
  let gMax = -Infinity;
  for (const p of samplePoints(o)) {
    const g = ctx.gh(p.x, p.z);
    gMin = Math.min(gMin, g);
    gMax = Math.max(gMax, g);
  }
  let pad;
  if (city.archetype === 'favela' || city.archetype === 'industrial') {
    pad = gMax + 0.25; // favela e indústria só nivelam a encosta
  } else {
    const lift = ctx.world.plateauLift(o.x, o.z, city);
    pad = Math.ceil((gMax + 0.25 + lift) / STEP) * STEP;
  }
  const y0 = gMin - 1.5;
  out.box(o, y0, pad - y0, [rng.next(), 0, 0, 0.15], [0.04, 0.038, 0.046]);
  const pal = city.palette;
  const f = faces(o);
  const fr = f.front;
  // faixa neon na borda do muro (marca a plataforma para o parkour)
  if (pad - gMin > 1.2) {
    for (const fc of [f.front, f.left, f.right]) {
      out.neon({ x: fc.px + fc.nx * 0.06, y: pad - 0.25, z: fc.pz + fc.nz * 0.06, rotY: fc.rotY, w: fc.len, h: 0.12, color: pal[1], kind: 0 });
    }
  }
  // escadaria ao longo da fachada da frente
  const gFront = ctx.gh(fr.px + fr.nx * 1.5, fr.pz + fr.nz * 1.5);
  const dh = pad - gFront;
  const room = city.rules.setback;
  if (dh > 1.0 && room >= 2) {
    const n = Math.ceil(dh / 0.3);
    const run = 0.42;
    const L = n * run;
    if (L < fr.len - 0.6) {
      const dir = rng.chance(0.5) ? 1 : -1;
      const wdt = Math.min(4.5, room - 0.2);
      for (let k = 0; k < n; k++) {
        const t = dir * (-L / 2 + (k + 0.5) * run);
        const top = gFront + ((k + 1) * dh) / n;
        const bottom = gFront - 0.6;
        const x = fr.px + fr.nx * (wdt / 2) + fr.tx * t;
        const z = fr.pz + fr.nz * (wdt / 2) + fr.tz * t;
        out.struct(x, (top + bottom) / 2, z, run + 0.02, top - bottom, wdt, fr.rotY, 0, COLORS.stair, true);
      }
      // corrimão neon
      out.neon({ x: fr.px + fr.nx * (wdt + 0.02), y: gFront + dh / 2 + 0.9, z: fr.pz + fr.nz * (wdt + 0.02), rotY: fr.rotY, rotX: 0, w: L, h: 0.08, color: pal[0], kind: 0 });
    }
  }
  return pad;
}

function buildable(ctx, x, z, r, city) {
  if (ctx.gc(x, z) < r.setback + 0.5 * S) return false;
  if (ctx.gcarve(x, z) > 0.1) return false;
  if (ctx.gborder(x, z) < ctx.borderWidth + 3 * S) return false;
  if (city.archetype === 'citadel') {
    const c = ctx.world.atlas.worldCenter(city);
    if (Math.hypot(x - c.x, z - c.z) < r.core) return false;
  }
  return true;
}

// Mede o quanto a OBB invade ruas/borda do chunk e devolve um deslocamento corretivo.
function violation(ctx, o, r, city, lots) {
  const { x0, z0, size } = ctx;
  let ex = 0, ez = 0, rx = 0, rz = 0, worst = 0;
  let bad = false;
  let edgeConflict = false;
  for (const p of samplePoints(o)) {
    if (p.x < x0 + 0.5) ex = Math.max(ex, x0 + 0.5 - p.x);
    if (p.x > x0 + size - 0.5) { if (ex > 0) edgeConflict = true; ex = Math.min(ex, x0 + size - 0.5 - p.x); }
    if (p.z < z0 + 0.5) ez = Math.max(ez, z0 + 0.5 - p.z);
    if (p.z > z0 + size - 0.5) { if (ez > 0) edgeConflict = true; ez = Math.min(ez, z0 + size - 0.5 - p.z); }
    const cx = Math.min(Math.max(p.x, x0), x0 + size);
    const cz = Math.min(Math.max(p.z, z0), z0 + size);
    const c = ctx.gc(cx, cz);
    const need = r.setback + 0.3 - c;
    if (need > worst) {
      const gx = ctx.gc(cx + 1, cz) - ctx.gc(cx - 1, cz);
      const gz = ctx.gc(cx, cz + 1) - ctx.gc(cx, cz - 1);
      const gl = Math.hypot(gx, gz) || 1;
      worst = need;
      rx = (gx / gl) * (need + 0.2 * S);
      rz = (gz / gl) * (need + 0.2 * S);
    }
    if (ctx.gcarve(cx, cz) > 0.1 || ctx.gborder(cx, cz) < ctx.borderWidth + 3 * S) bad = true;
    if (city.archetype === 'citadel') {
      const cc = ctx.world.atlas.worldCenter(city);
      if (Math.hypot(p.x - cc.x, p.z - cc.z) < r.core) bad = true;
    }
  }
  let overlap = false;
  let ox = 0, oz = 0;
  for (const l of lots) {
    if (obbOverlap(o, l.obb, r.alley[0])) {
      overlap = true;
      const dx = o.x - l.obb.x;
      const dz = o.z - l.obb.z;
      const dl = Math.hypot(dx, dz) || 1;
      ox += (dx / dl) * 1.5 * S;
      oz += (dz / dl) * 1.5 * S;
    }
  }
  const ok = !bad && !overlap && ex === 0 && ez === 0 && worst <= 0;
  return { ok, canMove: !bad && !edgeConflict && worst < 6 * S, mx: ex + rx + ox, mz: ez + rz + oz };
}

// BSP: divide o lote pelo eixo mais longo com um beco no meio, até o tamanho máximo
function bsp(o, maxPiece, alley, rng, depth) {
  const longX = o.hx >= o.hz;
  const len = (longX ? o.hx : o.hz) * 2;
  if (len <= maxPiece || depth >= 4 || len < alley + 6 * S) return [o];
  const t = rng.range(0.35, 0.65);
  const cut = -len / 2 + len * t; // coordenada local do corte
  const aLen = cut - alley / 2 + len / 2;
  const bLen = len / 2 - (cut + alley / 2);
  const aMid = -len / 2 + aLen / 2;
  const bMid = len / 2 - bLen / 2;
  const mk = (mid, l) => {
    toWorld(o, longX ? mid : 0, longX ? 0 : mid, _p);
    return makeObb(_p.x, _p.z, longX ? l / 2 : o.hx, longX ? o.hz : l / 2, o.ang);
  };
  return [...bsp(mk(aMid, aLen), maxPiece, alley, rng, depth + 1), ...bsp(mk(bMid, bLen), maxPiece, alley, rng, depth + 1)];
}
