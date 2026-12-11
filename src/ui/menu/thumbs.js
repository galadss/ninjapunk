import { ACESFilmicToneMapping, AmbientLight, DirectionalLight, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { applyAppearance } from '../../player/appearance.js';
import { Rig } from '../../player/rig.js';

// Retratos dos personagens salvos (cards da tela Personagem e do menu): o modelo real do jogo,
// montado com as peças do perfil e desenhado num renderizador fora da tela. Um retrato por quadro
// (applyAppearance custa ~16 ms), guardado em cache pelo conteúdo do perfil.
const W = 240;
const H = 300;
const cache = new Map(); // json do perfil -> dataURL
const queue = [];
let ctx = null;

function studio() {
  if (ctx) return ctx;
  const canvas = document.createElement('canvas');
  const r3 = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  r3.setPixelRatio(1);
  r3.setSize(W, H, false);
  r3.toneMapping = ACESFilmicToneMapping;
  const scene = new Scene();
  scene.add(new AmbientLight(0x6a5cff, 1.1));
  const key = new DirectionalLight(0xffffff, 2.3);
  key.position.set(1.5, 2, 2.5);
  const rim = new DirectionalLight(0xff3fbf, 2);
  rim.position.set(-2, 1, -1.5);
  const rim2 = new DirectionalLight(0x00d5ff, 1.6);
  rim2.position.set(2, 0.5, -1.5);
  scene.add(key, rim, rim2);
  const cam = new PerspectiveCamera(26, W / H, 0.1, 30);
  cam.position.set(0, 1.3, 4.6);
  cam.lookAt(0, 1.0, 0);
  const rig = new Rig();
  rig.root.rotation.y = 0.45;
  for (const a of rig.arms) {
    a.upper.rotation.set(0.05, 0, a.s * 0.18, 'XZY');
    a.fore.rotation.set(-0.35, 0, 0, 'XZY');
  }
  scene.add(rig.root);
  ctx = { canvas, r3, scene, cam, rig };
  return ctx;
}

// devolve o dataURL se já existe; senão agenda e chama cb(url) quando ficar pronto
export function portrait(profile, cb) {
  const key = JSON.stringify(profile);
  const hit = cache.get(key);
  if (hit) return hit;
  queue.push({ key, profile, cb });
  if (queue.length === 1) requestAnimationFrame(pump);
  return null;
}

function pump() {
  const job = queue.shift();
  if (!job) return;
  let url = cache.get(job.key);
  if (!url) {
    const s = studio();
    applyAppearance(s.rig, job.profile);
    s.r3.render(s.scene, s.cam);
    url = s.canvas.toDataURL('image/png');
    cache.set(job.key, url);
  }
  job.cb?.(url);
  if (queue.length) requestAnimationFrame(pump);
}

// preenche todos os <img data-portrait-key> de um container
export function fillPortraits(root, profiles) {
  for (const img of root.querySelectorAll('img[data-portrait]')) {
    const p = profiles(img.dataset.portrait);
    if (!p) continue;
    const url = portrait(p, (u) => img.isConnected && (img.src = u, img.classList.add('ready')));
    if (url) {
      img.src = url;
      img.classList.add('ready');
    }
  }
}
