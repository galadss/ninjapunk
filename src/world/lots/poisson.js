// Poisson Disk Sampling (Bridson) num retângulo, com espaçamento mínimo garantido.
export function poissonRect(rng, w, h, r, k = 20, maxPoints = 400) {
  const cell = r / Math.SQRT2;
  const gw = Math.max(1, Math.ceil(w / cell));
  const gh = Math.max(1, Math.ceil(h / cell));
  const grid = new Int32Array(gw * gh).fill(-1);
  const pts = [];
  const active = [];
  const add = (x, z) => {
    pts.push({ x, z });
    active.push(pts.length - 1);
    grid[Math.floor(z / cell) * gw + Math.floor(x / cell)] = pts.length - 1;
  };
  if (w <= 0 || h <= 0) return pts;
  add(rng.next() * w, rng.next() * h);
  while (active.length && pts.length < maxPoints) {
    const ai = Math.floor(rng.next() * active.length);
    const p = pts[active[ai]];
    let found = false;
    for (let i = 0; i < k; i++) {
      const a = rng.next() * Math.PI * 2;
      const d = r * (1 + rng.next());
      const x = p.x + Math.cos(a) * d;
      const z = p.z + Math.sin(a) * d;
      if (x < 0 || z < 0 || x >= w || z >= h) continue;
      const gx = Math.floor(x / cell);
      const gz = Math.floor(z / cell);
      let ok = true;
      for (let j = Math.max(0, gz - 2); j <= Math.min(gh - 1, gz + 2) && ok; j++) {
        for (let i2 = Math.max(0, gx - 2); i2 <= Math.min(gw - 1, gx + 2); i2++) {
          const q = grid[j * gw + i2];
          if (q >= 0) {
            const ddx = pts[q].x - x;
            const ddz = pts[q].z - z;
            if (ddx * ddx + ddz * ddz < r * r) {
              ok = false;
              break;
            }
          }
        }
      }
      if (ok) {
        add(x, z);
        found = true;
        break;
      }
    }
    if (!found) active.splice(ai, 1);
  }
  return pts;
}
