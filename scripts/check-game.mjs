// Testes das regras do jogo (sem navegador): catálogo, perfil, atributos e stats.
import assert from 'node:assert/strict';
import { ACCESSORIES, ARMS, ARMS_L, ARMS_R, BODIES, CATALOG, HEADS, LEGS, LONGGUNS, MELEE, SIDEARMS } from '../src/game/catalog.js';
const WEAPONS = MELEE;
import { BROKEN_TO_HEAD, Fighter, PARTS } from '../src/game/combat/fighter.js';
import { PART_LISTS, SupplyDirector, applySupply, partInfo } from '../src/game/supply.js';
import { World } from '../src/world/terrain/world.js';
import { CONFIG } from '../src/config.js';
import { DEFAULT_RULES, MODES, fixCombo, mapWarning, sanitizeRules } from '../src/game/matchRules.js';
import { DUOS, KingOfHill, createDirector, pickTeam, switchDirector, teamTotals } from '../src/game/modes/director.js';
import { CombatSystem } from '../src/game/combat/combat.js';
import { isStreet, pickSpawn } from '../src/game/modes/spawn.js';
import { ARENA, arenaFor, outside } from '../src/game/modes/arena.js';
import { HILL, onHill } from '../src/game/modes/hill.js';
import { generateChunk } from '../src/world/chunkGenerator.js';
import { mulberry32 } from '../src/core/prng.js';
import { ATTR_BUDGET, computeStats, defaultProfile, pointsLeft, sanitizeProfile } from '../src/game/stats.js';

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log('ok', name);
};

t('10 peças por categoria, ids únicos', () => {
  for (const [k, list] of Object.entries(CATALOG)) {
    const n = 10;
    assert.equal(list.length, n, k);
    assert.equal(new Set(list.map((x) => x.id)).size, n, k);
  }
  for (const w of [...MELEE, ...SIDEARMS, ...LONGGUNS]) assert.ok(w.active && w.passive, w.id);
  for (const g of [...SIDEARMS, ...LONGGUNS]) assert.ok(!!g.ammo !== !!g.energy, `${g.id}: munição ou energia`);
  for (const g of [...SIDEARMS, ...LONGGUNS]) assert.ok(g.rate > 0 && g.heat > 0 && g.cool > 0 && g.speed >= 0, g.id);
  for (const x of [...HEADS, ...ARMS, ...LEGS]) assert.ok(x.ability && x.ability.fx && x.ability.fx.type && x.ability.cd > 0, x.id);
  assert.equal(BODIES.length, 3);
  for (const a of ACCESSORIES) assert.ok(a.active || a.passive, a.id);
});
t('perfil padrão é válido e tem 15 pontos livres', () => {
  const p = defaultProfile();
  assert.deepEqual(sanitizeProfile(p), p);
  assert.equal(pointsLeft(p.attrs), 15);
});
t('perfil adulterado é consertado', () => {
  const bad = { name: '<script>alert(1)</script>Muito nome comprido aqui', look: { head: 'xx', primary: 'red' }, gear: { weapon: 'bazuca' }, attrs: { vit: 99, str: 99, agi: -4, end: 'x' } };
  const p = sanitizeProfile(bad);
  assert.ok(p.name.length <= 16 && !/[<>]/.test(p.name), p.name);
  assert.equal(p.look.head, HEADS[0].id);
  assert.equal(p.look.primary, defaultProfile().look.primary);
  assert.equal(p.gear.melee, WEAPONS[0].id);
  assert.equal(sanitizeProfile({ gear: { weapon: 'bo' } }).gear.melee, 'bo'); // perfil antigo
  assert.ok(pointsLeft(p.attrs) >= 0);
  for (const v of Object.values(p.attrs)) assert.ok(v >= 1 && v <= 15);
  assert.equal(sanitizeProfile(null).name, 'Kage');
});
t('stats de todas as combinações de peças são finitos e coerentes', () => {
  for (const h of HEADS) for (const ar of ARMS.slice(0, 10)) for (const w of WEAPONS) for (const a of ACCESSORIES) for (const bd of BODIES) {
    const p = defaultProfile();
    const i = ARMS.indexOf(ar) % 10;
    Object.assign(p.look, { head: h.id, armL: ARMS_L[i].id, armR: ARMS_R[(i + 3) % 10].id, legs: LEGS[(i + 5) % 10].id, body: bd.id });
    Object.assign(p.gear, { melee: w.id, accessory: a.id });
    const s = computeStats(p);
    for (const k of ['hp', 'damage', 'attackSpeed', 'moveSpeed', 'cooldown', 'reduction', 'crit']) assert.ok(Number.isFinite(s[k]) && s[k] > 0, `${k} ${w.id} ${a.id}`);
    assert.ok(s.reduction < 0.6 && s.moveSpeed <= 1.2 && s.crit <= 0.6);
  }
});
t('atributos mexem nos stats', () => {
  const p = defaultProfile();
  const base = computeStats(p);
  p.attrs.vit = 15;
  p.attrs.str = 1;
  const s = computeStats(sanitizeProfile(p));
  assert.ok(s.hp > base.hp && s.hit.light < base.hit.light);
  assert.equal(ATTR_BUDGET, 45);
});
t('itens aplicam modificadores e passivas', () => {
  const p = defaultProfile();
  p.gear.accessory = 'boots';
  p.gear.melee = 'nodachi';
  const s = computeStats(p);
  assert.equal(s.fx.wall, 1.3);
  assert.equal(s.bonus.str, 3);
  assert.equal(s.bonus.agi, 1 + 1 - 1); // pernas dash +1, solas +1, nodachi -1
  const heavy = computeStats(sanitizeProfile({ ...p, v: 2, look: { ...p.look, body: 'heavy' } }));
  const light = computeStats(sanitizeProfile({ ...p, v: 2, look: { ...p.look, body: 'light' } }));
  assert.ok(heavy.hp > s.hp && s.hp > light.hp, 'vida por corpo');
  assert.ok(light.moveSpeed > s.moveSpeed && s.moveSpeed > heavy.moveSpeed, 'velocidade por corpo');
  assert.equal(s.abilities[1].name, 'Varredura');
});

const FX_TYPES = new Set(['scan', 'nova', 'barrier', 'stealth', 'buff', 'heal', 'decoy', 'shot', 'stream', 'turret', 'shieldUp', 'grab', 'mine', 'zip', 'smoke', 'reflect', 'drone', 'dash', 'blink', 'leap', 'zone']);
t('toda habilidade ativa tem efeito que o combate entende', () => {
  for (const x of [...HEADS, ...ARMS, ...LEGS]) assert.ok(FX_TYPES.has(x.ability.fx.type), x.id);
  for (const w of [...MELEE, ...SIDEARMS, ...LONGGUNS, ...ACCESSORIES]) if (w.active) assert.ok(w.active.fx && FX_TYPES.has(w.active.fx.type), `${w.id} sem fx`);
});
const fighter = (patch = {}) => {
  const p = defaultProfile();
  Object.assign(p.gear, patch);
  const f = new Fighter('t', 'Teste');
  f.setStats(computeStats(p));
  return f;
};
t('escudo: parry de graça, bloqueio gasta, quebra deixa passar metade', () => {
  const f = fighter();
  f.raiseShield(true);
  let r = f.takeHit({ dmg: 30, kind: 'melee' });
  assert.ok(r.parried && f.shield === 1 && f.hp === f.maxHp, 'parry');
  f.update(0.3);
  const s0 = f.shield;
  r = f.takeHit({ dmg: 30, kind: 'melee' });
  assert.ok(r.blocked && !r.parried && f.shield < s0 && f.hp === f.maxHp, 'bloqueio');
  f.shield = 0.05;
  r = f.takeHit({ dmg: 40, kind: 'melee' });
  assert.ok(r.broke && f.hp < f.maxHp && !f.shieldUp && f.shieldLock > 0, 'quebra');
  f.raiseShield(true);
  assert.ok(!f.shieldUp, 'não levanta quebrado');
});
t('escudo recarrega mais rápido fora de combate', () => {
  const a = fighter();
  const b = fighter();
  a.shield = b.shield = 0.2;
  b.combatT = 0;
  for (let i = 0; i < 10; i++) { a.update(0.1); b.update(0.1); b.combatT = 0; }
  assert.ok(a.shield > b.shield && b.shield > 0.2);
});
t('munição física: esvaziar recarrega sozinho; escopeta carrega cartucho a cartucho', () => {
  const f = fighter({ sidearm: 'revolver', longgun: 'shotgun' });
  f.switchTo('sidearm');
  f.update(0.3);
  for (let i = 0; i < 6; i++) {
    assert.ok(f.canFire(), `tiro ${i}`);
    f.consumeShot();
    f.update(1);
  }
  const g = f.guns.sidearm;
  assert.ok(f.reload || g.mag === 6, 'recarga automática');
  for (let i = 0; i < 30; i++) f.update(0.1);
  assert.equal(g.mag, 6);
  assert.equal(g.reserve, 30);
  f.switchTo('longgun');
  f.update(0.3);
  f.consumeShot();
  f.update(1);
  assert.ok(f.startReload(), 'segurar G recarrega');
  f.update(0.45);
  assert.equal(f.guns.longgun.mag, 8);
});
t('energia: superaquece, ventila e volta', () => {
  const f = fighter({ longgun: 'plasma' });
  f.switchTo('longgun');
  f.update(0.3);
  let shots = 0;
  while (!f.gun().overheated && shots < 60) {
    if (f.canFire()) { f.consumeShot(); shots++; }
    f.update(0.05);
  }
  assert.ok(f.gun().overheated && !f.canFire(), 'superaquecida');
  for (let i = 0; i < 25; i++) f.update(0.1);
  assert.ok(!f.gun().overheated && f.gun().heat === 0, 'ventilou');
});
t('estados: veneno acumula, morte por dano contínuo', () => {
  const f = fighter();
  for (let i = 0; i < 5; i++) f.applyStatus({ poison: 1 });
  assert.equal(f.st.poisonStacks, 5);
  f.hp = 3;
  f.update(1);
  assert.ok(f.dead);
  f.respawn();
  assert.ok(!f.dead && f.hp === f.maxHp && f.invulnT > 0);
});

t('caixas de suprimento: nas calçadas, pegar, reaparecer, lançamento aéreo', () => {
  const world = new World(1234);
  const sd = new SupplyDirector(world, 1234, { scale: CONFIG.worldScale ?? 1 });
  const me = { x: 0, z: 0 };
  const ev = sd.update(0.1, [me]);
  const boxes = [...sd.boxes.values()];
  assert.ok(boxes.length >= 5, `poucas caixas: ${boxes.length}`);
  for (const b of boxes) {
    const s = world.sample(b.x, b.z);
    assert.ok(s.road.d <= s.road.hw - 0.8 && s.road.d >= s.road.hw - 4.5, `caixa fora da calçada ${b.id}`);
  }
  assert.ok(ev.every((e) => e.type === 'spawn'));
  // determinístico: outra instância com a mesma seed põe as mesmas caixas
  const sd2 = new SupplyDirector(world, 1234, { scale: CONFIG.worldScale ?? 1 });
  sd2.update(0.1, [me]);
  assert.deepEqual([...sd2.boxes.keys()].sort(), [...sd.boxes.keys()].sort());
  const b = boxes[0];
  const got = sd.tryPick('me', b.x + 0.5, b.z);
  assert.equal(got?.id, b.id);
  assert.ok(sd.flush().some((e) => e.type === 'pick'));
  sd.update(10, [me]);
  assert.ok(!sd.boxes.has(b.id), 'não volta na hora');
  sd.update(40, [me]);
  assert.ok(sd.boxes.has(b.id), 'volta depois de 45 s');
  for (let i = 0; i < 100; i++) sd.update(1, [me]);
  assert.ok([...sd.boxes.values()].some((x) => x.kind === 'drop') || sd.dropSeq > 0, 'lançamento aéreo');
  const f = fighter({ sidearm: 'revolver' });
  f.guns.sidearm.reserve = 0;
  f.shield = 0.1;
  applySupply(f, 'ammo');
  assert.ok(f.guns.sidearm.reserve > 0);
  applySupply(f, 'shield');
  assert.ok(f.shield === 1 && f.absorb > 0);
  f.hp = 10;
  applySupply(f, 'heal');
  f.update(3.1);
  assert.ok(f.hp > 10 + f.maxHp * 0.3);
});

t('peças: vida e armadura próprias, cabeça zerada mata, peça quebrada vira esqueleto', () => {
  for (const x of [...HEADS, ...ARMS, ...LEGS]) assert.ok(x.hp > 0 && x.armor >= 0 && x.wt > 0, x.id);
  const p = defaultProfile();
  const s = computeStats(p);
  for (const k of PARTS) assert.ok(s.partHp[k] > 0 && s.partRed[k] > 0 && s.partRed[k] < 1, k);
  assert.equal(s.hp, PARTS.reduce((t, k) => t + s.partHp[k], 0));
  const tank = computeStats({ ...p, look: { ...p.look, legs: 'tank' } });
  const raptor = computeStats({ ...p, look: { ...p.look, legs: 'raptor' } });
  assert.ok(tank.partHp.legs > raptor.partHp.legs && tank.partRed.legs > raptor.partRed.legs, 'pernas diferentes');
  assert.ok(tank.weight > raptor.weight, 'peso');
  const f = new Fighter('a', 'A');
  f.setStats(s);
  // tiro no braço só tira do braço
  const head0 = f.part.head.hp;
  let r = f.takeHit({ dmg: 30, kind: 'shot', part: 'armR' });
  assert.ok(r.dealt > 0 && f.part.armR.hp < f.part.armR.max && f.part.head.hp === head0, 'braço');
  // quebra o braço
  r = f.takeHit({ dmg: 9999, kind: 'shot', part: 'armR' });
  assert.ok(f.broken('armR') && r.partsBroken?.includes('armR') && !r.killed && f.partsDirty, 'quebrou');
  // golpe no esqueleto: metade passa para a cabeça (sem armadura de buffs: compara com a do núcleo)
  const h1 = f.part.head.hp;
  r = f.takeHit({ dmg: 40, kind: 'shot', part: 'armR' });
  const exp = 40 * BROKEN_TO_HEAD * (1 - s.partRed.head);
  assert.ok(Math.abs(h1 - f.part.head.hp - exp) < 0.01, `metade para a cabeça ${h1 - f.part.head.hp} vs ${exp}`);
  // stats sem o braço: sem habilidade 3; pernas quebradas deixam lento
  const sb = computeStats(p, f.brokenSet());
  assert.equal(sb.abilities[3], null);
  assert.ok(computeStats(p, { legs: true }).moveSpeed < s.moveSpeed * 0.8 && computeStats(p, { legs: true }).abilities[4] === null);
  // cura não volta peça quebrada
  f.heal(9999);
  assert.ok(f.broken('armR') && f.part.head.hp === f.part.head.max, 'cura');
  // troca: peça nova entra cheia
  f.setStats(computeStats(p, {}), 'armR');
  assert.ok(f.part.armR.hp === f.part.armR.max && !f.broken('armR'), 'troca');
  // área divide entre as 4
  const before = PARTS.map((k) => f.part[k].hp);
  f.takeHit({ dmg: 40, kind: 'aoe', part: 'split' });
  assert.ok(PARTS.every((k, i) => f.part[k].hp < before[i]), 'área');
  // cabeça zerada: morre
  r = f.takeHit({ dmg: 99999, kind: 'shot', part: 'head' });
  assert.ok(r.killed && f.dead && f.hp > 0, 'cabeça mata (as outras peças continuam com vida)');
  f.respawn();
  assert.ok(!f.dead && PARTS.every((k) => f.part[k].hp === f.part[k].max), 'renasce inteiro');
  // curas com recarga longa
  assert.ok(HEADS.find((x) => x.id === 'mempo').ability.cd >= 45 && ARMS_L.find((x) => x.id === 'medic').ability.cd >= 35 && ARMS_L.find((x) => x.id === 'drone').ability.cd >= 45);
});

t('peças nos drops: lançamento traz peça, só troca segurando perto', () => {
  const world = new World(1234);
  const sd = new SupplyDirector(world, 1234, { scale: CONFIG.worldScale ?? 1 });
  const me = { x: 10, z: 10 };
  for (let i = 0; i < 40 && ![...sd.boxes.values()].some((b) => b.kind === 'part'); i++) {
    sd.nextDrop = 0;
    sd.update(0.1, [me]);
  }
  const part = [...sd.boxes.values()].find((b) => b.kind === 'part');
  assert.ok(part && partInfo(part.part), 'lançamento com peça');
  part.fall = 0;
  assert.equal(sd.tryPick('me', part.x, part.z), null, 'encostar não pega peça');
  assert.equal(sd.pickById('me', part.id, part.x, part.z), null, 'pick não pega peça');
  assert.equal(sd.takePart('me', part.id, part.x + 9, part.z), null, 'longe não troca');
  const got = sd.takePart('me', part.id, part.x + 1, part.z);
  assert.ok(got && !sd.boxes.has(part.id), 'troca');
  const p = defaultProfile();
  sd.dropLoot(0, 0, p);
  const dropped = [...sd.boxes.values()].filter((b) => b.kind === 'part');
  assert.ok(dropped.some((b) => p.look[b.part.slot] === b.part.id), 'quem cai larga uma peça dele');
  for (const [slot, list] of Object.entries(PART_LISTS)) assert.equal(list.length, 10, slot);
});
t('regras: modo não pronto volta ao padrão, mapa finito vale, trocar de modo traz o limite dele', () => {
  const r = sanitizeRules({ mode: 'ctf', map: 'small', duration: 999, maxPlayers: 99, scoreLimit: -3 });
  assert.equal(r.mode, 'deathmatch');
  assert.equal(r.map, 'small');
  assert.equal(sanitizeRules({ map: 'lua' }).map, 'infinite', 'mapa desconhecido vira infinito');
  assert.equal(r.duration, DEFAULT_RULES.duration);
  assert.equal(r.maxPlayers, 16);
  assert.equal(r.scoreLimit, MODES.deathmatch.scoreLimit);
  const kept = sanitizeRules({ scoreLimit: 12 }, r);
  assert.equal(kept.scoreLimit, 12, 'mudança parcial mantém o resto');
  assert.equal(sanitizeRules({ duration: 0 }, kept).duration, 0, 'mata-mata aceita sem fim');
  assert.equal(sanitizeRules({ duration: 7 }).duration, 7, 'personalizado');
});
t('regras: combinações sem sentido são ajustadas com aviso', () => {
  const br = fixCombo({ mode: 'br', map: 'infinite', duration: 0, maxPlayers: 8, scoreLimit: 0 });
  assert.equal(br.rules.map, 'medium');
  assert.equal(br.rules.duration, 10);
  assert.equal(br.notes.length, 2);
  const ctf = fixCombo({ mode: 'ctf', map: 'small', duration: 0, maxPlayers: 8, scoreLimit: 0 });
  assert.equal(ctf.rules.scoreLimit, 3, 'rouba bandeira sem relógio precisa de limite');
  assert.equal(fixCombo({ mode: 'deathmatch', map: 'large', duration: 5, maxPlayers: 8, scoreLimit: 30 }).notes.length, 0);
  assert.ok(mapWarning({ map: 'small', maxPlayers: 16 }), 'muita gente no mapa pequeno avisa');
  assert.equal(mapWarning({ map: 'infinite', maxPlayers: 16 }), '');
});
t('nascimento: rua, longe de quem está vivo, perto do grupo', () => {
  const world = new World(1234);
  const rng = mulberry32(7);
  const others = [{ x: 0, z: 0 }, { x: 120, z: 30 }];
  for (let i = 0; i < 10; i++) {
    const p = pickSpawn(world, rng, { others });
    assert.ok(isStreet(world.sample(p.x, p.z)), 'cai numa rua');
    const d = Math.min(...others.map((o) => Math.hypot(o.x - p.x, o.z - p.z)));
    assert.ok(d >= 150 && d <= 700, `distância ${Math.round(d)} m`);
  }
  const alone = pickSpawn(world, rng, { fallback: { x: 500, z: 500 } });
  assert.ok(Math.hypot(alone.x - 500, alone.z - 500) <= 201 && isStreet(world.sample(alone.x, alone.z)), 'sozinho, numa rua perto de onde estava');
});
t('motor de modo: assistência, fim pelo limite, começo espalhado', () => {
  const world = new World(99);
  const d = createDirector({ world, seed: 99, rules: sanitizeRules({ scoreLimit: 2 }) });
  d.onHurt('v', 'a', 60);
  d.onHurt('v', 'b', 30);
  d.onHurt('v', 'c', 10);
  d.tick(1);
  assert.deepEqual(d.onKill('v', 'a').assists, ['b'], 'b fez 30% e ganha assistência; c fez 10% e não');
  d.onHurt('v', 'b', 50);
  d.tick(11);
  assert.deepEqual(d.onKill('v', 'a').assists, [], 'dano de mais de 10 s atrás não conta');
  assert.equal(d.isOver([['a', 1, 0, 0]]), false);
  assert.equal(d.isOver([['a', 2, 0, 0]]), true);
  assert.equal(d.winner([['a', 2, 0, 0], ['b', 1, 0, 0]]), 'a');
  const pts = d.spawnAll([{ id: 'a', x: 0, z: 0, alive: true }, { id: 'b', x: 10, z: 0, alive: true }, { id: 'c', x: NaN, z: NaN, alive: false }]);
  assert.equal(pts.size, 3);
  const arr = [...pts.values()];
  for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) assert.ok(Math.hypot(arr[i].x - arr[j].x, arr[i].z - arr[j].z) > 40, 'ninguém nasce em cima de ninguém');
  assert.equal(d.state(), null, 'mata-mata não tem objetivo no mapa');
  d.onHurt('w', 'b', 40);
  d.onHurt('w', 'c', 60);
  const d2 = createDirector({ world, seed: 99, rules: d.rules });
  d2.load(JSON.parse(JSON.stringify(d.save())));
  d2.tick(2);
  assert.deepEqual(d2.onKill('w', 'c').assists, ['b'], 'troca de anfitrião mantém o dano recente');
});
t('mapa finito: centro perto de uma fronteira, nascimento e caixas dentro da cúpula', () => {
  const world = new World(4242);
  assert.equal(arenaFor(world, 4242, { map: 'infinite' }), null);
  for (const map of ['small', 'medium', 'large']) {
    const a = arenaFor(world, 4242, { map });
    assert.ok(a && a.r === { small: 750, medium: 1500, large: 2250 }[map], map);
    const bd = world.atlas.sample(a.x, a.z).borderDist;
    assert.ok(bd >= a.r * 0.2 - 1 && bd <= Math.max(a.r * 0.45, a.r * 0.2 + 100) + 1, `${map}: fronteira a ${Math.round(bd)} m do centro`);
    assert.deepEqual(arenaFor(world, 4242, { map }), a, 'determinístico');
  }
  const d = createDirector({ world, seed: 4242, rules: sanitizeRules({ map: 'small' }) });
  const ar = d.arena;
  const far = { id: 'x', x: ar.x + 5000, z: ar.z, alive: true };
  const sp = d.spawnFor('me', [{ id: 'me', x: ar.x + 3000, z: ar.z, alive: false }, far]);
  assert.ok(outside(ar, sp.x, sp.z) < -ARENA.spawnMargin + 1, 'renasce dentro mesmo com o inimigo fora');
  const all = d.spawnAll(['a', 'b', 'c', 'd'].map((id) => ({ id, x: 9000, z: 9000, alive: true })));
  for (const p of all.values()) assert.ok(outside(ar, p.x, p.z) < -ARENA.spawnMargin + 1, 'começo dentro da cúpula');
  const sd = new SupplyDirector(world, 4242, { scale: CONFIG.worldScale, inside: (x, z) => d.inside(x, z, 10) });
  for (let i = 0; i < 20; i++) sd.update(1, [{ x: ar.x + ar.r - 100, z: ar.z }]);
  assert.ok(sd.boxes.size > 0, 'tem caixas perto da borda');
  for (const b of sd.boxes.values()) assert.ok(outside(ar, b.x, b.z) < 0, 'nenhuma caixa fora');
  d.setRules(sanitizeRules({ map: 'infinite' }, d.rules));
  assert.equal(d.arena, null, 'trocar para infinito tira a cúpula');
});
t('duplas: times de 2 por ordem de chegada, placar somado, renasce perto do parceiro', () => {
  const teams = new Map();
  for (const id of ['a', 'b', 'c', 'd', 'e']) teams.set(id, pickTeam(id, teams));
  assert.deepEqual([...teams.values()], ['d1', 'd1', 'd2', 'd2', 'd3']);
  teams.delete('c');
  assert.equal(pickTeam('f', teams), 'd2', 'vaga aberta na dupla incompleta mais antiga');
  const players = [['a', 'd1'], ['b', 'd1'], ['c', 'd2'], ['d', 'd2']].map(([id, team]) => ({ id, team, x: NaN, z: NaN, alive: true }));
  const scores = [['c', 7, 0, 0], ['a', 5, 0, 0], ['b', 4, 0, 0], ['d', 1, 0, 0]];
  assert.deepEqual(teamTotals(scores, players).map((t) => [t.team, t.kills]), [['d1', 9], ['d2', 8]], 'soma dos dois');
  const world = new World(77);
  const d = createDirector({ world, seed: 77, rules: sanitizeRules({ mode: 'duos' }) });
  assert.equal(d.rules.scoreLimit, 40);
  assert.equal(d.isOver([['c', 39, 0, 0]], players), false);
  assert.equal(d.isOver([['c', 20, 0, 0], ['d', 20, 0, 0]], players), true, 'a dupla chega a 40 somando');
  assert.equal(d.winner(scores, players), 'd1');
  assert.deepEqual(d.state(players, scores).teams[0], ['d1', 9, 'a', 'b']);
  // renasce perto do parceiro (50-120 m), longe dos inimigos
  const mate = pickSpawn(world, mulberry32(3), { fallback: { x: 300, z: 300 } });
  const pl = [{ id: 'a', team: 'd1', x: NaN, z: NaN, alive: false }, { id: 'b', team: 'd1', x: mate.x, z: mate.z, alive: true }, { id: 'c', team: 'd2', x: mate.x + 900, z: mate.z, alive: true }];
  d.tick(10);
  const sp = d.spawnFor('a', pl);
  const dm = Math.hypot(sp.x - mate.x, sp.z - mate.z);
  assert.ok(dm >= DUOS.near[0] - 1 && dm <= DUOS.near[1] + 1 && isStreet(world.sample(sp.x, sp.z)), `perto do parceiro: ${Math.round(dm)} m`);
  d.onHurt('b', 'c', 10);
  const sp2 = d.spawnFor('a', pl);
  assert.ok(Math.hypot(sp2.x - mate.x, sp2.z - mate.z) > DUOS.near[1] + 1, 'parceiro em luta: nasce longe dos inimigos como no mata-mata');
  // trocar de modo na sala mantém o dano recente
  const back = switchDirector(d, sanitizeRules({ mode: 'deathmatch' }, d.rules));
  assert.equal(back.state(pl, scores), null);
  assert.equal(back.lastHurt('b'), d.lastHurt('b'));
});
t('rei da montanha: colina num telhado, só o rei sozinho pontua, muda a cada 90 s', () => {
  const seed = 31337;
  const world = new World(seed);
  const d = createDirector({ world, seed, rules: sanitizeRules({ mode: 'koth', map: 'medium' }) });
  assert.ok(d instanceof KingOfHill && d.rules.scoreLimit === 120);
  const pl = (x, y, z, id = 'a', alive = true) => ({ id, x, y, z, alive, team: null });
  d.step([pl(d.arena.x, 0, d.arena.z)], 0.05, false);
  const h = d.hill;
  assert.ok(h && h.y >= HILL.minTop && d.inside(h.x, h.z, 100), `colina num telhado alto dentro da cúpula: ${JSON.stringify(h)}`);
  // é mesmo um telhado: a caixa mais alta naquele ponto termina na altura da colina
  const S = CONFIG.chunkSize;
  const ch = generateChunk(Math.floor(h.x / S), Math.floor(h.z / S), seed);
  assert.ok(ch.buildings.some((b) => Math.abs(b.y0 + b.h - h.y) < 0.2 && Math.hypot(b.x - h.x, b.z - h.z) < 0.2), 'existe o prédio');
  const on = pl(h.x + 2, h.y + 0.1, h.z);
  const off = pl(h.x + 40, h.y, h.z, 'b');
  for (let i = 0; i < 20; i++) d.step([on, off], 0.25, true);
  assert.equal(d.points('a'), 5, 'sozinho: 1 ponto por segundo');
  assert.equal(d.state([on, off]).holder, 'a');
  for (let i = 0; i < 20; i++) d.step([on, pl(h.x - 3, h.y + 2, h.z, 'b')], 0.25, true);
  assert.equal(d.points('a'), 5, 'contestada: ninguém pontua');
  assert.equal(d.state([on]).contested, true);
  d.step([on, pl(h.x - 3, h.y - 30, h.z, 'b')], 1, true);
  assert.equal(d.points('a'), 6, 'quem está no andar de baixo não conta');
  d.step([on, pl(h.x - 3, h.y, h.z, 'b', false)], 1, false);
  assert.equal(d.points('a'), 6, 'aquecendo não pontua');
  // aviso 15 s antes e troca aos 90 s, a 300-700 m
  while (d.hillT + 1 < HILL.period - HILL.warn) d.step([off], 1, false);
  assert.equal(d.next, null);
  d.step([off], 1, false);
  assert.ok(d.next && d.events.some((e) => e.type === 'announce'), 'próxima anunciada');
  const nx = d.next;
  const dist = Math.hypot(nx.x - h.x, nx.z - h.z);
  assert.ok(dist >= HILL.ring[0] && dist <= HILL.ring[1] + S, `próxima a ${Math.round(dist)} m`);
  const snap = JSON.parse(JSON.stringify(d.save()));
  while (d.next) d.step([off], 1, false);
  assert.deepEqual(d.hill, nx, 'virou a colina anunciada');
  const d2 = createDirector({ world, seed, rules: d.rules });
  d2.load(snap);
  assert.equal(d2.points('a'), 6, 'troca de anfitrião mantém os pontos');
  assert.deepEqual(d2.next, nx);
  d.pts.set('b', 119.5);
  assert.equal(d.isOver([], [on]), false);
  d.pts.set('b', 120);
  assert.equal(d.isOver([], [on]), true);
  assert.equal(d.winner([], [on]), 'b', 'quem chegou a 120 vence, mesmo sem estar na lista agora');
  assert.ok(onHill(h, h.x, h.y + HILL.up - 0.1, h.z) && !onHill(h, h.x + h.r + 0.5, h.y, h.z));
});
t('cúpula corta o tiro no ponto em que cruza', () => {
  const cross = CombatSystem.prototype._arenaCross.bind({ arena: { x: 0, z: 0, r: 100 } });
  assert.equal(cross({ x: 90, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 30, true), 10, 'saindo');
  assert.equal(cross({ x: 110, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, 30, false), 10, 'entrando');
  assert.equal(cross({ x: 90, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 5, true), Infinity, 'não chega na borda');
});
console.log(`${n} testes ok`);
