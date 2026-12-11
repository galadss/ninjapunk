// Curvas de referência da marcha humana (estudo "Biomecânica da caminhada, corrida e pulo").
// Ângulos em graus. Cada passada é dividida em apoio (pé no chão) e balanço (pé no ar), cada um
// normalizado em [0,1], para que o contato e a saída do pé caiam sempre nos instantes reais do
// ciclo, qualquer que seja a fração de apoio (que encolhe com a velocidade).
//   hip: flexão do quadril (+ = coxa à frente), relativa à pelve
//   knee: flexão do joelho
//   ankle: dorsiflexão (+ = ponta sobe)
//   pitch: inclinação do pé em relação ao chão no apoio (+ = ponta para cima, gira no calcanhar;
//          − = calcanhar para cima, gira na base dos dedos)
// A velocidade é sobre-humana; só a forma do movimento é humana. Acima de 9 m/s vale o sprint.

const D2R = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;

export const GAITS = {
  walk: {
    tilt: 10, // anteversão da pelve
    stance: {
      hip: [30, 27, 18, 8, 0, -8, 0],
      knee: [3, 18, 12, 5, 5, 12, 40],
      pitch: [18, 0, 0, 0, -8, -25, -50],
    },
    swing: {
      hip: [0, 8, 15, 21, 26, 29, 30, 30, 30],
      knee: [40, 52, 60, 56, 45, 32, 15, 7, 3],
      ankle: [-15, -11, -8, -5, -2, -1, 0, 0, 0],
    },
    pelvis: { yaw: 5, roll: 5, rollAt: 0.1, shift: 0.025, bob: 0.022 },
    thorax: { yaw: 4 },
    lean: 3,
    arm: { mid: -2, amp: 17, elbowMid: 30, elbowAmp: 10, abd: 8, lag: 0.05 },
    lateral: 0.11,
    crouch: 0.02,
  },
  jog: {
    tilt: 12,
    stance: {
      hip: [40, 33, 26, 18, 8, -2, -10],
      knee: [20, 33, 40, 36, 30, 24, 20],
      pitch: [10, 0, 0, 0, -10, -30, -50],
    },
    swing: {
      hip: [-10, -4, 8, 25, 42, 54, 58, 50, 40],
      knee: [20, 45, 75, 98, 105, 92, 65, 35, 20],
      ankle: [-22, -15, -8, 0, 5, 5, 5, 5, 5],
    },
    pelvis: { yaw: 5, roll: 6, rollAt: 0.07, shift: 0.01, bob: 0.035 },
    thorax: { yaw: 8 },
    lean: 6,
    arm: { mid: -5, amp: 35, elbowMid: 92, elbowAmp: 5, abd: 10, lag: 0.02 },
    lateral: 0.085,
    crouch: 0.05,
  },
  sprint: {
    tilt: 18,
    stance: {
      hip: [50, 42, 32, 20, 8, -2, -10],
      knee: [25, 35, 40, 34, 26, 18, 15],
      pitch: [-10, -5, -3, -5, -15, -35, -55],
    },
    swing: {
      hip: [-10, 0, 18, 40, 62, 78, 80, 66, 50],
      knee: [15, 60, 100, 125, 120, 95, 70, 40, 25],
      ankle: [-25, -15, -5, 5, 5, 5, 5, 0, -10],
    },
    pelvis: { yaw: 8, roll: 8, rollAt: 0.05, shift: 0.004, bob: 0.045 },
    thorax: { yaw: 13 },
    lean: 12,
    arm: { mid: 7, amp: 62, elbowMid: 80, elbowAmp: 30, abd: 8, lag: 0.0 },
    lateral: 0.065,
    crouch: 0.07,
  },
};

// amostra uma curva (spline Catmull-Rom não periódica) em t ∈ [0,1]
export function sample(arr, t) {
  const n = arr.length - 1;
  const x = clamp(t, 0, 1) * n;
  const i = Math.min(n - 1, Math.floor(x));
  const f = x - i;
  const p0 = arr[Math.max(0, i - 1)];
  const p1 = arr[i];
  const p2 = arr[i + 1];
  const p3 = arr[Math.min(n, i + 2)];
  const f2 = f * f;
  const f3 = f2 * f;
  return 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 + (-p0 + 3 * p1 - 3 * p2 + p3) * f3);
}

// pesos de mistura por velocidade (m/s): caminhada -> trote em ~2 m/s, trote -> sprint de 4 a 10 m/s
export function gaitWeights(sp) {
  const run = clamp((sp - 1.8) / 0.6, 0, 1);
  const sprint = clamp((sp - 4) / 6, 0, 1);
  return { walk: 1 - run, jog: run * (1 - sprint), sprint: run * sprint, run };
}

// cadência (passos por minuto): humana até ~9 m/s, depois sobe até um teto de ~6 passos/s
const CAD = [[0, 96], [1.4, 110], [2, 126], [2.4, 156], [4, 170], [9, 240], [17, 300], [30, 350], [45, 360]];
export function cadence(sp) {
  if (sp <= CAD[0][0]) return CAD[0][1];
  for (let i = 1; i < CAD.length; i++) {
    if (sp <= CAD[i][0]) {
      const [x0, y0] = CAD[i - 1];
      const [x1, y1] = CAD[i];
      return lerp(y0, y1, (sp - x0) / (x1 - x0));
    }
  }
  return CAD[CAD.length - 1][1];
}

// período da passada (s, dois passos), fração de apoio e comprimento do contato (m).
// O contato fica limitado pelo alcance da perna e encurta em ladeiras.
export function gaitParams(sp, grade = 0) {
  const T = 120 / cadence(sp);
  const D = 0.8 / (1 + 2.5 * Math.abs(grade));
  const duty = clamp(D / Math.max(sp * T, 1e-3), 0.02, 0.62);
  return { T, duty, D };
}

// mistura escalar de um campo das três marchas
export function mix(w, get) {
  return get(GAITS.walk) * w.walk + get(GAITS.jog) * w.jog + get(GAITS.sprint) * w.sprint;
}

// ângulos da perna na fase u (0 = contato) com fração de apoio duty
const _out = { hip: 0, knee: 0, ankle: 0, pitch: 0, stance: true, s: 0 };
export function legAngles(w, u, duty) {
  const st = u < duty;
  const t = st ? u / duty : (u - duty) / (1 - duty);
  const f = (g) => {
    const c = st ? g.stance : g.swing;
    return [sample(c.hip, t), sample(c.knee, t), st ? 0 : sample(c.ankle, t), st ? sample(c.pitch, t) : 0];
  };
  let h = 0, k = 0, a = 0, p = 0;
  for (const key of ['walk', 'jog', 'sprint']) {
    const wk = w[key];
    if (wk < 1e-4) continue;
    const [hh, kk, aa, pp] = f(GAITS[key]);
    h += hh * wk;
    k += kk * wk;
    a += aa * wk;
    p += pp * wk;
  }
  _out.hip = h;
  _out.knee = k;
  _out.ankle = a;
  _out.pitch = p;
  _out.stance = st;
  _out.s = t;
  return _out;
}

// posição do tornozelo em relação ao quadril no plano sagital (z à frente, y para cima), dada a
// flexão do quadril relativa à vertical (thigh) e do joelho, em graus
export function legFK(thighDeg, kneeDeg, L1, L2, out) {
  const a = thighDeg * D2R;
  const b = (thighDeg - kneeDeg) * D2R;
  out.z = L1 * Math.sin(a) + L2 * Math.sin(b);
  out.y = -(L1 * Math.cos(a) + L2 * Math.cos(b));
  return out;
}

export { D2R };
