// Motor de modo: as regras de um modo de jogo, sem rede e sem Three.js (mesmo molde do
// SupplyDirector). A sala do servidor guarda quem está conectado e o placar bruto (abates, mortes,
// assistências) e pergunta ao motor: onde essa pessoa nasce, esse abate conta, quem tem assistência,
// a partida acabou, quem venceu. Cada modo novo entra aqui com a mesma interface.
//
// players: [{ id, x, z, alive, team? }] (posições do último estado recebido)
import { mulberry32 } from '../../core/prng.js';
import { MODES } from '../matchRules.js';
import { pickSpawn, spawnGroup } from './spawn.js';
import { ARENA, arenaFor, outside } from './arena.js';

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

  // ---------- fim ----------
  // scores: [[id, kills, deaths, assists], ...] já ordenado
  isOver(scores) {
    const lim = this.rules.scoreLimit;
    return lim > 0 && scores.length > 0 && scores[0][1] >= lim;
  }

  winner(scores) {
    return scores[0]?.[0] ?? null;
  }

  // estado do objetivo para os clientes (zona, colina, núcleos...). O mata-mata não tem.
  state() {
    return null;
  }
}

export class Deathmatch extends ModeDirector {}

const BY_MODE = { deathmatch: Deathmatch };

export function createDirector(opts) {
  const Cls = BY_MODE[opts.rules.mode] ?? Deathmatch;
  return new Cls(opts);
}
