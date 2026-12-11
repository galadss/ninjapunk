import { ACCESSORIES, ARMS_L, ARMS_R, ATTRS, BODIES, HEADS, LEGS, LONGGUNS, MELEE, SIDEARMS, byId } from './catalog.js';

// Perfil do jogador (nome, corpo, peças, armas, acessório, atributos) e o cálculo dos stats finais.
// Puro: usado pelo cliente (lobby, jogo) e pelo servidor (validação e dano).

export const ATTR_MIN = 1;
export const ATTR_MAX = 15;
export const ATTR_BASE = 5;
export const ATTR_BUDGET = ATTRS.length * ATTR_BASE + 15; // 15 pontos livres para distribuir
export const NAME_MAX = 16;

const HEX = /^#[0-9a-f]{6}$/i;

export function defaultProfile() {
  return {
    v: 2,
    name: 'Kage',
    look: { body: 'medium', head: 'kage', armL: 'tower', armR: 'buster', legs: 'dash', primary: '#2f63e0', secondary: '#c9d2e3', neon: '#00e5ff', accent: '#ff1fc4' },
    gear: { melee: 'katana', sidearm: 'pulse', longgun: 'plasma', accessory: 'scarf' },
    attrs: Object.fromEntries(ATTRS.map((a) => [a.key, ATTR_BASE])),
  };
}

export function pointsLeft(attrs) {
  return ATTR_BUDGET - ATTRS.reduce((s, a) => s + attrs[a.key], 0);
}

// conserta qualquer perfil (localStorage antigo, cliente adulterado): sempre devolve um perfil válido
export function sanitizeProfile(p) {
  const out = defaultProfile();
  if (!p || typeof p !== 'object') return out;
  const name = typeof p.name === 'string' ? p.name.replace(/[^\p{L}\p{N} _\-.]/gu, '').trim().slice(0, NAME_MAX) : '';
  out.name = name || out.name;
  const look = p.look || {};
  const gear = p.gear || {};
  out.look.body = byId(BODIES, look.body ?? 'medium').id;
  out.look.head = byId(HEADS, look.head).id;
  out.look.armL = byId(ARMS_L, look.armL ?? out.look.armL).id;
  out.look.armR = byId(ARMS_R, look.armR ?? out.look.armR).id;
  out.look.legs = byId(LEGS, look.legs).id;
  // perfis v1 tinham cores do traje escuro: só aproveita neon e destaque
  const colorKeys = p.v >= 2 ? ['primary', 'secondary', 'neon', 'accent'] : ['neon', 'accent'];
  for (const k of colorKeys) if (HEX.test(look[k])) out.look[k] = look[k].toLowerCase();
  out.gear.melee = byId(MELEE, gear.melee ?? gear.weapon).id; // gear.weapon: perfis v1
  out.gear.sidearm = byId(SIDEARMS, gear.sidearm).id;
  out.gear.longgun = byId(LONGGUNS, gear.longgun).id;
  out.gear.accessory = byId(ACCESSORIES, gear.accessory).id;
  const at = p.attrs || {};
  for (const a of ATTRS) {
    const x = Math.round(Number(at[a.key]));
    out.attrs[a.key] = Number.isFinite(x) ? Math.min(ATTR_MAX, Math.max(ATTR_MIN, x)) : ATTR_BASE;
  }
  // estourou o orçamento: tira do maior até caber
  while (pointsLeft(out.attrs) < 0) {
    let best = null;
    for (const a of ATTRS) if (!best || out.attrs[a.key] > out.attrs[best]) best = a.key;
    out.attrs[best]--;
  }
  return out;
}

export function equipped(profile) {
  const L = profile.look;
  const G = profile.gear;
  return {
    body: byId(BODIES, L.body),
    head: byId(HEADS, L.head),
    armL: byId(ARMS_L, L.armL),
    armR: byId(ARMS_R, L.armR),
    legs: byId(LEGS, L.legs),
    melee: byId(MELEE, G.melee),
    sidearm: byId(SIDEARMS, G.sidearm),
    longgun: byId(LONGGUNS, G.longgun),
    accessory: byId(ACCESSORIES, G.accessory),
  };
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// stats finais = atributos distribuídos + modificadores das peças + tipo de corpo, e os derivados
export function computeStats(profile) {
  const eq = equipped(profile);
  const attrs = { ...profile.attrs };
  const bonus = Object.fromEntries(ATTRS.map((a) => [a.key, 0]));
  const fx = { crit: 0, air: 1, gasRegen: 1, wall: 1, regen: 0, speed: 1, jump: 1 };
  for (const part of Object.values(eq)) {
    for (const [k, v] of Object.entries(part.mods || {})) bonus[k] += v;
    for (const src of [part.fx, part.move]) {
      for (const [k, v] of Object.entries(src || {})) {
        if (k === 'crit' || k === 'regen') fx[k] += v;
        else if (k in fx) fx[k] *= v;
        else fx[k] = v;
      }
    }
  }
  for (const a of ATTRS) attrs[a.key] = Math.max(0, attrs[a.key] + bonus[a.key]);
  const { vit, str, agi, end, foc, def } = attrs;
  const b = eq.body;
  const armor = Math.max(0, def * 4 + b.armor);
  const w = eq.melee;
  const dmg = (1 + 0.06 * (str - ATTR_BASE)) * b.damage;
  return {
    attrs,
    bonus,
    body: b,
    melee: w,
    sidearm: eq.sidearm,
    longgun: eq.longgun,
    accessory: eq.accessory,
    parts: { head: eq.head, armL: eq.armL, armR: eq.armR, legs: eq.legs },
    // habilidades por tecla: 1-4 peças, Z arma em mãos (resolvida no combate), X acessório
    abilities: { 1: eq.head.ability, 2: eq.armL.ability, 3: eq.armR.ability, 4: eq.legs.ability, X: eq.accessory.active ?? null },
    fx,
    hp: Math.round((100 + 12 * vit) * b.hp),
    damage: dmg,
    attackSpeed: clamp(1 + 0.03 * (agi - ATTR_BASE), 0.7, 1.5),
    moveSpeed: clamp((1 + 0.012 * (agi - ATTR_BASE)) * b.speed * fx.speed, 0.82, 1.2),
    jump: clamp((1 + 0.006 * (agi - ATTR_BASE)) * fx.jump, 0.95, 1.12),
    staminaDrain: 1 / (1 + 0.06 * (end - ATTR_BASE)),
    staminaRegen: clamp(1 + 0.06 * (end - ATTR_BASE), 0.6, 1.8),
    cooldown: 1 / (1 + 0.05 * (foc - ATTR_BASE)),
    reduction: armor / (armor + 60),
    crit: clamp(0.05 + 0.006 * agi + fx.crit, 0, 0.6),
    // golpe leve e pesado com a arma corpo a corpo, já com força e corpo
    hit: { light: w.damage * dmg, heavy: w.damage * 2.2 * dmg },
  };
}

// multiplicadores que a física do jogador aplica (ver Player.mods)
export function movementMods(stats) {
  return {
    speed: stats.moveSpeed,
    jump: stats.jump,
    staminaDrain: stats.staminaDrain,
    staminaRegen: stats.staminaRegen,
    air: stats.fx.air,
    gasRegen: stats.fx.gasRegen,
    wall: stats.fx.wall,
    noRoll: !!stats.fx.noRoll,
  };
}
