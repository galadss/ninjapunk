import { Color, DoubleSide, MeshBasicMaterial, MeshStandardMaterial, Object3D } from 'three';
import { mergeContainer } from './kit.js';
import { ARM_BUILD, HEAD_BUILD, LEG_BUILD, TORSO_BUILD, abdomen, belt, frame, skeletonArm, skeletonLeg } from './parts.js';
import { ACC_BUILD, buildGun, buildMelee } from './gear.js';
import { BODIES, HEADS, byId } from '../game/catalog.js';

// Aparência do personagem (estilo aprovado em dez/2026: robô de peças com placas chanfradas, armação
// escura, juntas à vista, contorno e filetes de luz). O personagem é montado em 4 PARTES separadas,
// cada uma com seus próprios contêineres e materiais, mais a armação interna:
//   cabeca (cabeça, pescoço, peito, coluna), bracoD (arms[1], -X), bracoE (arms[0], +X), pernas (quadril
//   e pernas). rig.partGroups[parte] lista os contêineres; setPartVisible liga/desliga uma parte.
// Dentro de cada parte as malhas estáticas de um osso viram 1 malha por material (mergeContainer).
// Contêineres são Object3D (não Group) para não virarem "juntas" do animador.

export const PARTS = ['cabeca', 'bracoD', 'bracoE', 'pernas'];
// esqueleto que aparece no lugar de cada parte destruída (a cabeça não tem: se ela cai, o robô cai)
const SKELETON = { bracoD: 'esqD', bracoE: 'esqE', pernas: 'esqP' };
// peça do jogo (stats/combate) -> parte do modelo
export const PART_OF = { head: 'cabeca', armL: 'bracoE', armR: 'bracoD', legs: 'pernas' };

const glowMat = (k) => {
  const m = new MeshBasicMaterial({ color: 0xffffff });
  m.userData.glow = true;
  m.userData.k = k;
  return m;
};
const std = (color, roughness, metalness, o = {}) => new MeshStandardMaterial({ color, roughness, metalness, ...o });

// materiais de cada rig (cada jogador/bot tem as suas cores). As luzes reaproveitam os materiais do rig
// (visorMat = filetes, glow = gema/lenço, blade = gume) porque o animador também os usa.
function materials(rig) {
  const r = rig.materials;
  if (r.np) return r.np;
  for (const k of ['visorMat', 'glow', 'blade', 'amber']) if (r[k]) r[k].userData.glow = true;
  const part = () => ({
    armor: std(0xd9dee8, 0.32, 0.15),
    armor2: std(0x2a56d6, 0.34, 0.18),
  });
  const shared = {
    neon: r.visorMat,
    accent: r.glow,
    blade: r.blade,
    eye: glowMat(2.2),
    frame: std(0x262a36, 0.55, 0.6),
    joint: std(0x5a6070, 0.32, 0.85),
    white: std(0xe6e6e2, 0.45, 0.12),
    gold: std(0xffc23a, 0.28, 0.8),
    glass: std(0x07090f, 0.1, 0.9),
    dark: std(0x2c3039, 0.4, 0.3),
  };
  // cada parte tem seus materiais de blindagem (podem ser pintados/trocados separadamente)
  const byPart = {};
  for (const p of PARTS) byPart[p] = { ...shared, ...part() };
  const red = glowMat(1.8);
  red.color.set(0xff1a2a).multiplyScalar(1.8);
  const green = glowMat(1.6);
  green.color.set(0x30ff80).multiplyScalar(1.6);
  const ice = new MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.85 });
  ice.color.multiplyScalar(1.4);
  ice.userData.glow = true;
  const x = {
    chrome: std(0xc8d0e0, 0.12, 1, { emissive: 0x101018 }),
    red, green, ice,
    holo: new MeshBasicMaterial({ color: 0x00e5ff, wireframe: true, transparent: true, opacity: 0.85 }),
    cloak: std(0x2a3050, 0.3, 0.6, { transparent: true, opacity: 0.6, side: DoubleSide }),
  };
  r.np = { shared, byPart, x, all: { ...shared, ...byPart.cabeca } };
  r.extra = x;
  return r.np;
}

function paint(rig, look) {
  const { shared, byPart, x } = materials(rig);
  for (const p of PARTS) {
    byPart[p].armor.color.set(look.primary);
    byPart[p].armor2.color.set(look.secondary);
  }
  shared.neon.color.set(look.neon).multiplyScalar(1.9);
  shared.blade.color.set(look.neon).multiplyScalar(2.2);
  shared.accent.color.set(look.accent).multiplyScalar(2.2);
  // olhos: neon mais claro (puxado para o branco) para destacar do filete
  shared.eye.color.set(look.neon).lerp(new Color(1, 1, 1), 0.1).multiplyScalar(shared.eye.userData.k);
  x.holo.color.set(look.neon).multiplyScalar(2);
  x.cloak.color.set(look.secondary);
}

function disposeParts(rig) {
  for (const o of rig.parts ?? []) {
    o.parent?.remove(o);
    o.traverse((c) => {
      if (c.isMesh && c.userData.merged) c.geometry.dispose();
    });
  }
  rig.parts = [];
  rig.partGroups = { armacao: [], cabeca: [], bracoD: [], bracoE: [], pernas: [], equip: [], esqD: [], esqE: [], esqP: [] };
}

// contêiner de uma parte num osso (um por osso e parte)
function partFactory(rig, part) {
  const map = new Map();
  return (bone, px = 0, py = 0, pz = 0) => {
    const key = `${bone.uuid},${px},${py},${pz}`;
    let c = map.get(key);
    if (!c) {
      c = new Object3D();
      c.position.set(px, py, pz);
      c.userData.part = part;
      bone.add(c);
      rig.parts.push(c);
      rig.partGroups[part].push(c);
      map.set(key, c);
    }
    return c;
  };
}

// parte de cada osso (para os acessórios caírem na parte certa)
function boneToPart(rig) {
  const t = new Map();
  for (const b of [rig.head, rig.neck, rig.chest, rig.spine1, rig.spine0]) t.set(b, 'cabeca');
  for (const b of [rig.arms[1].upper, rig.arms[1].fore, rig.arms[1].hand]) t.set(b, 'bracoD');
  for (const b of [rig.arms[0].upper, rig.arms[0].fore, rig.arms[0].hand]) t.set(b, 'bracoE');
  t.set(rig.hips, 'pernas');
  for (const l of rig.legs) for (const b of [l.thigh, l.shin, l.foot, l.toe]) t.set(b, 'pernas');
  return t;
}

// liga/desliga uma das 4 partes (ex.: peça destruída, visualização separada)
export function setPartVisible(rig, part, visible) {
  for (const c of rig.partGroups?.[part] ?? []) c.visible = visible;
}

// peça destruída (key do jogo: armL, armR, legs): some a blindagem e aparece o esqueleto robótico
export function setPartBroken(rig, key, broken) {
  const part = PART_OF[key];
  if (!part || part === 'cabeca') return;
  setPartVisible(rig, part, !broken);
  setPartVisible(rig, SKELETON[part], broken);
}

// modelo de uma arma isolado (para o visualizador do lobby)
export function buildWeaponModel(rig, slot, id) {
  const { all, x } = materials(rig);
  if (slot === 'melee') {
    const w = buildMelee(id, all, x);
    const o = new Object3D();
    o.add(w.main);
    if (w.off) {
      w.off.position.x = 0.12;
      w.main.position.x = -0.12;
      o.add(w.off);
    }
    return o;
  }
  return buildGun(id, all, x, slot === 'longgun' ? 'plasma' : 'pulse');
}

// aplica o perfil ao rig (pode ser chamado de novo: remove as peças anteriores). Também roda uma vez
// por bot, então a geometria vem do cache do kit e só as malhas mescladas são novas.
export function applyAppearance(rig, profile, animator = null) {
  const look = profile.look;
  const { byPart, x, all } = materials(rig);
  paint(rig, look);
  disposeParts(rig);
  rig.animated = [];
  rig.clothSpec = null; // capa simulada (o acessório cloak preenche)

  // esconde o boneco base do rig (as peças novas o substituem por completo)
  if (!rig.baseMeshes) {
    rig.baseMeshes = [];
    rig.root.traverse((o) => {
      if (o.isMesh) rig.baseMeshes.push(o);
    });
  }
  for (const o of rig.baseMeshes) o.visible = false;

  // tipo de corpo: o esqueleto não muda; k engrossa armação e placas
  const bulk = byId(BODIES, look.body).bulk;
  const k = 1 + (bulk - 1) * 0.92; // leve 0,8 · médio 1 · pesado 1,35
  const torsoW = 1.28 * (1 + (bulk - 1) * 0.8);
  rig.clothBulk = 1 + (bulk - 1) * 0.8; // esferas de colisão dos tecidos

  const P = {};
  for (const p of ['armacao', ...PARTS, ...Object.values(SKELETON)]) P[p] = partFactory(rig, p);

  frame(P.armacao, rig, byPart.cabeca, k);

  const head = byId(HEADS, look.head);
  const mc = byPart.cabeca;
  const hc = P.cabeca(rig.head, 0, -0.07, 0);
  hc.scale.setScalar(1.5 * (1 + (bulk - 1) * 0.15));
  (HEAD_BUILD[head.id] ?? HEAD_BUILD.kage)(hc, mc, x);
  const tc = P.cabeca(rig.chest);
  tc.scale.set(torsoW, 1.12, torsoW * 0.95);
  (TORSO_BUILD[head.torso] ?? TORSO_BUILD.kage)(tc, mc, x);
  abdomen(P.cabeca, rig, mc, torsoW / 1.15);
  belt(P.pernas, rig, byPart.pernas, k);

  // o corpo olha para +Z: arms[1] (-X) é o braço direito, arms[0] (+X) o esquerdo
  (ARM_BUILD[look.armR] ?? ARM_BUILD.buster)(P.bracoD, rig.arms[1], byPart.bracoD, k, x);
  (ARM_BUILD[look.armL] ?? ARM_BUILD.tower)(P.bracoE, rig.arms[0], byPart.bracoE, k, x);
  for (const l of rig.legs) (LEG_BUILD[look.legs] ?? LEG_BUILD.dash)(P.pernas, rig, l, byPart.pernas, k, x);
  // esqueletos das peças destruídas (escondidos até quebrar)
  skeletonArm(P.esqD, rig.arms[1], byPart.bracoD, x, k);
  skeletonArm(P.esqE, rig.arms[0], byPart.bracoE, x, k);
  for (const l of rig.legs) skeletonLeg(P.esqP, rig, l, byPart.pernas, x, k);

  // acessório: entra na parte do osso onde é preso
  const parts = boneToPart(rig);
  const accAdd = (bone, px = 0, py = 0, pz = 0) => {
    const part = parts.get(bone) ?? 'cabeca';
    const c = P[part](bone, px, py, pz);
    // o contêiner da cabeça é escalado; o acessório fica em escala normal num contêiner próprio
    return c;
  };
  (ACC_BUILD[profile.gear.accessory] ?? ACC_BUILD.scarf)(rig, byPart[parts.get(rig.chest)] ?? all, x, accAdd);
  const scarf = profile.gear.accessory === 'scarf';
  if (animator && animator.scarf) for (const sc of animator.scarf) for (const sg of sc.segs) sg.visible = scarf;
  rig.scarfVisible = scarf;

  // armas: corpo a corpo (costas, quadril ou nas mãos), pistola no coldre da coxa direita, arma grande
  // nas costas. A arma em uso vai para a mão (setActiveWeapon).
  const eq = (parent, px = 0, py = 0, pz = 0) => {
    const o = new Object3D();
    o.position.set(px, py, pz);
    parent.add(o);
    rig.parts.push(o);
    rig.partGroups.equip.push(o);
    return o;
  };
  const right = rig.arms[1];
  const left = rig.arms[0];
  const handSlot = (arm, gun) => {
    const o = eq(arm.hand, 0, -0.08, 0.01);
    o.rotation.x = gun ? Math.PI : Math.PI / 2; // lâmina para a frente com o braço pendendo; cano ao longo do braço
    return o;
  };
  const held = { main: handSlot(right, false), off: handSlot(left, false), gun: handSlot(right, true) };
  const g = profile.gear;
  const mw = buildMelee(g.melee, all, x);
  const ms = { main: null, off: null };
  if (mw.mount === 'back') {
    ms.main = eq(rig.chest, 0.24, 0.42, -0.25);
    ms.main.rotation.set(0, 0, Math.PI - 0.7);
  } else if (mw.mount === 'hips') {
    ms.main = eq(rig.hips, -0.24, 0.02, -0.07);
    ms.main.rotation.set(-2.5, 0, 0.2);
    ms.off = eq(rig.hips, 0.24, 0.02, -0.07);
    ms.off.rotation.set(-2.5, 0, -0.2);
  } else {
    ms.main = held.main;
    ms.off = held.off;
  }
  const side = buildGun(g.sidearm, all, x, 'pulse');
  const ss = eq(rig.legs[1].thigh, -0.14 * k, -0.1, 0); // coxa direita, por fora da placa
  ss.rotation.set(Math.PI, 0, 0); // cano para baixo no coldre
  const long = buildGun(g.longgun, all, x, 'plasma');
  const ls = eq(rig.chest, -0.24, 0.44, -0.3); // diagonal oposta à espada
  ls.rotation.set(0, 0, Math.PI + 0.7);
  rig.weapons = {
    melee: { main: mw.main, off: mw.off ?? null, sheath: ms, hand: held, gun: false, handsOnly: mw.mount === 'hands' },
    sidearm: { main: side, off: null, sheath: { main: ss }, hand: held, gun: true },
    longgun: { main: long, off: null, sheath: { main: ls }, hand: held, gun: true },
  };
  rig.activeWeapon = null;
  setActiveWeapon(rig, null);

  // 1 malha por material em cada contêiner de parte (as armas já vêm mescladas)
  for (const p of ['armacao', ...PARTS, ...Object.values(SKELETON)]) for (const c of rig.partGroups[p]) mergeContainer(c);
  for (const p of Object.values(SKELETON)) setPartVisible(rig, p, false);

  for (const o of rig.parts) o.traverse((c) => {
    if (c.isMesh) {
      c.userData.part = true;
      c.castShadow = false;
    }
    if (c.userData.spin || c.userData.spinY || c.userData.pulse || c.userData.cloak || c.userData.bob) rig.animated.push(c);
  });
  for (const w of Object.values(rig.weapons)) for (const o of [w.main, w.off]) o?.traverse((c) => {
    if (c.userData.spinY && !rig.animated.includes(c)) rig.animated.push(c);
  });
}

// coloca na mão a arma do slot (melee, sidearm, longgun) e guarda as outras; null guarda todas
export function setActiveWeapon(rig, slot) {
  const ws = rig.weapons;
  if (!ws) return;
  rig.activeWeapon = slot;
  for (const [k, w] of Object.entries(ws)) {
    const inHand = k === slot || (w.handsOnly && slot !== 'sidearm' && slot !== 'longgun');
    if (inHand) {
      (w.gun ? w.hand.gun : w.hand.main).add(w.main);
      if (w.off) w.hand.off.add(w.off);
    } else {
      w.sheath.main.add(w.main);
      if (w.off) (w.sheath.off ?? w.sheath.main).add(w.off);
    }
  }
}

// pequenas animações das peças (holograma girando, reator pulsando, drone flutuando)
export function animateAppearance(rig, t) {
  for (const o of rig.animated ?? []) {
    const u = o.userData;
    if (u.spin) o.rotation.y = t * u.spin;
    if (u.spinY) o.rotation.y = t * u.spinY;
    if (u.pulse) {
      u.s0 ??= o.scale.x;
      o.scale.setScalar(u.s0 * (1 + 0.12 * Math.sin(t * 6)));
    }
    if (u.bob) {
      u.y0 ??= o.position.y;
      o.position.y = u.y0 + Math.sin(t * 3) * 0.02;
    }
  }
}

export { Color };
