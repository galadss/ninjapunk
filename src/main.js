import { Color, Timer } from 'three';
import { CONFIG, MOBILE_PRESET, PERF } from './config.js';
import { createRenderer } from './core/renderer.js';
import { hashString } from './core/prng.js';
import { createPostProcessing } from './effects/postprocessing.js';
import { createRain } from './effects/rain.js';
import { Input } from './player/input.js';
import { Physics } from './player/physics.js';
import { Player } from './player/player.js';
import { ThirdPersonCamera } from './player/thirdPersonCamera.js';
import { Hud } from './ui/hud.js';
import { ChunkManager } from './world/chunkManager.js';
import { createBuildings } from './world/render/buildings.js';
import { createNeonSigns } from './world/render/neonSigns.js';
import { createReflection } from './world/render/reflection.js';
import { createCylinders, createStructures } from './world/render/structures.js';
import { createTerrainPool } from './world/render/terrainPool.js';
import { createWater } from './world/render/water.js';
import { createDome } from './world/render/dome.js';
import { createHillView } from './world/render/hill.js';
import { World } from './world/terrain/world.js';
import { ProfileStore } from './game/profile.js';
import { computeStats, movementMods } from './game/stats.js';
import { animateAppearance, applyAppearance } from './player/appearance.js';
import { CLOTH_VIEW } from './player/cloth.js';
import { Lobby } from './ui/lobby.js';
import { Shell } from './ui/menu/shell.js';
import { settings } from './ui/menu/settings.js';
import { GamepadInput } from './player/gamepad.js';
import { CombatSystem } from './game/combat/combat.js';
import { Bot } from './game/combat/bots.js';
import { COLORS } from './game/combat/fx.js';
import { CombatHud } from './ui/combatHud.js';
import { HookIndicator } from './ui/hookIndicator.js';
import { Vector3 } from 'three';
import { SupplyDirector, applySupply } from './game/supply.js';
import { SupplyView } from './game/supplyView.js';
import { Hunt, NavClient } from './game/hunt/hunt.js';
import { Minimap } from './ui/minimap.js';
import { NetClient } from './net/netClient.js';
import { OnlineSession, lobbyUrl } from './net/p2p.js';
import { NetGame } from './net/netGame.js';
import { worldGen } from './net/protocol.js';
import { GameAudio } from './audio/gameAudio.js';
import { sfx } from './audio/bus.js';
import { Onomato } from './ui/onomato.js';
import { PerfOverlay } from './ui/perfOverlay.js';
import { Spectator } from './ui/spectator.js';

// ---------- Seed determinística ----------
const params = new URLSearchParams(location.search);
const seedParam = params.get('seed') ?? 'ninjapunk';
// ?mp = partida rápida online · ?room=CÓDIGO (&pw=senha) entra numa sala · ?watch=CÓDIGO só assiste
// (?watch sem código: a sala pública aberta a espectadores com mais gente)
const watchAtStart = params.has('watch');
const onlineAtStart = params.has('mp') || params.has('room') || watchAtStart;
const BENCH = params.has('bench');
const seed = /^\d+$/.test(seedParam) ? Number(seedParam) >>> 0 : hashString(seedParam);
const world = new World(seed); // mesmas camadas do worker, usadas pela física e pelo HUD

// ---------- Núcleo ----------
const { renderer, scene, camera } = createRenderer(document.getElementById('app'));
CLOTH_VIEW.pos = camera.position; // nível de detalhe dos tecidos (capa, cachecol)

// ---------- Mundo (pools reciclados por slot de chunk) ----------
const slotCount = (2 * CONFIG.viewRadius + 1) ** 2;
const reflection = createReflection(renderer, camera);
const terrain = createTerrainPool(slotCount, reflection);
const buildings = createBuildings(slotCount, CONFIG.perSlot.buildings);
const structures = createStructures(slotCount, CONFIG.perSlot.structures);
const cylinders = createCylinders(slotCount, CONFIG.perSlot.cylinders);
const neons = createNeonSigns(slotCount, CONFIG.perSlot.neons);
const water = createWater(reflection);
const rain = createRain(CONFIG.fogDensity);
scene.add(reflection.mesh, terrain.mesh, buildings.mesh, structures.mesh, cylinders.mesh, neons.mesh, water.mesh, rain.mesh);

const chunks = new ChunkManager({
  seed,
  systems: [
    { key: 'terrain', system: terrain },
    { key: 'buildings', system: buildings },
    { key: 'structures', system: structures },
    { key: 'cylinders', system: cylinders },
    { key: 'neons', system: neons },
  ],
});
const physics = new Physics(world, chunks);

// ---------- Jogador ----------
const player = new Player();
player.cables.probe = true; // indicador dos ganchos ao lado da mira
scene.add(player.group);
scene.add(player.fx);
const spawn = findSpawn(world);
player.position.set(spawn.x, spawn.y, spawn.z);
const input = new Input(renderer.domElement);
const gamepad = new GamepadInput(input);
const camCtrl = new ThirdPersonCamera(camera);
const post = createPostProcessing(renderer, scene, camera);
const hud = new Hud();
const perf = PERF != null ? new PerfOverlay(renderer, { preset: MOBILE_PRESET ? 'mobile' : 'padrão', bench: BENCH }) : null;
input.onToggleHud = () => hud.toggle();

// ---------- Personagens e menus ----------
// a cidade gera atrás dos menus (vira o fundo e já carrega os chunks); ?play pula os menus
const store = new ProfileStore();
let profile = store.activeProfile();
let stats = null;
function applyProfile(p) {
  profile = p;
  player.profile = profile;
  if (combat) {
    // a montagem da partida (com peças trocadas) volta a ser a da Oficina
    combat.setProfile(combat.local, profile);
    stats = combat.local.stats;
    combat.local.fighter.name = profile.name;
  } else {
    applyAppearance(player.rig, profile, player.animator);
    stats = computeStats(profile);
    player.setMods(movementMods(stats));
    player.stats = stats;
  }
  net?.client.send({ t: 'profile', profile });
}
let net = null;
let combat = null;
applyProfile(profile);

// ---------- Combate ----------
const combatHud = new CombatHud(camera);
const hookInd = new HookIndicator();
// ---------- Áudio e onomatopeias (tudo sintetizado; liga no primeiro clique ou tecla) ----------
const audio = new GameAudio({ settings, camera });
const onomato = new Onomato({ camera, settings });
combat = new CombatSystem({ scene, camera, physics, world, camCtrl, input, gamepad, hud: combatHud, findSpawn: findSpawnNear });
const me = combat.addActor(player, stats, { local: true, id: 'me', name: profile.name, team: 'player', color: COLORS.player, profile });
combat.refit(me);
const bots = [];
let botCount = onlineAtStart ? 0 : Math.min(8, Math.max(0, Number(params.get('bots') ?? 3)));
let botsSpawned = false;
let botSeq = 0;
function spawnBot() {
  if (bots.length >= 8) return;
  const pos = findSpawnNear(player.position, 18, 35);
  bots.push(new Bot(combat, scene, ++botSeq, pos, 0.5));
}
const lockVec = new Vector3();

// ---------- Caixas de suprimento ----------
// pontos nas calçadas (relativos ao traçado das ruas e à escala), lançamentos aéreos e espólio de
// quem cai. Aqui o "servidor" é local; no multiplayer o diretor roda no servidor.
const supply = new SupplyDirector(world, seed, { scale: CONFIG.worldScale ?? 1 });
// mapa finito do online: cúpula, círculo no minimapa, chunks longe dela sem gerar, ganchos presos dentro
const dome = createDome(scene);
const hillView = createHillView(scene); // Rei da montanha: colina e feixe de luz
function setArena(a) {
  dome.set(a);
  minimap.arena = a;
  player.cables.arena = a;
  const size = CONFIG.chunkSize;
  chunks.setSkip(a ? (cx, cz) => Math.hypot((cx + 0.5) * size - a.x, (cz + 0.5) * size - a.z) > a.r + size * 1.5 : null);
}
const supplyView = new SupplyView(scene, camera, (x, z) => physics.terrain(x, z));
combat.onKill = (src, tgt) => {
  if (!tgt.local) supply.dropLoot(tgt.pos.x, tgt.pos.z, tgt.kit);
};
// ---------- Minimapa e hunt ----------
const nav = new NavClient(seed);
const hunt = new Hunt({ scene, nav, physics, hud: combatHud });
const minimap = new Minimap({ nav, camCtrl, input });
minimap.onHunt = (a) => hunt.setTarget(a);

// ---------- Multiplayer ----------
// conecta e entra na sala (rápida, por código ou criando uma). Enquanto conecta, o modo solo fica
// como estava; quando a sala confirma a entrada, saem os bots e o diretor de caixas local (no
// online quem decide é o servidor). cb = { status(txt), joined(), fail(msg) } vem do menu.
let netJoined = false;
let netTimer = null;
let netSession = null;
let spectating = false; // entrou só para assistir: sem jogador local, a câmera segue quem joga
const spectator = new Spectator({ camera, camCtrl, physics, input });
spectator.onMenu = () => pause();
spectator.onFullscreen = () => shell.toggleFullscreen();
// partidas rodam no PC de quem cria a sala; o lobby (Vercel) só acha a sala e liga os jogadores
// (WebRTC direto, ou ponte pelo lobby quando a rede bloqueia). Ver src/net/p2p.js.
function startOnline({ quick = false, code = null, password = null, create = null, spectate = false } = {}, cb = {}) {
  if (net) return net;
  netJoined = false;
  const session = (netSession = new OnlineSession({ url: lobbyUrl(params) }));
  const client = new NetClient(() => session.dial(), () => ({ name: profile.name, profile, gen: worldGen(CONFIG) }));
  session.attach(client);
  net = new NetGame({
    client, combat, scene, physics, me, supplyView, hud: combatHud, gamepad, seedParam, session,
    onArena: setArena,
    onWorldMismatch(room) {
      // a sala usa outra cidade: recarrega com a semente e a escala dela e volta para a mesma vaga
      const u = new URL(location.href);
      u.searchParams.set('seed', room.seed);
      u.searchParams.set('scale', room.scale);
      u.searchParams.set('street', room.street);
      u.searchParams.set('gap', room.gap);
      u.searchParams.set(session.watching ? 'watch' : 'room', room.code);
      u.searchParams.delete(session.watching ? 'room' : 'watch');
      if (session.password) u.searchParams.set('pw', session.password);
      u.searchParams.set('play', '');
      u.searchParams.delete('mp');
      u.searchParams.delete('menu');
      location.replace(u);
    },
  });
  const STATUS = { conectando: 'ligando ao anfitrião…', online: 'conectado · entrando na sala…', reconectando: 'tentando de novo…', erro: 'erro de conexão' };
  client.on('status', (m) => !netJoined && cb.status?.(STATUS[m.status] ?? m.status));
  client.on('error', (m) => {
    if (netJoined) return;
    failOnline(m.msg ?? m.code, cb);
  });
  client.on('joined', () => {
    if (!net?.room || netJoined) return; // cidade diferente: a página recarrega
    netJoined = true;
    clearTimeout(netTimer);
    while (bots.length) bots.pop().dispose();
    botCount = 0;
    supplyView.apply([...supply.boxes.values()].map((box) => ({ type: 'despawn', box })));
    supply.boxes.clear();
    if (net.spectator) beginSpectating();
    cb.joined?.();
    enterGame();
  });
  netTimer = setTimeout(() => !netJoined && failOnline('Não deu para ligar ao anfitrião da sala. Tente de novo; se continuar, a sala pode ter fechado.', cb), 25000);
  cb.status?.(create ? 'criando a sala…' : spectate ? 'procurando a partida…' : 'procurando a sala…');
  session
    .begin({ quick, code, password, create, seed: seedParam, watch: spectate })
    .then((r) => {
      if (net?.client !== client) return; // cancelado
      if (spectate) net.watch(r.code, r.password);
      else net.joinCode(r.code, r.password);
      client.connect();
    })
    .catch((err) => !netJoined && failOnline(String(err?.message ?? err), cb));
  window.__ninjapunk.net = net;
  return net;
}

// espectador: o jogador local some (morto e escondido, sem intenção), o minimapa e o HUD de combate
// saem e a câmera passa para o Spectator
function beginSpectating() {
  if (spectating) return;
  spectating = true;
  hunt.setTarget(null);
  me.fighter.dead = true;
  me.fighter.deadT = 99; // combat._visual esconde o modelo
  me.lock = null;
  player.group.visible = false;
  player.fx.visible = false;
  const help = document.querySelector('#hud .help');
  if (help) help.style.display = 'none'; // as teclas do jogador não valem aqui; o Spectator mostra as dele
  document.body.classList.add('spectating');
  spectator.begin(net, player.position);
}

function cancelOnline() {
  clearTimeout(netTimer);
  if (!net || netJoined) return;
  net.dispose();
  netSession?.close();
  netSession = null;
  net = null;
  window.__ninjapunk.net = null;
}
// anfitrião fechando a página: manda o último retrato para quem fica continuar a partida
addEventListener('pagehide', () => netSession?.hostSession?._mig());

function failOnline(msg, cb) {
  cancelOnline();
  if (cb.fail) cb.fail(msg);
  else {
    inGame = false;
    input.enabled = false;
    shell.show('mp', { reset: true });
    shell.alert('Não deu para entrar', msg);
  }
}

// lista as salas públicas pelo lobby, com uma conexão separada da partida
async function listRooms() {
  const s = new OnlineSession({ url: lobbyUrl(params) });
  try {
    return await s.list();
  } finally {
    s.lobby.close();
  }
}

function nearestPart(boxes, p, r) {
  let best = null;
  let bd = r * r;
  for (const b of boxes.values()) {
    if (b.kind !== 'part' || b.fall > 0) continue;
    const d = (b.x - p.x) ** 2 + (b.z - p.z) ** 2;
    if (d < bd && Math.abs(p.y - physics.terrain(b.x, b.z)) < 2.5) {
      bd = d;
      best = b;
    }
  }
  return best;
}

// modo solo: troca na hora; a peça antiga cai no chão
function swapLocal(box) {
  const p = player.position;
  const b = supply.takePart('me', box.id, p.x, p.z, 1);
  if (!b) return;
  const old = combat.swapPart(me, b.part.slot, b.part.id);
  if (old) supply.dropPart(p.x + 1.2, p.z + 0.4, { slot: b.part.slot, id: old });
  combatHud.partSwapped(b.part);
  sfx.emit('partSwap', {});
  gamepad.vibrate(0.4, 80);
  supplyView.apply(supply.flush());
}

function updateSupply(dt) {
  if (net) return; // online: caixas vêm do servidor (NetGame)
  supplyView.apply(supply.update(dt, [player.position]));
  for (const a of combat.actors) {
    if (a.fighter.dead) continue;
    const p = a.pos;
    const box = supply.tryPick(a.fighter.id, p.x, p.z, Math.abs(p.y - physics.terrain(p.x, p.z)) < 2.5);
    if (!box) continue;
    const got = applySupply(a.fighter, box.kind);
    if (a.local) {
      sfx.emit('pickup', {});
      combatHud.toast(`+ ${got.join(' · ')}`);
      gamepad.vibrate(0.3, 60);
    }
  }
  supplyView.apply(supply.flush());
}

// ---------- Fluxo: menus, partida, pausa ----------
let inGame = params.has('play');
let paused = false;
input.enabled = inGame;
const SESSION_KEY = 'ninjapunk.session.v1';
function session() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY));
    return s && Array.isArray(s.pos) && s.seed != null ? s : null;
  } catch {
    return null;
  }
}
function saveSession() {
  if (net || !started || !inGame) return;
  const p = player.position;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ seed: seedParam, pos: [p.x, p.y + 0.5, p.z], bots: bots.length, t: Date.now(), char: profile.name }));
  } catch {
    /* sem storage */
  }
}
let contPending = params.has('cont');

function lockPointer() {
  renderer.domElement.requestPointerLock?.()?.catch?.(() => {});
}
function enterGame() {
  shell.hide();
  document.activeElement?.blur?.(); // o foco não pode ficar num campo do menu (as teclas do jogo o ignoram)
  inGame = true;
  paused = false;
  input.enabled = true;
  input.keys.clear();
  lockPointer();
}
function pause() {
  if (!inGame || paused) return;
  paused = true;
  input.enabled = false;
  input.keys.clear();
  document.exitPointerLock?.();
  saveSession();
  shell.show('pause', { reset: true });
}
function reloadWith(set, drop = []) {
  const u = new URL(location.href);
  for (const k of ['mp', 'room', 'watch', 'pw', 'play', 'menu', 'cont', 'bots', ...drop]) u.searchParams.delete(k);
  for (const [k, v] of Object.entries(set)) u.searchParams.set(k, v);
  location.replace(u);
}
function setBots(n) {
  while (bots.length) bots.pop().dispose();
  botCount = n;
  botsSpawned = false;
}
function respawnAt(pos) {
  player.position.set(pos.x, pos.y, pos.z);
  player.velocity.set(0, 0, 0);
  if (started) camCtrl.faceOpen(player.position, physics);
}

const shell = new Shell({
  store,
  settings,
  createEditor: (cb) => new Lobby(store.activeProfile(), { ...cb, settings }),
  game: {
    get inGame() {
      return inGame;
    },
    get online() {
      return !!net;
    },
    seedParam,
    session,
    listRooms,
    startOnline,
    cancelOnline,
    setHero: (p) => applyProfile(p),
    startSolo({ seed, bots: n = 0, cont = false }) {
      const s = cont ? session() : null;
      const target = cont ? s?.seed : seed;
      if (cont && !s) return;
      const count = cont ? (s.bots ?? 0) : n;
      // outra cidade (ou saindo do online): recarrega a página já dentro do jogo
      if (String(target) !== String(seedParam) || net) return reloadWith({ seed: target, play: '', bots: count, ...(cont ? { cont: '' } : {}) });
      applyProfile(store.activeProfile());
      setBots(count);
      if (cont) respawnAt({ x: s.pos[0], y: s.pos[1], z: s.pos[2] });
      else respawnAt(findSpawn(world));
      enterGame();
    },
    resume() {
      paused = false;
      enterGame();
    },
    leaveToMenu() {
      if (net) return reloadWith({ menu: 'main' });
      saveSession();
      inGame = false;
      paused = false;
      input.enabled = false;
      input.keys.clear();
      document.exitPointerLock?.();
      shell.show('main', { reset: true });
    },
  },
});
if (!inGame) {
  const m = params.get('menu');
  shell.show(m && ['main', 'mp', 'sp', 'chars', 'options'].includes(m) ? m : 'title', { reset: true });
  if (m && m !== 'main') shell.stack = ['main'];
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === 'KeyV' && inGame && !paused && !e.repeat) camCtrl.toggleShoulder();
  // P (ou Esc sem o mouse travado; no controle, segurar Menu) abre a pausa
  if ((e.code === 'KeyP' || (e.code === 'Escape' && !document.pointerLockElement)) && inGame && !paused && !e.repeat && !minimap.open) {
    e.preventDefault();
    pause();
  }
  // B: mais um bot de treino · N: remove todos
  if (e.code === 'KeyB' && inGame && !paused && !e.repeat && !net) spawnBot();
  if (e.code === 'KeyN' && inGame && !paused && !e.repeat) while (bots.length) bots.pop().dispose();
});
// soltar o mouse (Esc do navegador, Alt+Tab) no meio da partida abre a pausa
let lockedOnce = false;
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement) {
    lockedOnce = true;
    return;
  }
  if (lockedOnce && inGame && !paused && !minimap.open) pause();
});
window.addEventListener('pagehide', saveSession);
setInterval(saveSession, 5000);

// ---------- Opções aplicadas ao jogo ----------
const BASE_FOV = CONFIG.camera.fov;
const BASE_EXPOSURE = renderer.toneMappingExposure; // a iluminação define a base; o brilho multiplica
const vibrate = gamepad.vibrate.bind(gamepad);
gamepad.vibrate = (...a) => settings.get('input.vibration') && vibrate(...a);
let basePixelRatio = renderer.getPixelRatio();
function applyPixelRatio() {
  basePixelRatio = Math.min(window.devicePixelRatio, settings.get('gfx.maxDpr'), CONFIG.dprCap) * (settings.get('gfx.renderScale') / 100);
  renderer.setPixelRatio(basePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  post.resize(window.innerWidth, window.innerHeight);
  reflection.resize();
}
function applySetting(k) {
  const v = settings.get(k);
  if (k === 'gfx.renderScale' || k === 'gfx.maxDpr') applyPixelRatio();
  else if (k === 'gfx.bloom') post.bloom.enabled = v;
  else if (k === 'gfx.rain') rain.mesh.visible = v;
  else if (k === 'display.fov') CONFIG.camera.fov = BASE_FOV + v;
  else if (k === 'display.brightness') renderer.toneMappingExposure = BASE_EXPOSURE * (v / 100);
  else if (k === 'display.hudScale') document.documentElement.style.setProperty('--hud-scale', v / 100);
  else if (k === 'display.showFps') document.getElementById('stats').style.display = v ? '' : 'none';
  else if (k === 'display.showHelp') document.querySelector('#hud .help').style.display = v ? '' : 'none';
  else if (k === 'input.padSens') gamepad.lookSens = 3.2 * (v / 100);
}
for (const k of ['gfx.bloom', 'gfx.rain', 'display.fov', 'display.brightness', 'display.hudScale', 'display.showFps', 'display.showHelp', 'input.padSens']) applySetting(k);
if (settings.get('gfx.renderScale') !== 100 || settings.get('gfx.maxDpr') !== CONFIG.maxPixelRatio) applyPixelRatio();
settings.onChange(applySetting);

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  post.resize(w, h);
  reflection.resize();
});

window.__ninjapunk = { audio, onomato, net: null, CONFIG, seed, world, chunks, player, renderer, camera, camCtrl, physics, hud, shell, store, settings, combat, bots, spawnBot, input, supply, hunt, minimap, nav, get profile() { return profile; }, get stats() { return stats; }, spectator, get spectating() { return spectating; } };

const timer = new Timer();
timer.connect(document);
const camColliders = [];
const baseFog = new Color(CONFIG.fogColor);
const targetFog = new Color();
const tint = new Color();
const loading = document.getElementById('loading');
let started = false;
let specTarget = null; // jogador que o espectador está seguindo neste quadro (null = câmera livre)

function frame(ts) {
  requestAnimationFrame(frame);
  timer.update(ts);
  const dt = Math.min(timer.getDelta(), 0.05);
  const t = timer.getElapsed();
  const p = player.position;

  // ?bench: nos menus o personagem voa em linha reta por cima da cidade (mede geração de chunks em movimento,
  // como a câmera livre do espectador)
  if (BENCH && started && !inGame) {
    p.x += dt * 25;
    p.y = physics.terrain(p.x, p.z) + 25;
  }
  chunks.update(p.x, p.z);
  if (!started) {
    // espera os 9 chunks em volta do jogador antes de liberar a física
    let ok = true;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) ok &&= chunks.isLoaded(p.x + dx * CONFIG.chunkSize, p.z + dz * CONFIG.chunkSize);
    if (ok) {
      started = true;
      // o traçado das ruas não enxerga pódios e prédios que avançam sobre a calçada: com os chunks
      // carregados, se o ponto de nascer caiu dentro de uma caixa, procura um livre por perto
      if (!spectating && physics.blocked(p.x, p.y, p.z)) respawnAt(freeSpotNear(p));
      camCtrl.faceOpen(p, physics); // nasce olhando para o lado aberto (não com a câmera na parede)
      loading.classList.add('done');
    }
  }

  gamepad.poll(dt);
  if (shell.open) shell.poll(dt);
  const mouse = input.consumeMouse();
  const playing = inGame && !paused;
  // a roda troca de arma; Alt + roda aproxima/afasta a câmera
  if (playing && spectating) {
    // o espectador lê as teclas dele e escolhe o foco (quem segue, ou o drone da câmera livre)
    const sens = input.device === 'kbm' ? settings.get('input.mouseSens') / 100 : 1;
    const inv = settings.get('input.invertY') ? -1 : 1;
    specTarget = spectator.update(dt, mouse, sens, inv);
  } else if (playing) {
    const sens = input.device === 'kbm' ? settings.get('input.mouseSens') / 100 : 1;
    const inv = settings.get('input.invertY') ? -1 : 1;
    camCtrl.applyInput({ dx: mouse.dx * sens, dy: mouse.dy * sens * inv, wheel: input.down('AltLeft', 'AltRight') ? mouse.wheel : 0 });
  } else if (!inGame) camCtrl.yaw += dt * 0.12; // menus: câmera gira devagar em volta do personagem
  menuFraming(dt);
  if (spectating) {
    // o foco do espectador ocupa o lugar do jogador: chunks, física, reflexo e região seguem a câmera
    p.copy(spectator.focus);
    player.velocity.set(0, 0, 0);
  }
  combatHud.show(inGame && started && !spectating);
  hookInd.show(inGame && started && !spectating);
  minimap.show(inGame && started && !spectating);
  spectator.show(inGame && started);
  net?.show(inGame && started);
  // pausa no solo congela a simulação; no online a partida segue (sem comandos)
  if (started && inGame && spectating) {
    // assistindo: só os remotos andam (NetGame) e o combate deles roda; nada é enviado
    physics.gather(p.x, p.z, 4);
    net?.update(dt, camCtrl, physics.terrain(p.x, p.z));
    combat.update(dt, null);
    camCtrl.lockTarget = null;
    camCtrl.ads = 0;
    camCtrl.zoom = 0;
    spectator.hud(dt);
  } else if (started && inGame && (!paused || net)) {
    if (contPending) {
      contPending = false;
      const s = session();
      if (s && String(s.seed) === String(seedParam)) respawnAt({ x: s.pos[0], y: s.pos[1], z: s.pos[2] });
    }
    if (!botsSpawned) {
      botsSpawned = true;
      for (let i = 0; i < botCount; i++) spawnBot();
    }
    // o mapa grande lê as teclas dele antes do jogador (direcional e pular escolhem o alvo)
    minimap.update(dt, { me, actors: combat.actors, hunt, drops: [...(net ? net.boxes : supply.boxes).values()], device: input.device });
    if (input.takePress('KeyJ')) hunt.setTarget(me.lock ?? combat.aimTarget ?? hunt.target);
    physics.gather(p.x, p.z, 4);
    player.update(dt, me.gate, camCtrl, physics);
    for (const b of bots) {
      b.think(dt);
      b.update(dt, physics);
    }
    // peça no chão ao alcance: segurar F troca (o HUD mostra o aviso)
    combat.partNear = me.fighter.dead ? null : nearestPart(net ? net.boxes : supply.boxes, p, 2.6);
    input.partNear = !!combat.partNear;
    const intent = combat.localIntent(dt, input.down('AltLeft', 'AltRight') ? 0 : mouse.wheel);
    if (intent.swapPart) {
      if (net) net.requestSwap(intent.swapPart.id);
      else swapLocal(intent.swapPart);
    }
    if (net) {
      net.recordIntent(intent);
      net.update(dt, camCtrl, physics.terrain(p.x, p.z));
    }
    combat.update(dt, intent);
    camCtrl.lockTarget = me.lock ? me.lock.chest(lockVec) : null;
    const fight = me.fighter.inCombat || me.fighter.slot !== 'melee' ? 1 : 0;
    camCtrl.combat += (fight - camCtrl.combat) * (1 - Math.exp(-dt * 3));
    camCtrl.zoom = me.railCharge;
    camCtrl.ads += ((me.ads ? 1 : 0) - camCtrl.ads) * (1 - Math.exp(-dt * 12));
    updateSupply(dt);
    dome.update(dt, p);
    hillView.update(dt, net?.modeState ?? null, net?.client?.id);
    minimap.objective = net?.modeState ?? null;
    hunt.update(dt, me);
    combatHud.update(dt, combat, input.device);
    hookInd.update(player.cables, input.device);
  }
  if (spectating && specTarget) {
    // seguindo alguém: a câmera de terceira pessoa em volta dele (no modo visão, com o yaw/pitch dele)
    const tp = specTarget.player.position;
    physics.gather(tp.x, tp.z, camCtrl.distance + 2, camColliders);
    camCtrl.update(dt, tp, physics, camColliders, specTarget.player);
  } else if (!spectating || !inGame) {
    physics.gather(p.x, p.z, camCtrl.distance + 2, camColliders);
    camCtrl.update(dt, p, physics, camColliders, player);
  }
  document.body.classList.toggle('in-menu', !inGame);
  if (!inGame) {
    // menus: órbita lenta em volta do personagem ativo (o herói do menu)
    const yaw = camCtrl.yaw;
    player.group.position.copy(p); // sem o animador rodando, o modelo fica onde o jogador está
    camera.position.set(p.x + Math.sin(yaw) * 4.4, p.y + 1.5, p.z + Math.cos(yaw) * 4.4);
    camera.lookAt(p.x, p.y + 1.05, p.z);
  }

  // região atual: nome da cidade ao cruzar fronteira + neblina tingida pela paleta
  const region = world.atlas.sample(p.x, p.z);
  if (started) hud.showRegion(region.city, region);
  targetFog.copy(baseFog).add(tint.setRGB(...region.city.fogTint));
  scene.fog.color.lerp(targetFog, Math.min(1, dt * 0.8));
  scene.background.copy(scene.fog.color);

  reflection.update(p.x, physics.terrain(p.x, p.z), p.z, dt);
  water.update(p.x, p.z, t);
  rain.update(t, camera.position);
  terrain.update(t);
  supplyView.update(dt, camera.position, inGame && started);
  animateAppearance(player.rig, t);
  for (const b of bots) animateAppearance(b.player.rig, t);
  net?.animate(t);
  buildings.update(t);
  neons.update(t);

  audio.update(dt, { inGame, paused, started, combat, me, player, region, physics });
  onomato.update(dt, { inGame: inGame && started && !paused, me, actors: combat.actors });

  renderer.info.reset();
  post.render(dt);
  perf?.frame({ chunks, renderer, inGame });
  hud.update({ seed: seedParam, chunks, renderer, player, city: region.city });
  adaptResolution();
  input.endFrame();
}
requestAnimationFrame(frame);
if (onlineAtStart) startOnline({ code: (watchAtStart ? params.get('watch') : params.get('room')) || null, password: params.get('pw'), spectate: watchAtStart });

// menus: empurra o personagem para a direita da tela (o painel fica à esquerda)
let viewShift = 0;
function menuFraming(dt) {
  const want = shell.open && !inGame && shell.screen !== 'title' && shell.screen !== 'editor' ? 0.17 : 0;
  viewShift += (want - viewShift) * (1 - Math.exp(-dt * 3));
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (Math.abs(viewShift) < 0.001) {
    if (camera.view?.enabled) camera.clearViewOffset();
    return;
  }
  camera.setViewOffset(w, h, -viewShift * w, 0, w, h);
}

// ponto aleatório numa rua entre rMin e rMax de center (renascer, bots)
function findSpawnNear(center, rMin, rMax) {
  for (let i = 0; i < 80; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = rMin + Math.random() * (rMax - rMin);
    const x = center.x + Math.cos(a) * r;
    const z = center.z + Math.sin(a) * r;
    const s = world.sample(x, z);
    if (s.road.d < s.road.hw - 1 && s.canal < 0.05 && s.energy < 0.05) {
      const y = physics.floorAt(x, z, s.h + 0.5).y;
      if (i < 70 && physics.blocked(x, y, z)) continue; // dentro de um pódio ou prédio
      return new Vector3(x, y, z);
    }
  }
  return new Vector3(center.x, center.y + 0.5, center.z);
}

// ponto livre mais perto de p numa rua (espiral, sempre o mesmo para a mesma cidade), com folga em volta
function freeSpotNear(p) {
  for (let r = 3; r <= 80; r += 3) {
    const steps = Math.max(6, Math.floor(r));
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      const x = p.x + Math.cos(a) * r;
      const z = p.z + Math.sin(a) * r;
      const s = world.sample(x, z);
      if (!(s.road.d < s.road.hw - 1 && s.canal < 0.05 && s.energy < 0.05)) continue;
      const y = physics.floorAt(x, z, s.h + 0.5).y;
      if (physics.blocked(x, y, z, 2)) continue;
      return new Vector3(x, y, z);
    }
  }
  return findSpawnNear(p, 0, 40);
}

// Ponto inicial: numa rua, longe de canais e fronteiras
function findSpawn(w) {
  const S = CONFIG.worldScale;
  for (let r = 0; r < 600 * S; r += 4 * S) {
    const steps = Math.max(1, Math.floor(r / 2));
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const s = w.sample(x, z);
      if (s.road.d < s.road.hw - 1 && s.canal < 0.05 && s.energy < 0.05 && s.atlas.borderDist > 40 * S) return { x, y: s.h, z };
    }
  }
  return { x: 0, y: w.getGroundHeight(0, 0), z: 0 };
}

// Resolução dinâmica: se o FPS ficar abaixo de ~50 por alguns segundos, reduz o pixel ratio.
let lowSince = null;
function adaptResolution() {
  const now = performance.now();
  if (hud.fps >= CONFIG.targetFps || !started || !settings.get('gfx.dynamicRes')) {
    lowSince = null;
    return;
  }
  lowSince ??= now;
  const pr = renderer.getPixelRatio();
  const floor = Math.min(CONFIG.minPixelRatio, basePixelRatio);
  if (now - lowSince > 2500 && pr > floor + 0.01) {
    renderer.setPixelRatio(Math.max(floor, pr - 0.25));
    renderer.setSize(window.innerWidth, window.innerHeight);
    post.resize(window.innerWidth, window.innerHeight);
    reflection.resize();
    lowSince = now;
  }
}
