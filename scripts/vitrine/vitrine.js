// Vitrine das peças (só para desenvolvimento): ?v=lineup|back|weapons&row=0|1 (&broken=armL,armR,legs: peças destruídas)
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Rig } from '/src/player/rig.js';
import { applyAppearance, buildWeaponModel, setActiveWeapon, setPartBroken } from '/src/player/appearance.js';
import { HEADS, ARMS_L, ARMS_R, LEGS, MELEE, SIDEARMS, LONGGUNS, ACCESSORIES, BODIES } from '/src/game/catalog.js';
import { defaultProfile } from '/src/game/stats.js';

const Q = new URLSearchParams(location.search);
const view = Q.get('v') || 'lineup';
const row = +(Q.get('row') || 0);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0d1a);
const pm = new THREE.PMREMGenerator(renderer);
scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.25;
scene.add(new THREE.HemisphereLight(0xaac4ff, 0x1a1428, 0.6));
const key = new THREE.DirectionalLight(0xffffff, 1.25); key.position.set(-2, 4, 5); scene.add(key);
const rim = new THREE.DirectionalLight(0x40e8ff, 2.0); rim.position.set(3, 3, -4); scene.add(rim);
const floor = new THREE.GridHelper(40, 80, 0x1fa8ff, 0x16305a);
scene.add(floor);
const cam = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.1, 100);

const PAL = [
  ['#d9dee8', '#2a56d6', '#19e6ff', '#ffb41f'], ['#c8302c', '#2b2b33', '#ff7a18', '#40ffd0'], ['#e8c040', '#3a2c6a', '#ffe060', '#ff3a52'],
  ['#3c4250', '#9aa4b8', '#30ff9c', '#ff2fd0'], ['#e6e6ee', '#7a2cff', '#c060ff', '#19e6ff'], ['#26303c', '#c8302c', '#ff3a3a', '#ffc23a'],
  ['#2fb4a0', '#e8e8e0', '#2ef2d6', '#ff7d22'], ['#e6d6b6', '#ff7d22', '#ff2fd0', '#34ff9c'], ['#5a6a3c', '#2c2c34', '#c8ff40', '#ff8a20'],
  ['#ff4fa0', '#2a2a40', '#19e6ff', '#ffe040'],
];
const BODY = ['medium', 'heavy', 'medium', 'light', 'medium', 'heavy', 'light', 'light', 'heavy', 'medium'];

function character(i) {
  const rig = new Rig();
  const p = defaultProfile();
  const [primary, secondary, neon, accent] = PAL[i];
  Object.assign(p.look, { primary, secondary, neon, accent, body: BODY[i], head: HEADS[i].id, armL: ARMS_L[i].id, armR: ARMS_R[i].id, legs: LEGS[i].id });
  Object.assign(p.gear, { melee: MELEE[i].id, sidearm: SIDEARMS[i].id, longgun: LONGGUNS[i].id, accessory: ACCESSORIES[i].id });
  applyAppearance(rig, p);
  for (const k of (Q.get('broken') || '').split(',').filter(Boolean)) setPartBroken(rig, k, true);
  // pose neutra levemente aberta
  for (const a of rig.arms) { a.upper.rotation.z = a.s * 0.18; a.fore.rotation.x = -0.25; }
  for (const l of rig.legs) l.thigh.rotation.z = l.s * 0.05;
  rig.root.position.y = 0;
  return { rig, p };
}

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, cam));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.55, 0.45, 0.85));
composer.addPass(new OutputPass());

if (view === 'lineup' || view === 'back') {
  for (let j = 0; j < 5; j++) {
    const i = row * 5 + j;
    const { rig } = character(i);
    rig.root.position.x = (j - 2) * 1.25;
    rig.root.rotation.y = view === 'back' ? Math.PI + 0.35 : 0.35;
    scene.add(rig.root);
  }
  cam.position.set(0, 1.2, 7.0); cam.lookAt(0, 1.0, 0);
} else if (view === 'single') {
  const { rig } = character(+(Q.get('i') || 0));
  rig.root.rotation.y = +(Q.get('yaw') || 0.5);
  scene.add(rig.root);
  cam.position.set(0, 1.4, 4.2); cam.lookAt(0, 1.1, 0);
} else if (view === 'weapons') {
  const slot = Q.get('slot') || 'melee';
  const list = { melee: MELEE, sidearm: SIDEARMS, longgun: LONGGUNS }[slot];
  const rig = new Rig();
  const p = defaultProfile();
  applyAppearance(rig, p);
  list.forEach((w, i) => {
    const m = buildWeaponModel(rig, slot, w.id);
    m.rotation.set(Math.PI / 2, Math.PI / 2, 0, 'YXZ'); // eixo da arma ao longo de +X, topo para cima
    const h = new THREE.Object3D();
    h.add(m);
    h.rotation.y = -0.35;
    h.rotation.x = 0.2;
    const bb0 = new THREE.Box3().setFromObject(h);
    const size = bb0.getSize(new THREE.Vector3());
    h.scale.setScalar(Math.min(1.7 / size.x, 1.1 / size.y));
    const bb = new THREE.Box3().setFromObject(h);
    const c = bb.getCenter(new THREE.Vector3());
    h.position.set((i % 5 - 2) * 2.0 - c.x, (i < 5 ? 0.75 : -0.75) - c.y, -c.z);
    const g = new THREE.Object3D(); g.position.y = 2; g.add(h);
    scene.add(g);
  });
  floor.visible = false;
  cam.position.set(0, 2, 8.6); cam.lookAt(0, 2, 0);
}
if (view === 'acao') {
  // personagem animado de verdade (Player + animador + camada de mira) num quadro de uma ação:
  // kind = pistola | longa | balistico | capa | corrida ; t = segundos simulados
  const { acao } = await import('./acao.js');
  const res = acao(scene, cam, Q, { PAL, BODY, HEADS, ARMS_L, ARMS_R, LEGS, MELEE, SIDEARMS, LONGGUNS, ACCESSORIES });
  floor.position.copy(res.floor ?? new THREE.Vector3());
}
composer.render();
window.__done = true;
