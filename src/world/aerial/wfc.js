import { rayExitObb } from '../lots/obb.js';
import { COLORS } from '../lots/chunkOutput.js';
import { CONFIG } from '../../config.js';

const S = CONFIG.worldScale;
const SQ = Math.sqrt(S);

// Conexões aéreas por um Wave Function Collapse simplificado.
// Cada par de prédios vizinhos é uma "célula" cujo domínio são os blocos de conexão
// (nada, passarela, rampa, outdoor escalável, plataformas intermediárias, tubulação).
// Restrições: grau máximo por prédio, no máximo 1 rampa e 1 outdoor por prédio e nunca
// duas conexões que se cruzam. Coleta a célula de menor entropia e propaga.

const WEIGHTS = {
  metropolis: { none: 2.5, walkway: 1.6, ramp: 0.6, billboard: 1.2, platforms: 1.0, pipe: 0 },
  favela: { none: 1.2, walkway: 3.0, ramp: 1.0, billboard: 0.5, platforms: 1.6, pipe: 0 },
  citadel: { none: 2.5, walkway: 1.6, ramp: 0.5, billboard: 0.6, platforms: 1.2, pipe: 0 },
  industrial: { none: 1.6, walkway: 0.3, ramp: 0.3, billboard: 0.2, platforms: 0.6, pipe: 3.0 },
};

export function buildAerial(ctx, nodes, rng, out) {
  const edges = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const A = nodes[i];
      const B = nodes[j];
      const dx = B.obb.x - A.obb.x;
      const dz = B.obb.z - A.obb.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 34 * S || dist < 1) continue;
      const ux = dx / dist;
      const uz = dz / dist;
      const ea = rayExitObb(A.obb, A.obb.x, A.obb.z, ux, uz);
      const eb = rayExitObb(B.obb, B.obb.x, B.obb.z, -ux, -uz);
      const gap = dist - ea - eb;
      if (gap < 1.5 * S || gap > 20 * S) continue;
      edges.push({
        a: i, b: j, gap, ux, uz,
        pa: { x: A.obb.x + ux * ea, z: A.obb.z + uz * ea },
        pb: { x: B.obb.x - ux * eb, z: B.obb.z - uz * eb },
        options: null, value: null,
      });
    }
  }
  if (!edges.length) return 0;

  // pares que se cruzam (restrição de adjacência)
  const crosses = edges.map(() => []);
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const e = edges[i];
      const f = edges[j];
      if (e.a === f.a || e.a === f.b || e.b === f.a || e.b === f.b) continue;
      if (segCross(e.pa, e.pb, f.pa, f.pb)) {
        crosses[i].push(j);
        crosses[j].push(i);
      }
    }
  }
  const byNode = nodes.map(() => []);
  edges.forEach((e, k) => {
    byNode[e.a].push(k);
    byNode[e.b].push(k);
  });

  const feasible = (e) => {
    const A = nodes[e.a];
    const B = nodes[e.b];
    const opts = ['none'];
    const lowTop = Math.min(A.top, B.top);
    const highBase = Math.max(A.base, B.base);
    const dh = Math.abs(A.top - B.top);
    if (lowTop - highBase > 9 * S) opts.push('walkway');
    if (dh > 1.5 && dh < e.gap * 0.75 + 2) opts.push('ramp');
    if (e.gap > 5 * S && lowTop - highBase > 8 * S) opts.push('billboard');
    if (e.gap > 5.5 * S && dh < 14 * S) opts.push('platforms');
    if (lowTop - highBase > 5 * S) opts.push('pipe');
    return opts;
  };
  for (const e of edges) e.options = feasible(e);

  const allowed = (k, opt) => {
    if (opt === 'none') return true;
    for (const c of crosses[k]) if (edges[c].value && edges[c].value !== 'none') return false;
    const e = edges[k];
    for (const n of [e.a, e.b]) {
      const city = nodes[n].city;
      let deg = 0, ramps = 0, boards = 0;
      for (const m of byNode[n]) {
        const v = edges[m].value;
        if (!v || v === 'none') continue;
        deg++;
        if (v === 'ramp') ramps++;
        if (v === 'billboard') boards++;
      }
      if (deg >= city.rules.aerialMax) return false;
      if (opt === 'ramp' && ramps >= 1) return false;
      if (opt === 'billboard' && boards >= 1) return false;
    }
    return true;
  };

  // laço do WFC
  let open = edges.length;
  while (open > 0) {
    let best = -1;
    let bestH = Infinity;
    for (let k = 0; k < edges.length; k++) {
      const e = edges[k];
      if (e.value) continue;
      const h = e.options.length + rng.next() * 0.1; // entropia + desempate
      if (h < bestH) {
        bestH = h;
        best = k;
      }
    }
    const e = edges[best];
    const w = WEIGHTS[nodes[e.a].city.archetype] || WEIGHTS.metropolis;
    e.value = rng.weighted(e.options, e.options.map((o) => w[o] ?? 0.5));
    open--;
    // propagação: vizinhos (mesmo prédio ou cruzando) perdem opções inválidas
    const touched = new Set([...byNode[e.a], ...byNode[e.b], ...crosses[best]]);
    for (const k of touched) {
      const f = edges[k];
      if (f.value) continue;
      f.options = f.options.filter((o) => allowed(k, o));
      if (!f.options.length) f.options = ['none'];
    }
  }

  let built = 0;
  for (const e of edges) {
    if (e.value === 'none') continue;
    emit(e, nodes[e.a], nodes[e.b], rng, out, ctx);
    built++;
  }
  return built;
}

function emit(e, A, B, rng, out, ctx) {
  const pal = A.city.palette;
  const color = rng.pick(pal);
  const ry = Math.atan2(e.ux, e.uz);
  const len = e.gap + 1.0;
  const mx = (e.pa.x + e.pb.x) / 2;
  const mz = (e.pa.z + e.pb.z) / 2;
  const lowTop = Math.min(A.top, B.top);
  const highBase = Math.max(A.base, B.base);
  const px = -e.uz; // perpendicular
  const pz = e.ux;

  switch (e.value) {
    case 'walkway': {
      const y = rng.range(highBase + 6 * S, lowTop - 3 * S);
      const w = 2.6 * SQ;
      out.struct(mx, y, mz, w, 0.4, len, ry, 0, COLORS.metal, true);
      for (const s of [-1, 1]) {
        out.neon({ x: mx + px * s * (w / 2), y: y + 1.0, z: mz + pz * s * (w / 2), rotY: ry + Math.PI / 2, w: len, h: 0.1, color, kind: 0 });
      }
      out.neon({ x: mx, y: y - 0.22, z: mz, rotY: ry + Math.PI / 2, rotX: Math.PI / 2, w: len, h: 0.35, color, kind: 0 });
      break;
    }
    case 'ramp': {
      const [lo, hi, plo, phi] = A.top < B.top ? [A, B, e.pa, e.pb] : [B, A, e.pb, e.pa];
      const dx = phi.x - plo.x;
      const dz = phi.z - plo.z;
      const d = Math.hypot(dx, dz);
      const ux = dx / d;
      const uz = dz / d;
      // começa 1.5 m dentro do telhado baixo, termina 0.6 m dentro do alto
      out.ramp(plo.x - ux * 1.5, lo.top, plo.z - uz * 1.5, phi.x + ux * 0.6, hi.top, phi.z + uz * 0.6, 2.2 * SQ);
      out.neon({ x: (plo.x + phi.x) / 2 + px * 1.12 * SQ, y: (lo.top + hi.top) / 2 + 0.6, z: (plo.z + phi.z) / 2 + pz * 1.12 * SQ, rotY: ry + Math.PI / 2, rotX: 0, w: d + 2, h: 0.1, color, kind: 0 });
      break;
    }
    case 'billboard': {
      const y = lowTop - rng.range(0, 3 * S);
      const g = ctx.ghSafe(mx, mz);
      const bw = Math.min(e.gap * 0.8, 9 * S);
      const bh = 4.5 * S;
      out.cyl(mx, (g + y - bh) / 2, mz, 0.3 * S, Math.max(0.5, y - bh - g), 0, 0, COLORS.steel, true);
      // painel escalável (colide) + letreiro + plataforma no topo
      out.struct(mx, y - bh / 2, mz, bw, bh, 0.4, ry + Math.PI / 2, 0, COLORS.metal, true);
      for (const s of [-1, 1]) {
        out.neon({ x: mx + px * 0.21 * s, y: y - bh / 2, z: mz + pz * 0.21 * s, rotY: ry - (s * Math.PI) / 2, w: bw - 0.3, h: bh - 0.3, color, kind: 1, phase: rng.next(), glyph: rng.next(), flicker: rng.chance(0.3) ? 0.5 : 0 });
      }
      out.struct(mx, y + 0.1, mz, bw, 0.2, 1.6 * SQ, ry + Math.PI / 2, 0, COLORS.metal, true);
      break;
    }
    case 'platforms': {
      // plataformas a cada ~12 m (o salto correndo alcança bem mais, mas fica ritmado)
      const n = Math.min(12, Math.max(1, Math.ceil(e.gap / (12 * Math.sqrt(Math.max(1, S / 5)))) - 1));
      for (let k = 1; k <= n; k++) {
        const t = k / (n + 1);
        const x = e.pa.x + (e.pb.x - e.pa.x) * t + px * rng.range(-1.2, 1.2) * SQ;
        const z = e.pa.z + (e.pb.z - e.pa.z) * t + pz * rng.range(-1.2, 1.2) * SQ;
        const y = A.top + (B.top - A.top) * t + rng.range(-1.2, 1.8) * SQ;
        out.struct(x, y, z, 2.2 * SQ, 0.35, 2.2 * SQ, ry, 0, COLORS.steel, true);
        out.neon({ x, y: y - 0.19, z, rotY: ry, rotX: Math.PI / 2, w: 1.8 * SQ, h: 1.8 * SQ, color, kind: 0 });
      }
      break;
    }
    case 'pipe': {
      const y = rng.range(highBase + 4 * S, Math.min(lowTop - 1 * S, highBase + 12 * S));
      const rad = rng.range(0.45, 0.8) * SQ;
      out.cyl(mx, y, mz, rad, len, ry, Math.PI / 2, [0.12, 0.1, 0.08], true);
      if (rng.chance(0.5)) out.cyl(mx + px * 1.3 * SQ, y + 0.2, mz + pz * 1.3 * SQ, rad * 0.6, len, ry, Math.PI / 2, [0.1, 0.11, 0.12], false);
      out.neon({ x: mx, y: y + rad + 0.02, z: mz, rotY: ry + Math.PI / 2, rotX: -Math.PI / 2, w: len, h: 0.12, color, kind: 0 });
      break;
    }
  }
}

function segCross(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}
