import { makeObb, toWorld } from './obb.js';

// Coleta tudo o que um chunk produz (instâncias + colisores) num formato serializável
// para sair do worker por postMessage.
export const COLORS = {
  metal: [0.07, 0.07, 0.09],
  steel: [0.13, 0.13, 0.16],
  concrete: [0.09, 0.085, 0.1],
  rust: [0.16, 0.06, 0.03],
  tank: [0.05, 0.12, 0.18],
  stair: [0.11, 0.105, 0.12],
};

const _p = { x: 0, z: 0 };

export class ChunkOutput {
  constructor() {
    this.buildings = [];
    this.structures = [];
    this.cylinders = [];
    this.neons = [];
    this.colliders = [];
  }

  // Bloco de prédio (caixa com janelas procedurais). obb = {x,z,hx,hz,ang}
  box(o, y0, h, info, tint, collide = true) {
    if (h <= 0.05) return;
    this.buildings.push({ x: o.x, z: o.z, hx: o.hx, hz: o.hz, ang: o.ang, y0, h, info, tint });
    if (collide) this.colliders.push(makeObb(o.x, o.z, o.hx, o.hz, o.ang, y0, y0 + h, { kind: 'solid' }));
  }

  // Caixa estrutural (passarela, plataforma, contêiner...) centrada em (x,y,z)
  struct(x, y, z, sx, sy, sz, ry = 0, rx = 0, color = COLORS.metal, collide = true) {
    this.structures.push({ x, y, z, sx, sy, sz, ry, rx, color });
    if (collide && !rx) this.colliders.push(makeObb(x, z, sx / 2, sz / 2, ry, y - sy / 2, y + sy / 2, { kind: 'solid' }));
  }

  // Cilindro (chaminé, pilar, tubo). Eixo Y local; rx = PI/2 deixa horizontal ao longo de ry.
  cyl(x, y, z, radius, length, ry = 0, rx = 0, color = COLORS.steel, collide = false) {
    this.cylinders.push({ x, y, z, sx: radius * 2, sy: length, sz: radius * 2, ry, rx, color });
    if (collide) {
      if (!rx) this.colliders.push(makeObb(x, z, radius * 0.85, radius * 0.85, ry, y - length / 2, y + length / 2, { kind: 'solid' }));
      else this.colliders.push(makeObb(x, z, radius * 0.8, length / 2, ry, y - radius, y + radius * 0.9, { kind: 'solid' }));
    }
  }

  // Rampa: caixa inclinada ligando (ax,ay,az) a (bx,by,bz)
  ramp(ax, ay, az, bx, by, bz, width, color = COLORS.steel) {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    const ry = Math.atan2(dx, dz);
    const rx = -Math.atan2(by - ay, len);
    const full = Math.hypot(len, by - ay);
    this.structures.push({ x: (ax + bx) / 2, y: (ay + by) / 2 - 0.15, z: (az + bz) / 2, sx: width, sy: 0.3, sz: full, ry, rx, color });
    this.colliders.push(makeObb((ax + bx) / 2, (az + bz) / 2, width / 2, len / 2, ry, Math.min(ay, by) - 0.3, Math.max(ay, by), { kind: 'ramp', yA: ay, yB: by }));
  }

  neon(o) {
    this.neons.push({ rotX: 0, kind: 0, phase: 0, flicker: 0, glyph: 0, ...o });
  }

  // ponto em coordenadas locais de uma OBB -> mundo
  static local(o, lx, lz) {
    toWorld(o, lx, lz, _p);
    return { x: _p.x, z: _p.z };
  }
}
