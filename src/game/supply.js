import { hash3, mulberry32 } from '../core/prng.js';
import { ARMS_L, ARMS_R, HEADS, LEGS, byId } from './catalog.js';

// Caixas de suprimento (munição, cura, escudo) espalhadas pela cidade, no estilo battle royale:
// - pontos fixos por célula da grade, sempre na calçada de uma rua (posição tirada do traçado das
//   ruas, então acompanha a escala do mundo); cada ponto reaparece um tempo depois de pego;
// - lançamentos aéreos de tempos em tempos perto dos jogadores (caixa grande com tudo, cai do céu
//   com um feixe de luz) que trazem junto uma peça de robô;
// - lutador derrotado deixa uma caixa pequena e uma das peças dele;
// - peças (kind 'part', box.part = { slot, id }) não são pegas encostando: o jogador segura F perto
//   para trocar a peça dele por ela (entra com vida cheia) e a antiga cai no chão.
// Puro (sem Three.js): no multiplayer roda no servidor, que decide o que aparece e quem pegou, e
// os clientes só desenham os eventos.
export const SUPPLY_KINDS = {
  ammo: { name: 'Munição', color: 0xff9a1a },
  heal: { name: 'Cura', color: 0x40ff90 },
  shield: { name: 'Escudo', color: 0x40e8ff },
  drop: { name: 'Lançamento', color: 0xff2bd6 },
  loot: { name: 'Espólio', color: 0xffd21a },
  part: { name: 'Peça', color: 0xb6ff3a },
};
export const PART_LISTS = { head: HEADS, armL: ARMS_L, armR: ARMS_R, legs: LEGS };
export const PART_SLOTS = ['head', 'armL', 'armR', 'legs'];
export function partInfo(part) {
  const list = PART_LISTS[part?.slot];
  return list ? byId(list, part.id) : null;
}
const WEIGHTS = [['ammo', 0.45], ['heal', 0.3], ['shield', 0.25]];

export class SupplyDirector {
  // world: precisa de sample(x, z) -> { road: { d, hw }, canal, energy, h }; opts.scale = escala urbana
  constructor(world, seed, opts = {}) {
    this.world = world;
    this.seed = seed >>> 0;
    const S = opts.scale ?? 1;
    this.cell = opts.cell ?? 48 * S; // um ponto por célula (240 m em 5x)
    this.chance = opts.chance ?? 0.75; // células sem rua ou sorteadas fora ficam vazias
    this.radius = opts.radius ?? 2; // células ativas em volta de cada jogador
    this.respawn = opts.respawn ?? 45;
    this.dropEvery = opts.dropEvery ?? [55, 90];
    this.pickRadius = 1.7;
    this.inside = opts.inside ?? null; // (x, z) => bool: onde pode ter caixa (mapa finito)
    this.boxes = new Map(); // id -> caixa
    this.taken = new Map(); // id de ponto fixo -> instante em que volta
    this.events = [];
    this.time = 0;
    this.nextDrop = this.dropEvery[0];
    this.dropSeq = 0;
    this.rng = mulberry32(this.seed ^ 0x5a17);
  }

  // ponto fixo da célula (cx, cz): ou null se não houver rua por perto
  pointFor(cx, cz) {
    const rng = mulberry32(hash3(this.seed, cx, cz) ^ 0x51ab);
    if (rng.next() > this.chance) return null;
    const W = this.world;
    for (let k = 0; k < 16; k++) {
      let x = (cx + 0.1 + rng.next() * 0.8) * this.cell;
      let z = (cz + 0.1 + rng.next() * 0.8) * this.cell;
      let s = W.sample(x, z);
      let r = s.road;
      if (r.d > r.hw + this.cell * 0.4) continue;
      // anda pelo gradiente da distância até a rua para cair na calçada (2,5 m da borda da pista)
      for (let it = 0; it < 3; it++) {
        const target = r.hw - 2.5;
        const gx = (W.sample(x + 1, z).road.d - W.sample(x - 1, z).road.d) / 2;
        const gz = (W.sample(x, z + 1).road.d - W.sample(x, z - 1).road.d) / 2;
        const gl = Math.hypot(gx, gz);
        if (gl < 0.2) break;
        const step = (target - r.d) / gl;
        x += (gx / gl) * step;
        z += (gz / gl) * step;
        s = W.sample(x, z);
        r = s.road;
        if (Math.abs(r.d - target) < 0.6) break;
      }
      // calçada: perto da borda da pista, fora de canais e da faixa de energia
      if (r.hw < 4 || r.d > r.hw - 0.8 || r.d < r.hw - 4.5 || s.canal > 0.02 || s.energy > 0.02) continue;
      if (this.inside && !this.inside(x, z)) continue; // mapa finito: só dentro da cúpula
      let t = rng.next();
      let kind = 'ammo';
      for (const [kk, w] of WEIGHTS) {
        if (t < w) {
          kind = kk;
          break;
        }
        t -= w;
      }
      return { x, z, kind };
    }
    return null;
  }

  // positions: lista de { x, z } dos jogadores (só eles ativam células)
  update(dt, positions) {
    this.time += dt;
    const live = new Set();
    for (const p of positions) {
      const cx0 = Math.floor(p.x / this.cell);
      const cz0 = Math.floor(p.z / this.cell);
      for (let dz = -this.radius; dz <= this.radius; dz++) for (let dx = -this.radius; dx <= this.radius; dx++) {
        const cx = cx0 + dx;
        const cz = cz0 + dz;
        const id = `c${cx},${cz}`;
        live.add(id);
        if (this.boxes.has(id)) continue;
        const back = this.taken.get(id);
        if (back != null && this.time < back) continue;
        this.taken.delete(id);
        const pt = this.pointFor(cx, cz);
        if (!pt) {
          this.taken.set(id, Infinity);
          continue;
        }
        this._add({ id, kind: pt.kind, x: pt.x, z: pt.z, fixed: true });
      }
    }
    // caixas fixas longe de todo mundo somem (voltam iguais quando alguém chegar perto)
    for (const [id, b] of this.boxes) if (b.fixed && !live.has(id)) this._remove(id, false);
    // lançamento aéreo perto de um jogador sorteado
    if (positions.length && this.time >= this.nextDrop) {
      const p = positions[Math.floor(this.rng.next() * positions.length)];
      this._airdrop(p);
      const [a, b] = this.dropEvery;
      this.nextDrop = this.time + a + this.rng.next() * (b - a);
    }
    for (const b of this.boxes.values()) if (b.fall > 0) b.fall = Math.max(0, b.fall - dt);
    for (const [id, b] of this.boxes) if (b.ttl != null && (b.ttl -= dt) <= 0) this._remove(id, false);
    const ev = this.events;
    this.events = [];
    return ev;
  }

  _airdrop(p) {
    for (let k = 0; k < 20; k++) {
      const a = this.rng.next() * Math.PI * 2;
      const r = 25 + this.rng.next() * 50;
      const x = p.x + Math.cos(a) * r;
      const z = p.z + Math.sin(a) * r;
      if (this.inside && !this.inside(x, z)) continue;
      const s = this.world.sample(x, z);
      if (s.road.d > s.road.hw - 1 || s.canal > 0.02 || s.energy > 0.02) continue;
      this._add({ id: `d${++this.dropSeq}`, kind: 'drop', x, z, fall: 6, ttl: 120 });
      this._add({ id: `p${++this.dropSeq}`, kind: 'part', part: this.randomPart(), x: x + 2.2, z, fall: 6, ttl: 120 });
      return;
    }
  }

  // eventos gerados fora do update (pegar, espólio)
  flush() {
    const ev = this.events;
    this.events = [];
    return ev;
  }

  // caixa pequena de quem caiu (e uma das peças dele, se vier o perfil)
  dropLoot(x, z, profile = null) {
    this._add({ id: `l${++this.dropSeq}`, kind: 'loot', x, z, ttl: 40 });
    if (profile?.look) {
      const slot = PART_SLOTS[Math.floor(this.rng.next() * 4)];
      this.dropPart(x + 1.4, z + 0.6, { slot, id: profile.look[slot] });
    }
  }

  // peça no chão (trocada ou de quem caiu)
  dropPart(x, z, part, ttl = 60) {
    if (!partInfo(part)) return null;
    const b = { id: `p${++this.dropSeq}`, kind: 'part', part: { slot: part.slot, id: part.id }, x, z, ttl };
    this._add(b);
    return b;
  }

  randomPart() {
    const slot = PART_SLOTS[Math.floor(this.rng.next() * 4)];
    const list = PART_LISTS[slot];
    return { slot, id: list[Math.floor(this.rng.next() * list.length)].id };
  }

  // segurou F perto de uma peça: confere a distância e tira do chão
  takePart(who, id, x, z, slack = 0) {
    const b = this.boxes.get(id);
    if (!b || b.kind !== 'part' || b.fall > 0) return null;
    const r = this.pickRadius + 0.8 + slack;
    if ((b.x - x) ** 2 + (b.z - z) ** 2 > r * r) return null;
    this._remove(id, who);
    return b;
  }

  _add(b) {
    this.boxes.set(b.id, b);
    this.events.push({ type: 'spawn', box: b });
  }

  _remove(id, picked) {
    const b = this.boxes.get(id);
    if (!b) return;
    this.boxes.delete(id);
    if (picked && b.fixed) this.taken.set(id, this.time + this.respawn);
    this.events.push({ type: picked ? 'pick' : 'despawn', box: b, by: picked });
  }

  // multiplayer: o cliente diz qual caixa pegou; o servidor confere com a última posição conhecida
  pickById(who, id, x, z, slack = 3) {
    const b = this.boxes.get(id);
    if (!b || b.fall > 0 || b.kind === 'part') return null;
    const r = this.pickRadius + slack;
    if ((b.x - x) ** 2 + (b.z - z) ** 2 > r * r) return null;
    this._remove(id, who);
    return b;
  }

  // tenta pegar caixas perto de (x, y, z); y do chão da caixa vem do cliente (groundY)
  tryPick(who, x, z, groundOk = true) {
    if (!groundOk) return null;
    for (const [id, b] of this.boxes) {
      if (b.fall > 0 || b.kind === 'part') continue;
      const dx = b.x - x;
      const dz = b.z - z;
      if (dx * dx + dz * dz < this.pickRadius * this.pickRadius) {
        this._remove(id, who);
        return b;
      }
    }
    return null;
  }
}

// o que cada caixa faz num Fighter (mesma regra no cliente e no servidor)
export function applySupply(fighter, kind) {
  const f = fighter;
  const out = [];
  const ammo = (fr) => {
    f.refill(fr);
    out.push('MUNIÇÃO');
  };
  const heal = (pct) => {
    f.st.hot = 3;
    f.st.hotRate = (f.maxHp * pct) / 3;
    out.push('CURA');
  };
  const shield = (absorb) => {
    f.shield = 1;
    f.shieldLock = 0;
    f.absorb = Math.max(f.absorb, absorb);
    f.absorbT = Math.max(f.absorbT, 15);
    out.push('ESCUDO');
  };
  if (kind === 'ammo') ammo(0.5);
  else if (kind === 'heal') heal(0.4);
  else if (kind === 'shield') shield(30);
  else if (kind === 'drop') {
    ammo(1);
    heal(0.6);
    shield(60);
  } else if (kind === 'loot') {
    ammo(0.3);
    heal(0.2);
  }
  return out;
}
