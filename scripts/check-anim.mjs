// Testes de biomecânica da animação (sem navegador): confere as regras do estudo
// "Biomecânica da caminhada, corrida e pulo" no esqueleto animado.
//   - braço acompanha a perna do lado oposto; tórax gira contra a pelve; cabeça estável
//   - flexão máxima do joelho no balanço por velocidade
//   - centro de massa: alto no apoio médio andando, baixo no apoio médio correndo
//   - pouso do pulo alto com absorção (joelho dobra); juntas sempre dentro dos limites
import { Vector3 } from 'three';
import { Player } from '../src/player/player.js';
import { Physics } from '../src/player/physics.js';
import { gaitParams } from '../src/player/gait.js';

const world = { getGroundHeight: () => 0, groundGradient: () => ({ x: 0, z: 0 }) };
const phys = new Physics(world, { collidersNear: (x, z, r, out) => ((out.length = 0), out) });
const cam = { yaw: Math.PI, pitch: 0.2, lookDir: (o) => o.set(0, -0.2, 1).normalize() };
const DT = 1 / 120;
let fails = 0;
const check = (name, ok, info) => {
  console.log(`${ok ? '✓' : '✗'} ${name}`, info ?? '');
  if (!ok) fails++;
};

function sim(sp) {
  const pl = new Player();
  const st = { t: 0, z: 0, y: 0, vy: 0, sp, landedAt: undefined };
  const step = (air = false) => {
    Object.assign(pl.state, { slide: false, roll: 0, glide: false, latch: false, crawl: false, wallRun: false, bullet: 0, flip: 0 });
    st.z += st.sp * DT;
    if (air && st.landedAt === undefined) {
      st.vy -= 26 * DT;
      st.y += st.vy * DT;
      if (st.y <= 0) {
        pl.state.impact = -st.vy;
        st.landedAt = st.t;
        st.y = 0;
        st.vy = 0;
      }
    }
    pl.state.landed = st.landedAt !== undefined ? Math.max(0, 0.25 - (st.t - st.landedAt)) : 0;
    pl.position.set(0, st.y, st.z);
    pl.velocity.set(0, st.y > 0 ? st.vy : 0, st.sp);
    pl.onGround = st.y <= 0;
    pl.surface = 'terrain';
    phys.gather(0, st.z, 4);
    pl.animator.update(DT, phys, cam);
    st.t += DT;
  };
  return { pl, st, step };
}

const _a = new Vector3();
const _b = new Vector3();
const _q = { x: 0, y: 0, z: 0, w: 1 };
const fwdZ = (from, to) => to.getWorldPosition(_b).sub(from.getWorldPosition(_a)).normalize().z;
const angle = (a0, a1, b0, b1) => {
  const u = a1.getWorldPosition(new Vector3()).sub(a0.getWorldPosition(new Vector3())).normalize();
  const v = b1.getWorldPosition(new Vector3()).sub(b0.getWorldPosition(new Vector3())).normalize();
  return (Math.acos(Math.min(1, Math.max(-1, u.dot(v)))) * 180) / Math.PI;
};
const yawOf = (o) => {
  const v = new Vector3(0, 0, 1).applyQuaternion(o.getWorldQuaternion(new (o.quaternion.constructor)()));
  return (Math.atan2(v.x, v.z) * 180) / Math.PI;
};
const pitchOf = (o) => {
  const v = new Vector3(0, 0, 1).applyQuaternion(o.getWorldQuaternion(new (o.quaternion.constructor)()));
  return (Math.asin(Math.max(-1, Math.min(1, v.y))) * 180) / Math.PI;
};
const corr = (x, y) => {
  const n = x.length;
  const mx = x.reduce((s, v) => s + v, 0) / n;
  const my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy + 1e-12);
};
void _q;

for (const [name, sp, knee] of [['caminhada 1,5 m/s', 1.5, [45, 80]], ['trote 3,5 m/s', 3.5, [85, 130]], ['sprint 16 m/s', 16, [105, 145]], ['ninja 42 m/s', 42, [105, 145]]]) {
  const { pl, step } = sim(sp);
  for (let i = 0; i < 240; i++) step();
  const r = pl.rig;
  const [L0] = r.legs;
  const [A0, A1] = r.arms;
  const leg = [], armOpp = [], armSame = [], pel = [], tho = [], head = [], headP = [], hipY = [], ph = [];
  let kneeMax = 0, viol = 0;
  const { T } = gaitParams(sp);
  const n = Math.ceil((2 * T) / DT);
  for (let i = 0; i < n; i++) {
    step();
    leg.push(fwdZ(L0.thigh, L0.shin));
    armOpp.push(fwdZ(A1.upper, A1.fore));
    armSame.push(fwdZ(A0.upper, A0.fore));
    pel.push(yawOf(r.hips));
    tho.push(yawOf(r.chest));
    head.push(yawOf(r.head));
    headP.push(pitchOf(r.head));
    hipY.push(r.hips.getWorldPosition(_a).y);
    ph.push(pl.animator.phase);
    kneeMax = Math.max(kneeMax, angle(L0.thigh, L0.shin, L0.shin, L0.foot));
    viol = Math.max(viol, r.limitViolation());
  }
  const range = (a) => Math.max(...a) - Math.min(...a);
  // o braço está no extremo à frente quando o pé do lado oposto pousa (fase 0 da perna 0)
  const iMax = armOpp.indexOf(Math.max(...armOpp));
  const du = Math.abs(((ph[iMax] + 0.5) % 1) - 0.5);
  check(`${name}: braço à frente quando o pé oposto pousa, em oposição ao outro braço`, du < 0.12 && corr(armOpp, armSame) < -0.9, `braço no extremo a ${(du * 100).toFixed(0)}% do contato · corr entre braços=${corr(armOpp, armSame).toFixed(2)}`);
  void leg;
  check(`${name}: tórax gira contra a pelve`, corr(pel, tho) < -0.5, `corr=${corr(pel, tho).toFixed(2)} pelve ±${(range(pel) / 2).toFixed(1)}° tórax ±${(range(tho) / 2).toFixed(1)}°`);
  check(`${name}: cabeça estável`, range(head) < 6 && range(headP) < 6, `giro ${range(head).toFixed(1)}° inclinação ${range(headP).toFixed(1)}°`);
  check(`${name}: joelho no balanço entre ${knee[0]}° e ${knee[1]}°`, kneeMax >= knee[0] && kneeMax <= knee[1], `máx=${kneeMax.toFixed(0)}°`);
  // centro de massa: média da altura do quadril perto do apoio médio x perto do contato/voo
  const { duty } = gaitParams(sp);
  const near = (u0) => {
    const v = hipY.filter((_, i) => Math.abs(((ph[i] - u0 + 1.5) % 1) - 0.5) < 0.04 || Math.abs(((ph[i] - u0 - 0.5 + 1.5) % 1) - 0.5) < 0.04);
    return v.reduce((s, x) => s + x, 0) / Math.max(1, v.length);
  };
  if (sp < 2) check(`${name}: corpo mais alto no apoio médio (pêndulo invertido)`, near(0.3) > near(0.05), `apoio médio ${near(0.3).toFixed(3)} m · contato ${near(0.05).toFixed(3)} m`);
  else check(`${name}: corpo mais baixo no apoio médio (mola)`, near(duty / 2) < near(duty / 2 + 0.25), `apoio médio ${near(duty / 2).toFixed(3)} m · voo ${near(duty / 2 + 0.25).toFixed(3)} m`);
  check(`${name}: juntas dentro dos limites`, viol < 1e-4, `violação=${viol.toFixed(4)} rad`);
}

// pulo parado de ~7 m: decola com braços para cima e pernas estendidas, pousa absorvendo
{
  const { pl, st, step } = sim(0);
  for (let i = 0; i < 120; i++) step();
  st.vy = 19.5;
  st.y = 0.01;
  st.t = 0;
  const r = pl.rig;
  const L0 = r.legs[0];
  let armUp = -1, kneeTake = 180, kneeLand = 0, viol = 0;
  while (st.t < 2.2) {
    step(true);
    if (st.t < 0.1) {
      armUp = Math.max(armUp, -fwdZ(r.arms[0].fore, r.arms[0].upper) * 0 + r.arms[0].fore.getWorldPosition(_a).y - r.arms[0].upper.getWorldPosition(_b).y);
      kneeTake = Math.min(kneeTake, angle(L0.thigh, L0.shin, L0.shin, L0.foot));
    }
    if (st.landedAt !== undefined && st.t - st.landedAt < 0.3) kneeLand = Math.max(kneeLand, angle(L0.thigh, L0.shin, L0.shin, L0.foot));
    viol = Math.max(viol, r.limitViolation());
  }
  check('pulo: decolagem com braços acima do ombro e joelho estendido', armUp > 0.1 && kneeTake < 15, `cotovelo ${armUp.toFixed(2)} m acima do ombro · joelho ${kneeTake.toFixed(0)}°`);
  check('pulo: pouso de ~7 m dobra o joelho para absorver', kneeLand > 60, `joelho máx=${kneeLand.toFixed(0)}°`);
  check('pulo: juntas dentro dos limites', viol < 1e-4, `violação=${viol.toFixed(4)} rad`);
}

console.log(fails ? `\n${fails} teste(s) falharam` : '\nTodos os testes de biomecânica passaram.');
process.exit(fails ? 1 : 0);
