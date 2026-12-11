// Protocolo do multiplayer, comum ao cliente (navegador) e ao servidor (Node / função WebSocket).
// Mensagens JSON { t: tipo, ... }. O estado de cada jogador vai compactado num array (packState)
// 20 vezes por segundo junto com a "intenção" de combate daquele intervalo (o que o jogador apertou
// e para onde mirou); os outros clientes interpolam a posição e reproduzem a intenção, então
// golpes, tiros e habilidades aparecem em todo mundo com a mesma lógica do jogo solo.
//
// Autoridade (leve, pensada para jogo entre amigos):
// - cada cliente manda no próprio movimento e no próprio lutador (vida, escudo, aparar);
// - acerto é decidido pela vítima: ela simula os tiros/golpes dos outros e aplica o dano em si
//   mesma, depois avisa (hurt / kill); o servidor confere distância e ritmo e repassa;
// - o servidor decide placar, partida, anfitrião, as caixas de suprimento, onde cada um nasce
//   e o objetivo do modo (motor de modo em src/game/modes).
//
// Cliente -> servidor
//   hello   { v, gen, name, profile, token? }         primeira mensagem; token = reconectar
//   list    {}                                         -> rooms
//   create  { name?, password?, rules?, public? }      cria sala (e entra)
//   join    { code?, password?, spectate? }            sem code = partida rápida (sala pública);
//                                                      spectate = só assistir (não ocupa vaga)
//   leave   {}
//   s       { d: packState, i: intent }                20 Hz (d[28] = vida das 4 peças)
//   profile { profile }                                trocou de personagem na sala
//   hurt    { by, dmg, crit, kind, parried, blocked, broke }  a vítima levou dano
//   kill    { by }                                     a vítima morreu (by = id ou null)
//   fx      { to, stun }                               aparar atordoa o atacante (só ele aplica)
//   pick    { id }                                     pegou a caixa id
//   swap    { id }                                     segurou F perto da peça id (troca a dele)
//   start / rules { rules } / kick { id }              só o anfitrião
//   chat    { text }
//   ping    { c }
//   (espectador: só ping, list, join, leave e chat; o resto é ignorado)
// Servidor -> cliente
//   welcome { id, token, gen }      rooms { rooms }     error { code, msg }
//   joined  { room, you, players, boxes, scores, spawn?, mode?, spectator? }   spawn = onde nascer ao chegar; spectator = só assiste
//   watchers { n }                  quantos assistem (mudou)
//   player+ { p }  player- { id }  away { id, on }  profile { id, profile }  host { id }
//   snap    { p: { id: [ { d, i } ... ] } }            estados desde o último tick
//   hurt    { id, by, dmg, crit, kind, parried, blocked, broke }
//   kill    { id, by, score, assists? }  fx { from, stun }  grant { kind, id, part? }
//   spawn   { x, y, z }                                onde renascer (só para quem vai nascer)
//   mode    { s }                                      objetivo do modo (zona, colina, núcleos...)
//   supply  { ev: [ { type, box, by } ] }
//   match   { state, timeLeft, scores, mode, winner? } ciclo: warmup -> countdown -> match -> results
//   scores = [[id, abates, mortes, assistências], ...]
//   chat    { id, text, spec? }    pong { c, s }
// Espectadores recebem tudo, mas o snap vem a cada SPEC_EVERY ticks (10 Hz) com só o estado mais
// novo de cada jogador e as intenções do intervalo somadas (mergeIntent): metade da banda.
export const PROTO = 1;
export const TICK_HZ = 20;
export const MAX_PLAYERS = 16;
export const DEFAULT_PORT = 8787;
export const RECONNECT_GRACE = 30; // s com a vaga reservada depois de cair
export const SPEC_EVERY = 2; // ticks entre dois snaps para espectadores (20 Hz / 2 = 10 Hz)

// versão da geração do mundo: quem gera cidade diferente não pode jogar junto
export function worldGen(cfg) {
  return `w3-s${cfg.worldScale}-st${cfg.streetScale}-g${cfg.gapScale}`;
}

const SLOTS = ['melee', 'sidearm', 'longgun'];
const PART_ORDER = ['head', 'armL', 'armR', 'legs']; // vida por peça no fim do estado (d[28])
export const F = {
  ground: 1, wallRun: 2, slide: 4, crawl: 8, latch: 16, glide: 32, ninja: 64, gas: 128,
  shield: 256, dead: 512, wallV: 1024, stun: 2048, stealth: 4096, reload: 8192, scan: 16384,
};
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

// estado do Player + Fighter -> array
export function packState(pl, f, camYaw, camPitch) {
  const s = pl.state;
  const c = pl.cables;
  let fl = 0;
  if (pl.onGround) fl |= F.ground;
  if (s.wallRun) fl |= F.wallRun;
  if (s.slide) fl |= F.slide;
  if (s.crawl) fl |= F.crawl;
  if (s.latch) fl |= F.latch;
  if (s.glide) fl |= F.glide;
  if (s.ninja) fl |= F.ninja;
  if (c.gassing) fl |= F.gas;
  if (s.wallMode === 'vertical') fl |= F.wallV;
  if (f) {
    if (f.shieldUp) fl |= F.shield;
    if (f.dead) fl |= F.dead;
    if (f.stunned) fl |= F.stun;
    if (f.stealthT > 0) fl |= F.stealth;
    if (f.reload) fl |= F.reload;
    if (f.scanT > 0) fl |= F.scan;
  }
  const anc = (on, a) => (on ? [r2(a.x), r2(a.y), r2(a.z)] : 0);
  const p = pl.position;
  const v = pl.velocity;
  return [
    r2(p.x), r2(p.y), r2(p.z), r2(v.x), r2(v.y), r2(v.z),
    r3(pl.heading), pl.faceYaw == null ? null : r3(pl.faceYaw), r3(camYaw), r3(camPitch),
    fl, r2(s.roll), r2(s.bullet), r2(s.flip), r2(s.impact),
    r3(s.wallN.x), r3(s.wallN.z), r3(s.wallT.x), r3(s.wallT.z),
    anc(c.swing.attached, c.swing.anchor), anc(c.hooks[0].attached, c.hooks[0].anchor), anc(c.hooks[1].attached, c.hooks[1].anchor),
    f ? SLOTS.indexOf(f.slot) : 0, f ? Math.round(f.hp) : 100, f ? r2(f.shield) : 1, pl.surface === 'terrain' ? 0 : 1,
    f ? Math.round(f.maxHp) : 100, r2(s.landed ?? 0),
    f?.part ? PART_ORDER.map((k) => Math.ceil(f.part[k].hp)) : 0,
  ];
}

// array -> objeto legível (usado pelo cliente remoto e pelas checagens do servidor)
export function unpackState(d) {
  return {
    x: d[0], y: d[1], z: d[2], vx: d[3], vy: d[4], vz: d[5],
    heading: d[6], faceYaw: d[7], camYaw: d[8], camPitch: d[9], flags: d[10],
    roll: d[11], bullet: d[12], flip: d[13], impact: d[14],
    wnx: d[15], wnz: d[16], wtx: d[17], wtz: d[18],
    swing: d[19] || null, hook0: d[20] || null, hook1: d[21] || null,
    slot: SLOTS[d[22]] ?? 'melee', hp: d[23], shield: d[24], surface: d[25] ? 'other' : 'terrain', maxHp: d[26] ?? 100, landed: d[27] ?? 0, ph: Array.isArray(d[28]) ? d[28] : null,
  };
}

// intenção acumulada entre dois envios (apertos não se perdem entre quadros)
export class IntentAccumulator {
  constructor() {
    this.reset();
  }
  reset() {
    this.presses = 0;
    this.cycle = 0;
    this.reload = false;
    this.dodge = false;
    this.lock = false;
    this.abilities = [];
    this.held = false;
    this.shield = false;
  }
  add(it) {
    if (it.attackPressed) this.presses++;
    if (it.reload) this.reload = true;
    if (it.dodge) this.dodge = true;
    if (it.lock) this.lock = true;
    for (const k of it.abilities) this.abilities.push(k);
    this.held = it.attackHeld;
    this.shield = it.shield;
    this.aim = it.aim;
    this.move = it.move;
  }
  // lockId: id de rede do alvo travado (ou null)
  pack(lockId) {
    const o = { h: this.held ? 1 : 0, s: this.shield ? 1 : 0 };
    if (this.presses) o.p = this.presses;
    if (this.reload) o.r = 1;
    if (this.dodge) o.d = 1;
    if (this.abilities.length) o.ab = this.abilities.slice(0, 6);
    if (this.aim) o.a = [r2(this.aim.x), r2(this.aim.y), r2(this.aim.z)];
    if (this.move && (this.move.x || this.move.z)) o.m = [r2(this.move.x), r2(this.move.z)];
    if (lockId) o.l = lockId;
    this.reset();
    return o;
  }
}

// junta duas intenções empacotadas (a mais nova manda no que é contínuo; apertos somam)
export function mergeIntent(a, b) {
  if (!a) return b ?? undefined;
  if (!b) return a;
  const o = { ...b };
  const p = (a.p ?? 0) + (b.p ?? 0);
  if (p) o.p = p;
  if (a.r) o.r = 1;
  if (a.d) o.d = 1;
  const ab = [...(a.ab ?? []), ...(b.ab ?? [])];
  if (ab.length) o.ab = ab.slice(0, 6);
  return o;
}

export function shortCode(rng = Math.random) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += A[Math.floor(rng() * A.length)];
  return s;
}
