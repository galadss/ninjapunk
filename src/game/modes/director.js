// Motor de modo: as regras de um modo de jogo, sem rede e sem Three.js (mesmo molde do
// SupplyDirector). A sala do servidor guarda quem está conectado e o placar bruto (abates, mortes,
// assistências) e pergunta ao motor: onde essa pessoa nasce, esse abate conta, quem tem assistência,
// a partida acabou, quem venceu. Cada modo novo entra aqui com a mesma interface.
//
// players: [{ id, x, y, z, alive, team? }] (posições do último estado recebido)
import { mulberry32 } from '../../core/prng.js';
import { MODES } from '../matchRules.js';
import { pickSpawn, spawnGroup, streetNear } from './spawn.js';
import { ARENA, arenaFor, outside } from './arena.js';
import { HILL, onHill, pickRoof } from './hill.js';

export const ASSIST = { window: 10, share: 0.25 }; // s; fração do dano na vítima

export class ModeDirector {
  constructor({ world, seed, rules }) {
    this.world = world;
    this.rules = rules;
    this.mode = MODES[rules.mode] ?? MODES.deathmatch;
    this.rng = mulberry32((seed ^ 0x6d0de) >>> 0);
    this.time = 0;
    this.ledger = new Map(); // vítima -> [{ by, dmg, t }]
    this.seed = seed;
    this.arena = arenaFor(world, seed, rules); // mapa finito: { x, z, r }; infinito: null
  }

  setRules(rules) {
    const mapChanged = rules.map !== this.rules.map;
    this.rules = rules;
    this.mode = MODES[rules.mode] ?? MODES.deathmatch;
    if (mapChanged) this.arena = arenaFor(this.world, this.seed, rules);
  }

  // onde pode nascer ou ter caixa (dentro da cúpula, com folga)
  inside(x, z, margin = ARENA.spawnMargin) {
    return outside(this.arena, x, z) < -margin;
  }

  tick(dt) {
    this.time += dt;
  }

  // partida nova: limpa o que o modo lembra
  reset() {
    this.ledger.clear();
  }

  // ---------- troca de anfitrião ----------
  // o que o modo lembra vai junto no retrato da sala (o registro de dano usa o relógio do motor)
  save() {
    return { time: this.time, ledger: [...this.ledger].map(([v, list]) => [v, list.map((e) => [e.by, e.dmg, e.t])]) };
  }

  load(o) {
    this.time = Number(o?.time) || 0;
    this.ledger.clear();
    for (const [v, list] of Array.isArray(o?.ledger) ? o.ledger : []) {
      if (!Array.isArray(list)) continue;
      this.ledger.set(String(v), list.slice(-32).map(([by, dmg, t]) => ({ by: String(by), dmg: Number(dmg) || 0, t: Number(t) || 0 })));
    }
  }

  // ---------- dano e abates ----------
  onHurt(victim, by, dmg) {
    if (!by || by === victim || !(dmg > 0)) return;
    const list = this.ledger.get(victim) ?? [];
    list.push({ by, dmg, t: this.time });
    while (list.length && this.time - list[0].t > ASSIST.window) list.shift();
    this.ledger.set(victim, list);
  }

  // quem ganha assistência neste abate (quem fez >= 25% do dano recente, fora o autor)
  onKill(victim, by) {
    const list = (this.ledger.get(victim) ?? []).filter((e) => this.time - e.t <= ASSIST.window);
    this.ledger.delete(victim);
    const total = list.reduce((s, e) => s + e.dmg, 0);
    if (!total) return { assists: [] };
    const per = new Map();
    for (const e of list) per.set(e.by, (per.get(e.by) ?? 0) + e.dmg);
    const assists = [...per].filter(([id, d]) => id !== by && d / total >= ASSIST.share).map(([id]) => id);
    return { assists };
  }

  // ---------- nascimento ----------
  enemiesOf(id, players) {
    const me = players.find((p) => p.id === id);
    return players.filter((p) => p.id !== id && p.alive && (me?.team == null || p.team !== me.team));
  }

  // um jogador renasce: longe dos inimigos vivos; sozinho, perto de onde estava
  spawnFor(id, players) {
    const me = players.find((p) => p.id === id);
    const accept = this.arena ? (x, z) => this.inside(x, z) : null;
    // sozinho: perto de onde estava (fora da cúpula ou sem posição: no centro do mapa)
    let fallback = me && Number.isFinite(me.x) ? me : { x: 0, z: 0 };
    if (this.arena && !this.inside(fallback.x, fallback.z, 200)) fallback = this.arena;
    return pickSpawn(this.world, this.rng, { others: this.enemiesOf(id, players).filter((p) => Number.isFinite(p.x)), fallback, accept });
  }

  // todos ao mesmo tempo (começo da partida), espalhados em volta de onde o grupo estava
  spawnAll(players) {
    const pos = players.filter((p) => Number.isFinite(p.x));
    let center = pos.length ? { x: pos.reduce((s, p) => s + p.x, 0) / pos.length, z: pos.reduce((s, p) => s + p.z, 0) / pos.length } : { x: 0, z: 0 };
    if (this.arena) center = this.arena; // mapa finito: todo mundo começa em volta do centro
    const accept = this.arena ? (x, z) => this.inside(x, z) : null;
    return spawnGroup(this.world, this.rng, players.map((p) => p.id), center, undefined, accept);
  }

  // último instante em que alguém levou dano (para não nascer do lado de quem está em luta)
  lastHurt(id) {
    const list = this.ledger.get(id);
    return list?.length ? list[list.length - 1].t : -Infinity;
  }

  // ---------- fim ----------
  // scores: [[id, kills, deaths, assists], ...] já ordenado; players: como em spawnFor
  isOver(scores, _players) {
    const lim = this.rules.scoreLimit;
    return lim > 0 && scores.length > 0 && scores[0][1] >= lim;
  }

  winner(scores, _players) {
    return scores[0]?.[0] ?? null;
  }

  // estado do objetivo para os clientes (zona, colina, núcleos, placar por time). O mata-mata não tem.
  state(_players, _scores) {
    return null;
  }
}

export class Deathmatch extends ModeDirector {}

// Duplas: mata-mata em times de 2. O time ganha a soma dos abates; quem morre renasce perto do
// parceiro vivo (50 a 120 m), se ele não levou dano nos últimos 3 s.
export const DUOS = { near: [50, 120], calm: 3 };

export function teamTotals(scores, players) {
  const team = new Map(players.map((p) => [p.id, p.team]));
  const tot = new Map();
  for (const [id, k] of scores) {
    const t = team.get(id);
    if (t == null) continue;
    const e = tot.get(t) ?? { team: t, kills: 0, ids: [] };
    e.kills += k;
    e.ids.push(id);
    tot.set(t, e);
  }
  return [...tot.values()].sort((a, b) => b.kills - a.kills || String(a.team).localeCompare(String(b.team)));
}

export class Duos extends ModeDirector {
  spawnFor(id, players) {
    const me = players.find((p) => p.id === id);
    const mate = me?.team != null ? players.find((p) => p.id !== id && p.team === me.team && p.alive && Number.isFinite(p.x)) : null;
    if (mate && this.time - this.lastHurt(mate.id) > DUOS.calm) {
      const accept = (x, z) => (!this.arena || this.inside(x, z)) && this.enemiesOf(id, players).every((e) => !Number.isFinite(e.x) || Math.hypot(e.x - x, e.z - z) > 60);
      const p = streetNear(this.world, this.rng, mate.x, mate.z, DUOS.near[0], DUOS.near[1], 60, accept);
      if (p) return p;
    }
    return super.spawnFor(id, players);
  }

  isOver(scores, players = []) {
    const lim = this.rules.scoreLimit;
    const top = teamTotals(scores, players)[0];
    return lim > 0 && !!top && top.kills >= lim;
  }

  winner(scores, players = []) {
    return teamTotals(scores, players)[0]?.team ?? null;
  }

  // placar das duplas: [[time, abates, ...ids]]
  state(players = [], scores = []) {
    return { teams: teamTotals(scores, players).map((t) => [t.team, t.kills, ...t.ids]) };
  }
}

// Rei da montanha: uma colina (zona de 15 m) num telhado alto. Quem está sozinho nela ganha
// 1 ponto por segundo; com dois ou mais, ninguém pontua. A cada 90 s ela muda de lugar, avisada
// 15 s antes. Vence quem chega aos pontos do limite (120).
export class KingOfHill extends ModeDirector {
  constructor(opts) {
    super(opts);
    this.pts = new Map(); // id -> pontos (com fração)
    this.hill = null;
    this.next = null;
    this.hillT = 0; // s desde que a colina atual apareceu
    this.holder = null;
    this.contested = false;
    this.events = []; // { type: 'announce', hill } para a sala (lançamento aéreo perto da próxima)
  }

  reset() {
    super.reset();
    this.pts.clear();
    this.hill = null;
    this.next = null;
    this.hillT = 0;
  }

  setRules(rules) {
    const mapChanged = rules.map !== this.rules.map;
    super.setRules(rules);
    if (mapChanged) this.hill = this.next = null;
  }

  _center(players) {
    if (this.arena) return this.arena;
    const pos = players.filter((p) => Number.isFinite(p.x));
    if (!pos.length) return { x: 0, z: 0 };
    return { x: pos.reduce((s, p) => s + p.x, 0) / pos.length, z: pos.reduce((s, p) => s + p.z, 0) / pos.length };
  }

  _pick(players, from) {
    const accept = this.arena ? (x, z) => this.inside(x, z, 120) : null;
    // mapa finito: a próxima fica a 300-700 m da atual; infinito: em volta do grupo (sem fugir dele)
    const c = from && this.arena ? from : this._center(players);
    const ring = from ? (this.arena ? HILL.ring : [150, 450]) : HILL.first;
    return pickRoof(this.seed, this.rng, c.x, c.z, ring, accept) ?? pickRoof(this.seed, this.rng, c.x, c.z, [0, 700], accept);
  }

  // chamado pela sala a cada tick com as posições; scoring só vale durante a partida
  step(players, dt, scoring) {
    if (!this.hill) {
      this.hill = this._pick(players, null);
      this.hillT = 0;
      if (!this.hill) return;
    }
    this.hillT += dt;
    if (!this.next && this.hillT >= HILL.period - HILL.warn) {
      this.next = this._pick(players, this.hill);
      if (this.next) this.events.push({ type: 'announce', hill: this.next });
    }
    if (this.hillT >= HILL.period) {
      this.hill = this.next ?? this._pick(players, this.hill) ?? this.hill;
      this.next = null;
      this.hillT = 0;
    }
    const inside = players.filter((p) => p.alive && Number.isFinite(p.y) && onHill(this.hill, p.x, p.y, p.z));
    this.contested = inside.length > 1;
    this.holder = inside.length === 1 ? inside[0].id : null;
    if (scoring && this.holder) this.pts.set(this.holder, (this.pts.get(this.holder) ?? 0) + dt);
  }

  points(id) {
    return Math.floor(this.pts.get(id) ?? 0);
  }

  _ranking(players) {
    const ids = new Set([...players.map((p) => p.id), ...this.pts.keys()]);
    return [...ids].map((id) => [id, this.points(id)]).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  }

  isOver(_scores, players = []) {
    const lim = this.rules.scoreLimit;
    const top = this._ranking(players)[0];
    return lim > 0 && !!top && top[1] >= lim;
  }

  winner(_scores, players = []) {
    const top = this._ranking(players)[0];
    return top && top[1] > 0 ? top[0] : null;
  }

  state(players = []) {
    if (!this.hill) return null;
    return {
      hill: this.hill,
      next: this.next,
      left: Math.max(0, Math.ceil(HILL.period - this.hillT)),
      holder: this.holder,
      contested: this.contested,
      pts: this._ranking(players).filter(([, p]) => p > 0),
    };
  }

  save() {
    return { ...super.save(), koth: { pts: [...this.pts], hill: this.hill, next: this.next, hillT: this.hillT } };
  }

  load(o) {
    super.load(o);
    const k = o?.koth;
    if (!k) return;
    this.pts = new Map((Array.isArray(k.pts) ? k.pts : []).map(([id, p]) => [String(id), Number(p) || 0]));
    const ok = (h) => (h && [h.x, h.y, h.z].every(Number.isFinite) ? { x: h.x, y: h.y, z: h.z, r: HILL.r } : null);
    this.hill = ok(k.hill);
    this.next = ok(k.next);
    this.hillT = Number(k.hillT) || 0;
  }
}

const BY_MODE = { deathmatch: Deathmatch, duos: Duos, koth: KingOfHill };

// times da sala: completa a dupla incompleta mais antiga, senão abre outra (d1, d2, ...).
// teams: Map id -> time (só quem já tem); devolve o time para `id`
export function pickTeam(id, teams, size = 2) {
  const count = new Map();
  for (const [pid, t] of teams) if (pid !== id && t) count.set(t, (count.get(t) ?? 0) + 1);
  const open = [...count].filter(([, n]) => n < size).map(([t]) => t).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  if (open.length) return open[0];
  for (let i = 1; ; i++) if (!count.has(`d${i}`)) return `d${i}`;
}

export function createDirector(opts) {
  const Cls = BY_MODE[opts.rules.mode] ?? Deathmatch;
  return new Cls(opts);
}

// troca de modo na sala: outro motor, mas o mesmo relógio e o mesmo registro de dano
export function switchDirector(old, rules) {
  const d = createDirector({ world: old.world, seed: old.seed, rules });
  d.load(old.save());
  return d;
}
