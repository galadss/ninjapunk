// Utilitários de OBB 2D (caixa orientada no plano XZ) usados em lotes, colisão e câmera.
// Convenção igual à do three.js para rotação em Y: local +Z -> mundo (sin a, cos a).

export function makeObb(x, z, hx, hz, ang, y0 = 0, y1 = 0, extra) {
  return { x, z, hx, hz, ang, c: Math.cos(ang), s: Math.sin(ang), y0, y1, ...extra };
}

export function toLocal(o, px, pz, out) {
  const dx = px - o.x;
  const dz = pz - o.z;
  out.x = dx * o.c - dz * o.s;
  out.z = dx * o.s + dz * o.c;
  return out;
}

export function toWorld(o, lx, lz, out) {
  out.x = o.x + lx * o.c + lz * o.s;
  out.z = o.z - lx * o.s + lz * o.c;
  return out;
}

export function corners(o, pad = 0) {
  const pts = [];
  const p = { x: 0, z: 0 };
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    toWorld(o, sx * (o.hx + pad), sz * (o.hz + pad), p);
    pts.push({ x: p.x, z: p.z });
  }
  return pts;
}

// pontos de checagem: cantos + meios das arestas + centro
export function samplePoints(o) {
  const pts = [];
  const p = { x: 0, z: 0 };
  for (const sx of [-1, 0, 1]) {
    for (const sz of [-1, 0, 1]) {
      toWorld(o, sx * o.hx, sz * o.hz, p);
      pts.push({ x: p.x, z: p.z });
    }
  }
  return pts;
}

// Teste de separação de eixos (SAT) com folga `gap`
export function obbOverlap(a, b, gap = 0) {
  const axes = [
    [a.c, -a.s], [a.s, a.c],
    [b.c, -b.s], [b.s, b.c],
  ];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  for (const [ax, az] of axes) {
    const ra = a.hx * Math.abs(a.c * ax - a.s * az) + a.hz * Math.abs(a.s * ax + a.c * az);
    const rb = b.hx * Math.abs(b.c * ax - b.s * az) + b.hz * Math.abs(b.s * ax + b.c * az);
    if (Math.abs(dx * ax + dz * az) > ra + rb + gap) return false;
  }
  return true;
}

// Raio 2D (origem o, direção d normalizada) saindo da OBB: distância até a borda
export function rayExitObb(o, ox, oz, dx, dz) {
  const lo = toLocal(o, ox, oz, { x: 0, z: 0 });
  const ldx = dx * o.c - dz * o.s;
  const ldz = dx * o.s + dz * o.c;
  let t = Infinity;
  if (Math.abs(ldx) > 1e-6) t = Math.min(t, ((ldx > 0 ? o.hx : -o.hx) - lo.x) / ldx);
  if (Math.abs(ldz) > 1e-6) t = Math.min(t, ((ldz > 0 ? o.hz : -o.hz) - lo.z) / ldz);
  return t;
}
