// Testes de física do parkour num mundo sintético (sem navegador).
import { Player } from '../src/player/player.js';
import { Physics } from '../src/player/physics.js';
import { makeObb } from '../src/world/lots/obb.js';
import { Vector3 } from 'three';

let slope = 0; // inclinação do terreno sintético ao longo de +z
const world = {
  getGroundHeight: (x, z) => Math.max(0, z) * slope,
  groundGradient: (x, z) => ({ x: 0, z: z > 0 ? slope : 0 }),
};
let colliders = [];
const chunks = { collidersNear: (x, z, r, out) => { out.length = 0; out.push(...colliders); return out; } };
const phys = new Physics(world, chunks);
// Shift agora alterna a corrida ninja: quem "segura" Shift no teste liga o modo uma vez
const input = (keys, presses = []) => {
  const q = [...presses];
  if (keys.includes('ShiftLeft')) q.push('ShiftLeft');
  return { down: (...c) => c.some((k) => keys.includes(k)), takePress: (c) => { const i = q.indexOf(c); if (i < 0) return false; q.splice(i, 1); return true; }, queue: q };
};
const cam = { yaw: Math.PI, pitch: 0.2, lookDir: (o) => o.set(0, -0.2, 1).normalize() }; // W = +z
function sim(p, inp, secs, onTick) {
  const log = { maxY: 0, events: new Set(), surfaces: new Set() };
  for (let t = 0; t < secs; t += 1 / 60) {
    if (onTick) onTick(t, inp);
    phys.gather(p.position.x, p.position.z, 4);
    p.update(1 / 60, inp, cam, phys);
    log.maxY = Math.max(log.maxY, p.position.y);
    if (p.event) log.events.add(p.event);
    log.surfaces.add(p.surface);
  }
  return log;
}
let fails = 0;
const check = (name, ok, info) => {
  console.log(`${ok ? '✓' : '✗'} ${name}`, info ?? '');
  if (!ok) fails++;
};

// 1. rampas: sobe 20° (devagar), não sobe 60°
for (const [deg, should] of [[10, true], [25, true], [60, false]]) {
  slope = Math.tan((deg * Math.PI) / 180);
  colliders = [];
  const p = new Player();
  p.position.set(0, 0, -2);
  sim(p, input(['KeyW']), 4);
  const climbed = p.position.z > 6;
  check(`rampa de ${deg}° ${should ? 'sobe' : 'bloqueia'}`, climbed === should, `z=${p.position.z.toFixed(1)} y=${p.position.y.toFixed(1)}`);
}
slope = 0;

// 2. corrida vertical: pula de frente para um prédio de 6 m e termina no telhado
colliders = [makeObb(0, 6, 4, 2, 0.4, -1, 6, { kind: 'solid' })];
{
  const p = new Player();
  p.position.set(0, 0, 1);
  const inp = input(['KeyW']);
  let roofY = 0;
  const log = sim(p, inp, 2.5, (t, i) => {
    if (t > 0.2 && t < 0.22) i.queue.push('Space');
    if (p.surface === 'roof') roofY = Math.max(roofY, p.position.y);
  });
  check('corrida vertical sobe no telhado', log.events.has('corrida vertical') && log.events.has('subiu') && roofY > 5.9, `alturaNoTelhado=${roofY.toFixed(2)} eventos=${[...log.events]}`);
}

// 3. wall-run em ângulo ao longo de uma parede comprida e salto da parede
colliders = [makeObb(2, 10, 0.5, 30, 0, -1, 20, { kind: 'solid' })];
{
  const p = new Player();
  p.position.set(0.5, 0, -10);
  const inp = input(['KeyW', 'KeyA', 'ShiftLeft']); // A = +x (em direção à parede) com yaw = PI
  let onWallY = 0;
  const log = sim(p, inp, 1.6, (t, i) => {
    if (t > 0.1 && t < 0.12) i.queue.push('Space');
    if (p.state.wallRun) onWallY = Math.max(onWallY, p.position.y);
  });
  const wasRunning = log.events.has('wall-run');
  check('wall-run diagonal gruda e avança na parede', wasRunning && onWallY > 0.3 && p.position.z > -2, `zFinal=${p.position.z.toFixed(1)} alturaNaParede=${onWallY.toFixed(1)}`);
  // corpo orientado: "cima" do modelo ~ normal da parede (-x)
  const p2 = new Player();
  p2.position.set(0.5, 0, -10);
  sim(p2, input(['KeyW', 'KeyA', 'ShiftLeft'], []), 0.5, (t, i) => { if (t > 0.1 && t < 0.12) i.queue.push('Space'); });
  const up = { x: 0, y: 1, z: 0 };
  const q = p2.group.quaternion;
  // rotaciona (0,1,0) pelo quaternion
  const ux = 2 * (q.x * q.y - q.w * q.z);
  check('modelo com os pés na parede (cima = normal)', p2.state.wallRun && ux < -0.8, `up.x=${ux.toFixed(2)}`);
  void up;
  // salto da parede afasta da parede
  const p3 = new Player();
  p3.position.set(0.5, 0, -10);
  const keys3 = ['KeyW', 'KeyA', 'ShiftLeft'];
  const log3 = sim(p3, input(keys3), 1.2, (t, i) => {
    if (t > 0.1 && t < 0.12) i.queue.push('Space');
    if (!i.done && t > 0.6) {
      i.done = true;
      i.queue.push('Space');
      keys3.splice(keys3.indexOf('KeyA'), 1); // solta o A depois do salto
    }
  });
  check('salto da parede', log3.events.has('salto da parede') && p3.position.x < -0.5, `x=${p3.position.x.toFixed(1)} eventos=${[...log3.events]}`);
}

// 4. salto duplo mais alto que o simples; bullet jump vai longe
colliders = [];
{
  const a = new Player();
  const la = sim(a, input([], ['Space']), 1.5);
  const b = new Player();
  const lb = sim(b, input([]), 1.5, (t, i) => { if (t === 0) i.queue.push('Space'); if (t > 0.35 && t < 0.37) i.queue.push('Space'); });
  check('salto duplo > salto simples', lb.maxY > la.maxY + 1, `${la.maxY.toFixed(2)} → ${lb.maxY.toFixed(2)}`);
  const c = new Player();
  sim(c, input(['ControlLeft'], ['Space']), 1.5);
  check('bullet jump percorre > 15 m', c.position.z > 15, `z=${c.position.z.toFixed(1)}`);
}

// 5. animação: pés cravados no apoio, sem erro de IK, juntas dentro dos limites
colliders = [];
for (const [name, deg, keys] of [['andar no plano', 0, ['KeyW']], ['correr no plano', 0, ['KeyW', 'ShiftLeft']], ['subir rampa de 25°', 25, ['KeyW']], ['correr rampa de 15° acima', 15, ['KeyW', 'ShiftLeft']]]) {
  slope = Math.tan((deg * Math.PI) / 180);
  const p = new Player();
  p.position.set(0, 0, -1);
  let err = 0, slip = 0, viol = 0, frames = 0;
  sim(p, input(keys), 2.5, (t) => {
    if (t < 0.5) return;
    const st = p.animator.stats;
    err = Math.max(err, st.footErr);
    slip = Math.max(slip, st.stanceSlip);
    viol = Math.max(viol, p.rig.limitViolation());
    frames++;
  });
  check(`animação ${name}: pé no alvo, sem escorregar, juntas no limite`, err < 0.03 && slip < 0.02 && viol < 1e-4, `erroPé=${(err * 100).toFixed(1)}cm escorregão=${(slip * 100).toFixed(1)}cm violação=${viol.toFixed(4)}rad`);
}
slope = 0;

// 6. slide: mantém o embalo e vai mais longe ladeira abaixo
function slideDist(sl) {
  slope = sl;
  colliders = [];
  const p = new Player();
  p.position.set(0, 0, -12);
  const keys = ['KeyW', 'ShiftLeft'];
  let z0 = null, z1 = null;
  const log = sim(p, input(keys), 6, (t) => {
    if (t > 0.7 && !keys.includes('ControlLeft')) keys.push('ControlLeft');
    if (p.state.slide && z0 === null) z0 = p.position.z;
    if (z0 !== null && z1 === null && !p.state.slide) z1 = p.position.z;
  });
  slope = 0;
  return { d: (z1 ?? p.position.z) - (z0 ?? 0), ok: log.events.has('slide') };
}
{
  const flat = slideDist(0);
  const down = slideDist(-Math.tan((15 * Math.PI) / 180));
  check('slide percorre > 8 m no plano', flat.ok && flat.d > 8, `${flat.d.toFixed(1)} m`);
  check('slide vai mais longe ladeira abaixo', down.d > flat.d + 3, `${flat.d.toFixed(1)} → ${down.d.toFixed(1)} m`);
}

// 7. rolamento ao cair de alto correndo; 8. planar segura a queda
colliders = [];
{
  const p = new Player();
  p.position.set(0, 25, 0);
  p.onGround = false;
  const log = sim(p, input(['KeyW']), 3);
  check('rolamento ao cair de 25 m', log.events.has('rolamento'), [...log.events].join(','));
  const fallTime = (keys) => {
    const q = new Player();
    q.position.set(0, 30, 0);
    q.onGround = false;
    let t0 = null;
    sim(q, input(keys), 8, (t) => { if (t0 === null && q.onGround && t > 0.05) t0 = t; });
    return t0 ?? 8;
  };
  const a = fallTime([]);
  const b = fallTime(['ControlLeft']);
  check('planar cai bem mais devagar', b > a * 1.5, `${a.toFixed(2)} s → ${b.toFixed(2)} s`);
}

// 9. agarrar na parede (Ctrl no ar encostado) e 10. escalada livre com F até o telhado
colliders = [makeObb(2, 10, 0.5, 30, 0, -1, 20, { kind: 'solid' })];
{
  const p = new Player();
  p.position.set(1.0, 0, 0);
  const keys = ['KeyA']; // A = +x, em direção à parede
  let yAt = null, yLater = null;
  const log = sim(p, input(keys, []), 1.6, (t, i) => {
    if (!i.j && t > 0.05) { i.j = true; i.queue.push('Space'); }
    if (t > 0.25 && !keys.includes('ControlLeft')) keys.push('ControlLeft');
    if (p.state.latch && yAt === null) yAt = { y: p.position.y, t };
    if (yAt && yLater === null && t > yAt.t + 0.6) yLater = p.position.y;
  });
  check('agarra na parede e fica parado', log.events.has('agarrou') && yAt && Math.abs(yLater - yAt.y) < 0.1, `eventos=${[...log.events]} Δy=${yAt && yLater !== null ? (yLater - yAt.y).toFixed(2) : '-'}`);
}
colliders = [makeObb(0, 6, 4, 2, 0, -1, 6, { kind: 'solid' })];
{
  const p = new Player();
  p.position.set(0, 0, 2);
  let roofY = 0, crawlY = 0;
  const log = sim(p, input(['KeyW']), 3.5, (t, i) => {
    if (!i.f && t > 0.4) { i.f = true; i.queue.push('KeyT'); }
    if (p.state.crawl) crawlY = Math.max(crawlY, p.position.y);
    if (p.surface === 'roof') roofY = Math.max(roofY, p.position.y);
  });
  check('escalada livre (F) sobe a parede até o telhado', log.events.has('escalando') && log.events.has('subiu') && roofY > 5.9, `alturaEscalando=${crawlY.toFixed(1)} telhado=${roofY.toFixed(2)}`);
}

// 11. linha de balanço: acha ponto sozinha; pêndulo conserva energia; soltar dá impulso
colliders = [makeObb(0, 30, 8, 3, 0, -1, 40, { kind: 'solid' })];
{
  const p = new Player();
  p.position.set(0, 0, 0);
  const keys = ['KeyW', 'ShiftLeft'];
  let anchorY = 0, py = 0;
  const log = sim(p, input(keys), 1.0, (t, i) => {
    if (!i.j && t > 0.3) { i.j = true; i.queue.push('Space'); }
    if (!i.e && t > 0.5) { i.e = true; i.queue.push('KeyR'); keys.push('KeyR'); }
    if (p.cables.swing.attached && !anchorY) { anchorY = p.cables.swing.anchor.y; py = p.position.y; }
  });
  check('linha de balanço acha ponto alto à frente', log.events.has('balanço') && anchorY > py + 5, `âncora y=${anchorY.toFixed(1)} jogador y=${py.toFixed(1)}`);
}
colliders = [];
function pendulum() {
  const p = new Player();
  p.position.set(10, 18, 0);
  p.onGround = false;
  const sw = p.cables.swing;
  sw.attached = true;
  sw.anchor.set(0, 30, 0);
  sw.L = new Vector3(10, 19.45, 0).distanceTo(sw.anchor);
  return p;
}
{
  const p = pendulum();
  const g = 26;
  const E = () => 0.5 * p.velocity.lengthSq() + g * p.position.y;
  const E0 = E();
  let dev = 0;
  sim(p, input(['KeyR']), 3, () => { dev = Math.max(dev, Math.abs(E() - E0)); });
  const scale = g * 14.5;
  check('pêndulo conserva energia (< 5%)', dev / scale < 0.05 && p.cables.swing.attached, `desvio=${((dev / scale) * 100).toFixed(1)}%`);
  const q = pendulum();
  const keys = ['KeyR'];
  let before = 0, after = 0, prevVy = 0, phase = 0;
  sim(q, input(keys), 3, () => {
    const vy = q.velocity.y;
    if (phase === 0 && prevVy < 0 && vy >= 0 && q.cables.swing.time > 0.4) {
      before = q.velocity.length();
      keys.length = 0; // solta o E no ponto mais baixo
      phase = 1;
    } else if (phase === 1) {
      after = q.velocity.length();
      phase = 2;
    }
    prevVy = vy;
  });
  check('soltar no ponto baixo dá impulso', after > before * 1.1, `${before.toFixed(1)} → ${after.toFixed(1)} m/s`);
}

// 12. ganchos: puxam até o ponto; gás acelera
colliders = [makeObb(0, 25, 10, 1, 0, -1, 30, { kind: 'solid' })];
{
  const camUp = { yaw: Math.PI, pitch: -0.3, lookDir: (o) => o.set(0, 0.3, 1).normalize() };
  const run = (keys) => {
    const p = new Player();
    p.position.set(0, 0, 0);
    const inp = input(keys, ['KeyQ']);
    let reach = null, minD = 1e9;
    for (let t = 0; t < 4; t += 1 / 60) {
      phys.gather(p.position.x, p.position.z, 4);
      p.update(1 / 60, inp, camUp, phys);
      const h = p.cables.hooks[0];
      if (h.attached) {
        const d = h.anchor.distanceTo(new Vector3(p.position.x, p.position.y + 1, p.position.z));
        minD = Math.min(minD, d);
        if (reach === null && d < 3) reach = t;
      }
    }
    return { reach, minD, gas: p.cables.gas, attached: p.cables.hooks[0].attached };
  };
  const a = run(['KeyQ']);
  check('gancho puxa até o ponto', a.attached && a.minD < 2.5, `distânciaMín=${a.minD.toFixed(2)} m chegouEm=${a.reach?.toFixed(2)} s`);
  const b = run(['KeyQ', 'Space']);
  check('gás chega mais rápido e gasta o tanque', b.reach !== null && a.reach !== null && b.reach < a.reach && b.gas < 1, `${a.reach?.toFixed(2)} s → ${b.reach?.toFixed(2)} s, gás=${(b.gas * 100).toFixed(0)}%`);
}

// 13. Shift alterna corrida ninja: bem mais rápida, gasta stamina e desliga sozinha
colliders = [];
{
  const n = new Player();
  sim(n, input(['KeyW']), 2);
  const k = new Player();
  let st1 = 1, offAt = null;
  sim(k, input(['KeyW'], ['ShiftLeft']), 9, (t) => {
    if (Math.abs(t - 2) < 0.01) st1 = k.state.stamina;
    if (offAt === null && t > 0.2 && !k.state.ninja) offAt = t;
  });
  const k2 = new Player();
  sim(k2, input(['KeyW'], ['ShiftLeft']), 2);
  check('corrida ninja bem mais rápida que a normal', k2.position.z > n.position.z * 2, `normal ${n.position.z.toFixed(1)} m · ninja ${k2.position.z.toFixed(1)} m em 2 s`);
  check('corrida ninja gasta stamina e volta ao normal', st1 < 0.8 && offAt !== null && offAt > 4, `stamina em 2 s=${(st1 * 100).toFixed(0)}% · desligou em ${offAt?.toFixed(1)} s`);
  const t2 = new Player();
  let toggled = 0;
  sim(t2, input(['KeyW']), 1.5, (t, i) => {
    if (!i.a && t > 0.3) { i.a = true; i.queue.push('ShiftLeft'); }
    if (!i.b && t > 0.9) { i.b = true; i.queue.push('ShiftLeft'); }
    if (t > 0.6 && t < 0.62 && t2.state.ninja) toggled++;
    if (t > 1.2 && !t2.state.ninja) toggled++;
  });
  check('Shift liga e desliga o modo (toggle)', toggled >= 2, `toggles ok=${toggled}`);
}

// 14. escalada: corre parede acima no modo ninja; direção livre (de lado e para baixo)
colliders = [makeObb(0, 6, 8, 2, 0, -1, 30, { kind: 'solid' })];
{
  const climb = (ninja) => {
    const p = new Player();
    p.position.set(0, 0, 3.5);
    let y0 = null;
    sim(p, input(['KeyW']), 2.0, (t, i) => {
      if (!i.f && t > 0.3) { i.f = true; i.queue.push('KeyT'); if (ninja) i.queue.push('ShiftLeft'); }
      if (p.state.crawl && y0 === null) y0 = { y: p.position.y, t };
    });
    return p.position.y - (y0?.y ?? 0);
  };
  const a = climb(false);
  const b = climb(true);
  check('escalada no modo ninja sobe bem mais rápido', b > a * 1.8, `normal ${a.toFixed(1)} m · ninja ${b.toFixed(1)} m`);
  // câmera encarando a parede (yaw = PI olha para +z): D vai para a direita da tela (-x)
  const p = new Player();
  p.position.set(0, 0, 3.5);
  const keys = ['KeyW'];
  let x0 = null, y1 = null;
  sim(p, input(keys), 2.4, (t, i) => {
    if (!i.f && t > 0.3) { i.f = true; i.queue.push('KeyT'); }
    if (t > 0.9 && keys[0] === 'KeyW') { keys[0] = 'KeyD'; x0 = p.position.x; }
    if (t > 1.6 && keys[0] === 'KeyD') { keys[0] = 'KeyS'; y1 = p.position.y; }
  });
  check('na parede anda de lado (relativo à câmera) e desce', x0 !== null && p.position.x < x0 - 1.5 && p.position.y < y1 - 1, `Δx=${(p.position.x - x0).toFixed(1)} Δy(desce)=${(p.position.y - y1).toFixed(1)}`);
}

// 15. corrida na parede não desgruda sozinha: sobe uma parede de 30 m sem limite de tempo
colliders = [makeObb(0, 6, 8, 2, 0, -1, 80, { kind: 'solid' })];
{
  const p = new Player();
  p.position.set(0, 0, 2);
  let onWall = 0, maxY = 0, still = null;
  const keys = ['KeyW'];
  sim(p, input(keys), 6, (t, i) => {
    if (!i.j && t > 0.2) { i.j = true; i.queue.push('Space'); }
    if (p.state.wallRun) onWall += 1 / 60;
    maxY = Math.max(maxY, p.position.y);
    if (t > 2.5 && t < 2.52) keys.length = 0; // solta tudo: fica parado grudado
    if (t > 3.5 && still === null) still = { y: p.position.y, wall: p.state.wallRun };
    if (t > 4) keys[0] = 'KeyW';
  });
  check('corrida na parede sem limite de tempo (sobe, para grudado, volta a subir)', onWall > 5 && still?.wall && maxY > 20, `naParede=${onWall.toFixed(1)} s alturaMáx=${maxY.toFixed(1)} paradoGrudado=${still?.wall}`);
}

// 16. super-humano: supera os recordes do reino animal
colliders = [];
{
  const a = new Player();
  const la = sim(a, input([], ['Space']), 2);
  check('pulo parado mais alto que o do puma (5.5 m)', la.maxY > 5.5, `${la.maxY.toFixed(1)} m`);
  const b = new Player();
  let vmax = 0;
  sim(b, input(['KeyW'], ['ShiftLeft']), 2, () => { vmax = Math.max(vmax, Math.hypot(b.velocity.x, b.velocity.z)); });
  check('corrida ninja mais rápida que o guepardo (~120 km/h)', vmax * 3.6 > 120, `${(vmax * 3.6).toFixed(0)} km/h`);
  const c = new Player();
  const z0 = c.position.z;
  let land = null;
  sim(c, input(['KeyW'], ['ShiftLeft']), 4, (t, i) => {
    if (!i.j && t > 1) { i.j = true; i.z = c.position.z; i.queue.push('Space'); }
    if (i.j && land === null && t > 1.1 && c.onGround) land = c.position.z - i.z;
  });
  void z0;
  check('salto em distância maior que o do leopardo-das-neves (~15 m)', land > 15, `${land?.toFixed(1)} m`);
  // atravessar parede fina em alta velocidade não pode acontecer
  colliders = [makeObb(0, 30, 10, 0.2, 0, -1, 20, { kind: 'solid' })];
  const d = new Player();
  sim(d, input(['KeyW'], ['ShiftLeft']), 2);
  check('não atravessa parede fina a 150 km/h', d.position.z < 30, `z=${d.position.z.toFixed(2)}`);
  colliders = [];
}

if (fails) {
  console.error(`\n${fails} teste(s) falharam`);
  process.exit(1);
}
console.log('\n✓ física ok');
