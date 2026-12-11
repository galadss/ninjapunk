import { CONFIG } from '../config.js';

// Consultas de colisão leves: OBBs rotacionadas por chunk (paredes e telhados), rampas e o
// relevo global getGroundHeight(x, z). Chão, telhados e paredes escaláveis ficam separados.
const P = CONFIG.player;
const _l = { x: 0, z: 0 };

function local(o, px, pz) {
  const dx = px - o.x;
  const dz = pz - o.z;
  _l.x = dx * o.c - dz * o.s;
  _l.z = dx * o.s + dz * o.c;
  return _l;
}

const _blk = [];

export class Physics {
  constructor(world, chunks) {
    this.world = world;
    this.chunks = chunks;
    this.all = [];
    this.near = [];
  }

  // pré-filtra colisores perto do ponto
  gather(x, z, radius, out = this.near) {
    this.chunks.collidersNear(x, z, 1, this.all);
    out.length = 0;
    for (const o of this.all) {
      const r = radius + Math.max(o.hx, o.hz) * 1.42;
      const dx = o.x - x;
      const dz = o.z - z;
      if (dx * dx + dz * dz < r * r) out.push(o);
    }
    return out;
  }

  // um corpo em pé em (x, y, z) ficaria dentro de alguma caixa sólida? (escolher onde nascer)
  blocked(x, y, z, rad = 0.5) {
    const list = this.gather(x, z, rad + 0.5, _blk);
    for (const o of list) {
      if (o.kind === 'ramp') continue;
      const l = local(o, x, z);
      if (Math.abs(l.x) > o.hx + rad || Math.abs(l.z) > o.hz + rad) continue;
      if (o.y0 < y + 1.9 && o.y1 > y + 0.3) return true;
    }
    return false;
  }

  terrain(x, z) {
    return this.world.getGroundHeight(x, z);
  }

  // altura da superfície pisável mais alta sob (x,z) que não esteja acima de maxY
  floorAt(x, z, maxY, rad = 0.25) {
    let y = this.terrain(x, z);
    let kind = 'terrain';
    for (const o of this.near) {
      const l = local(o, x, z);
      if (Math.abs(l.x) > o.hx + rad || Math.abs(l.z) > o.hz + rad) continue;
      let top;
      if (o.kind === 'ramp') {
        if (Math.abs(l.x) > o.hx || Math.abs(l.z) > o.hz + 0.2) continue;
        const t = Math.min(1, Math.max(0, (l.z + o.hz) / (2 * o.hz)));
        top = o.yA + (o.yB - o.yA) * t;
      } else top = o.y1;
      if (top <= maxY && top > y) {
        y = top;
        kind = o.kind === 'ramp' ? 'ramp' : 'roof';
      }
    }
    return { y, kind };
  }

  // empurra o cilindro do jogador para fora das OBBs sólidas; devolve a normal de contato
  pushOut(pos, contact) {
    const rad = P.radius;
    let hit = false;
    for (const o of this.near) {
      if (o.kind === 'ramp') continue;
      if (pos.y >= o.y1 - P.stepHeight || pos.y + P.height <= o.y0) continue;
      const l = local(o, pos.x, pos.z);
      const qx = Math.max(-o.hx, Math.min(l.x, o.hx));
      const qz = Math.max(-o.hz, Math.min(l.z, o.hz));
      let dx = l.x - qx;
      let dz = l.z - qz;
      const d2 = dx * dx + dz * dz;
      if (d2 > rad * rad) continue;
      let nx, nz, nlx, nlz;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        nlx = dx / d;
        nlz = dz / d;
        l.x = qx + nlx * rad;
        l.z = qz + nlz * rad;
      } else {
        const pen = [l.x + o.hx, o.hx - l.x, l.z + o.hz, o.hz - l.z];
        const i = pen.indexOf(Math.min(...pen));
        nlx = i === 0 ? -1 : i === 1 ? 1 : 0;
        nlz = i === 2 ? -1 : i === 3 ? 1 : 0;
        if (i === 0) l.x = -o.hx - rad;
        else if (i === 1) l.x = o.hx + rad;
        else if (i === 2) l.z = -o.hz - rad;
        else l.z = o.hz + rad;
      }
      // local -> mundo
      pos.x = o.x + l.x * o.c + l.z * o.s;
      pos.z = o.z - l.x * o.s + l.z * o.c;
      nx = nlx * o.c + nlz * o.s;
      nz = -nlx * o.s + nlz * o.c;
      if (contact) {
        contact.x = nx;
        contact.z = nz;
        contact.top = o.y1;
      }
      hit = true;
    }
    return hit;
  }

  // raio 3D contra as OBBs (câmera)
  raycast(ox, oy, oz, dx, dy, dz, maxT, list) {
    let best = maxT;
    for (const o of list) {
      const lo = local(o, ox, oz);
      const lox = lo.x;
      const loz = lo.z;
      const ldx = dx * o.c - dz * o.s;
      const ldz = dx * o.s + dz * o.c;
      let tmin = 0;
      let tmax = best;
      const mins = [-o.hx, o.y0, -o.hz];
      const maxs = [o.hx, o.y1, o.hz];
      const os = [lox, oy, loz];
      const ds = [ldx, dy, ldz];
      let miss = false;
      for (let i = 0; i < 3; i++) {
        if (Math.abs(ds[i]) < 1e-6) {
          if (os[i] < mins[i] || os[i] > maxs[i]) { miss = true; break; }
        } else {
          let t1 = (mins[i] - os[i]) / ds[i];
          let t2 = (maxs[i] - os[i]) / ds[i];
          if (t1 > t2) [t1, t2] = [t2, t1];
          tmin = Math.max(tmin, t1);
          tmax = Math.min(tmax, t2);
          if (tmin > tmax) { miss = true; break; }
        }
      }
      if (!miss && tmin < best) best = tmin;
    }
    return best;
  }
}
