// Receitas de síntese: cada função devolve uma receita (E, out, t) => duração, tocada pelo motor
// (engine.play). E = AudioEngine (ctx + ruídos prontos), out = nó de saída da voz, t = início.
// Nada aqui baixa arquivo: os sons nascem de osciladores, ruído e filtros.

const rnd = (a, b) => a + Math.random() * (b - a);
const vary = (x, k = 0.06) => x * (1 + (Math.random() * 2 - 1) * k);

// ---------- primitivas ----------
function gain(E, to, v = 0) {
  const g = E.ctx.createGain();
  g.gain.value = v;
  g.connect(to);
  return g;
}
// envelope: sobe linear em a, cai exponencial até quase zero em d
function env(p, t, a, peak, d, from = 0.0001) {
  p.setValueAtTime(from, t);
  p.linearRampToValueAtTime(peak, t + Math.max(0.001, a));
  p.exponentialRampToValueAtTime(0.0001, t + a + Math.max(0.005, d));
}
function osc(E, type, f, to, t, dur) {
  const o = E.ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  o.connect(to);
  o.start(t);
  o.stop(t + dur + 0.05);
  return o;
}
function noise(E, kind, to, t, dur, rate = 1) {
  const s = E.ctx.createBufferSource();
  s.buffer = E[kind] ?? E.white;
  s.loop = true;
  s.playbackRate.value = rate;
  s.connect(to);
  const off = Math.random() * (s.buffer.duration - 0.1);
  s.start(t, off);
  s.stop(t + dur + 0.05);
  return s;
}
function filt(E, type, f, q, to) {
  const b = E.ctx.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.Q.value = q;
  b.connect(to);
  return b;
}
// golpe de ruído filtrado
function burst(E, out, t, { kind = 'white', type = 'bandpass', f = 1000, f2 = null, q = 1, a = 0.002, d = 0.1, v = 0.5, rate = 1 }) {
  const g = gain(E, out);
  env(g.gain, t, a, v, d);
  const b = filt(E, type, f, q, g);
  if (f2) b.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + a + d);
  noise(E, kind, b, t, a + d, rate);
  return a + d;
}
// tom com queda (ou subida) de frequência
function tone(E, out, t, { type = 'sine', f = 440, f2 = null, a = 0.002, d = 0.2, v = 0.4, curve = 'exp', detune = 0 }) {
  const g = gain(E, out);
  env(g.gain, t, a, v, d);
  const o = osc(E, type, f, g, t, a + d);
  if (detune) o.detune.value = detune;
  if (f2) {
    if (curve === 'exp') o.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t + a + d);
    else o.frequency.linearRampToValueAtTime(f2, t + a + d);
  }
  return a + d;
}
// sino/metal: parciais inarmônicos
function bell(E, out, t, f, d, v, ratios = [1, 2.76, 5.4, 8.93]) {
  ratios.forEach((r, i) => tone(E, out, t, { f: f * r, d: d / (1 + i * 0.7), v: v / (1 + i * 0.9) }));
  return d;
}
// síntese FM curta (vozes de robô, zaps)
function fm(E, out, t, { f = 300, f2 = null, ratio = 2, index = 200, d = 0.2, v = 0.3, a = 0.005, type = 'sine' }) {
  const g = gain(E, out);
  env(g.gain, t, a, v, d);
  const car = osc(E, type, f, g, t, a + d);
  const mod = osc(E, 'sine', f * ratio, gain(E, car.frequency, index), t, a + d);
  if (f2) {
    car.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t + a + d);
    mod.frequency.exponentialRampToValueAtTime(Math.max(1, f2 * ratio), t + a + d);
  }
  return a + d;
}
function whoosh(E, out, t, { f = 600, f2 = 2400, d = 0.25, v = 0.35, q = 1.2, kind = 'pink' }) {
  const g = gain(E, out);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(v, t + d * 0.45);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  const b = filt(E, 'bandpass', f, q, g);
  b.frequency.exponentialRampToValueAtTime(f2, t + d * 0.5);
  b.frequency.exponentialRampToValueAtTime(f, t + d);
  noise(E, kind, b, t, d);
  return d;
}
function sparks(E, out, t, n = 6, span = 0.4, v = 0.25) {
  for (let i = 0; i < n; i++) burst(E, out, t + Math.random() * span, { type: 'highpass', f: rnd(3000, 7000), d: rnd(0.008, 0.03), v: v * rnd(0.4, 1) });
  return span + 0.05;
}

// ---------- movimento ----------
export const R = {
  // passo: corpo (leve/médio/pesado) e superfície (asfalto molhado, telhado, rampa, parede)
  step({ bulk = 1, surface = 'terrain', speed = 5, wall = false }) {
    return (E, out, t) => {
      const heavy = Math.max(0, bulk - 1);
      const run = Math.min(1, speed / 20);
      const v = (0.18 + run * 0.18) * 0.5;
      const metal = surface === 'roof' || wall;
      tone(E, out, t, { f: vary(95 - heavy * 35), f2: 45, d: 0.07 + heavy * 0.06, v: v * (0.8 + heavy) });
      burst(E, out, t, { f: vary(metal ? 2400 : 1400), q: metal ? 3 : 0.9, d: vary(0.035), v: v * 0.9 });
      if (metal) tone(E, out, t, { type: 'triangle', f: vary(1700 + 300 / bulk, 0.1), d: 0.05, v: v * 0.25 });
      // chão molhado: respingo
      if (surface === 'terrain' || surface === 'ramp') burst(E, out, t + 0.012, { type: 'highpass', f: vary(4500), d: 0.06, v: v * 0.45 });
      // servo do joelho em quem é pesado
      if (heavy > 0.2) tone(E, out, t, { type: 'sawtooth', f: 180, f2: 120, d: 0.06, v: 0.03 });
      return 0.15;
    };
  },
  jump: () => (E, out, t) => {
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 500, f2: 1800, d: 0.12, v: 0.6 });
    tone(E, out, t, { f: 110, f2: 60, d: 0.08, v: 0.25 });
    tone(E, out, t, { type: 'square', f: 300, f2: 620, d: 0.06, v: 0.05 });
    return 0.15;
  },
  airJump: () => (E, out, t) => {
    // propulsor das costas
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 300, f2: 2500, q: 2, a: 0.01, d: 0.22, v: 1.0 });
    tone(E, out, t, { type: 'sawtooth', f: 90, f2: 160, d: 0.18, v: 0.12 });
    return 0.25;
  },
  bullet: () => (E, out, t) => {
    whoosh(E, out, t, { f: 300, f2: 3000, d: 0.5, v: 1.0 });
    tone(E, out, t, { type: 'sawtooth', f: 70, f2: 220, d: 0.4, v: 0.12 });
    return 0.5;
  },
  land(impact) {
    return (E, out, t) => {
      const k = Math.min(1, impact / 30);
      tone(E, out, t, { f: 85 - k * 30, f2: 30, d: 0.12 + k * 0.35, v: 0.35 + k * 0.5 });
      burst(E, out, t, { kind: 'brown', type: 'lowpass', f: 900 + k * 1200, d: 0.08 + k * 0.3, v: 0.4 + k * 0.4 });
      burst(E, out, t + 0.01, { type: 'bandpass', f: 2500, q: 0.8, d: 0.05 + k * 0.08, v: 0.2 + k * 0.2 });
      if (k > 0.5) sparks(E, out, t + 0.02, 5, 0.25, 0.12); // rachadura e cascalho
      return 0.2 + k * 0.4;
    };
  },
  roll: () => (E, out, t) => {
    burst(E, out, t, { kind: 'brown', type: 'lowpass', f: 700, d: 0.45, a: 0.04, v: 0.35 });
    burst(E, out, t + 0.15, { type: 'bandpass', f: 1800, d: 0.08, v: 0.15 });
    return 0.5;
  },
  slide: () => (E, out, t) => {
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 2200, f2: 900, q: 0.7, a: 0.03, d: 0.7, v: 0.7 });
    return 0.75;
  },
  wallrun: () => (E, out, t) => {
    burst(E, out, t, { type: 'bandpass', f: 3200, q: 2.5, d: 0.08, v: 0.25 });
    tone(E, out, t, { type: 'triangle', f: 1300, f2: 900, d: 0.12, v: 0.06 });
    whoosh(E, out, t, { f: 500, f2: 1500, d: 0.35, v: 0.18 });
    return 0.4;
  },
  grab: () => (E, out, t) => {
    burst(E, out, t, { type: 'bandpass', f: 1900, q: 3, d: 0.05, v: 0.3 });
    tone(E, out, t, { type: 'triangle', f: 900, d: 0.06, v: 0.08 });
    return 0.1;
  },
  climbTop: () => (E, out, t) => {
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 800, f2: 1600, d: 0.12, v: 0.2 });
    return 0.15;
  },
  // gancho: disparo pneumático + cabo correndo + "tchak" ao prender
  hook: (attach = true) => (E, out, t) => {
    burst(E, out, t, { kind: 'white', type: 'highpass', f: 2500, d: 0.06, v: 0.35 });
    whoosh(E, out, t, { f: 1500, f2: 5000, d: 0.16, v: 0.15, kind: 'white' });
    if (attach) {
      const t2 = t + 0.09;
      bell(E, out, t2, 780, 0.14, 0.25, [1, 2.3, 3.9]);
      burst(E, out, t2, { type: 'bandpass', f: 3000, q: 2, d: 0.04, v: 0.4 });
      // cabo esticando: tom que sobe
      tone(E, out, t2 + 0.02, { type: 'sawtooth', f: 160, f2: 420, d: 0.25, v: 0.04 });
    }
    return 0.4;
  },
  hookMiss: () => (E, out, t) => {
    tone(E, out, t, { type: 'square', f: 220, f2: 140, d: 0.12, v: 0.06 });
    return 0.15;
  },
  release: () => (E, out, t) => {
    burst(E, out, t, { type: 'bandpass', f: 2600, q: 2, d: 0.03, v: 0.2 });
    whoosh(E, out, t + 0.02, { f: 700, f2: 2200, d: 0.3, v: 0.6 });
    return 0.35;
  },
  dodge: () => (E, out, t) => {
    whoosh(E, out, t, { f: 900, f2: 4000, d: 0.2, v: 0.45, kind: 'white', q: 1.5 });
    tone(E, out, t, { type: 'sine', f: 500, f2: 1400, d: 0.1, v: 0.05 });
    return 0.22;
  },
  ninja: (on) => (E, out, t) => {
    // ventoinhas e servos acelerando (ou desacelerando)
    tone(E, out, t, { type: 'sawtooth', f: on ? 120 : 520, f2: on ? 520 : 110, d: 0.45, v: 0.06 });
    tone(E, out, t, { type: 'square', f: on ? 880 : 1320, d: 0.05, v: 0.04 });
    if (on) tone(E, out, t + 0.07, { type: 'square', f: 1320, d: 0.06, v: 0.04 });
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: on ? 600 : 2000, f2: on ? 2400 : 500, q: 3, d: 0.45, v: 0.35 });
    return 0.5;
  },
  noStamina: () => (E, out, t) => {
    tone(E, out, t, { type: 'square', f: 600, f2: 300, d: 0.18, v: 0.05 });
    burst(E, out, t, { type: 'highpass', f: 3000, a: 0.05, d: 0.4, v: 0.12 });
    return 0.45;
  },
  glide: () => (E, out, t) => {
    whoosh(E, out, t, { f: 300, f2: 900, d: 0.6, v: 0.5 });
    return 0.6;
  },

  // ---------- armas brancas ----------
  swing({ kind = 'blade', heavy = false, id = '' }) {
    return (E, out, t) => {
      const H = heavy ? 1.6 : 1;
      const P = {
        blade: { f: 900, f2: 4200, d: 0.16, v: 0.4, hum: 1 },
        dual: { f: 1200, f2: 5000, d: 0.11, v: 0.32, hum: 0 },
        great: { f: 350, f2: 1800, d: 0.3, v: 0.5, hum: 1 },
        staff: { f: 300, f2: 1200, d: 0.22, v: 0.4, hum: 0 },
        chain: { f: 700, f2: 2600, d: 0.25, v: 0.35, hum: 0, rattle: 1 },
        claw: { f: 1400, f2: 5200, d: 0.09, v: 0.3, hum: 0, triple: 1 },
        spear: { f: 600, f2: 3600, d: 0.12, v: 0.42, hum: 0 },
        fan: { f: 1800, f2: 6000, d: 0.14, v: 0.3, hum: 0 },
      }[kind] ?? { f: 900, f2: 4000, d: 0.16, v: 0.4 };
      const n = P.triple ? 3 : 1;
      for (let i = 0; i < n; i++) whoosh(E, out, t + i * 0.05, { f: vary(P.f / (heavy ? 1.4 : 1)), f2: vary(P.f2 / (heavy ? 1.3 : 1)), d: P.d * H, v: P.v * (heavy ? 1.2 : 1), q: 1.6, kind: 'white' });
      if (P.hum || id === 'katana' || id === 'nodachi') {
        // lâmina de plasma zumbindo durante o arco
        tone(E, out, t, { type: 'sawtooth', f: heavy ? 110 : 160, f2: heavy ? 70 : 240, a: P.d * 0.3, d: P.d * H, v: 0.05 });
      }
      if (P.rattle) for (let i = 0; i < 5; i++) bell(E, out, t + i * 0.035, rnd(2200, 3400), 0.05, 0.05, [1, 1.7]);
      if (id === 'tonfa') fm(E, out, t + 0.05, { f: 120, ratio: 3.1, index: 400, d: 0.1, v: 0.08, type: 'square' });
      if (id === 'hammer' && heavy) tone(E, out, t, { type: 'sine', f: 60, f2: 40, a: 0.1, d: 0.35, v: 0.15 });
      return P.d * H + 0.15;
    };
  },
  // golpe acertando um robô
  hit({ kind = 'melee', heavy = false, crit = false, head = false, blunt = false }) {
    return (E, out, t) => {
      const big = heavy ? 1.4 : 1;
      if (kind === 'melee') {
        burst(E, out, t, { type: 'bandpass', f: blunt ? 900 : 2600, q: 1.2, d: 0.08 * big, v: 0.55 });
        tone(E, out, t, { f: blunt ? 120 : 200, f2: 60, d: 0.12 * big, v: 0.4 });
        bell(E, out, t, blunt ? 420 : 1250, 0.18 * big, 0.14);
      } else {
        burst(E, out, t, { type: 'bandpass', f: 3200, q: 1.5, d: 0.05, v: 0.35 });
        bell(E, out, t, rnd(1500, 2100), 0.1, 0.1);
      }
      if (crit) bell(E, out, t + 0.01, 2600, 0.3, 0.12, [1, 2.4, 4.1]);
      if (head) bell(E, out, t + 0.02, 1760, 0.5, 0.16, [1, 2.0, 3.0]);
      return 0.5;
    };
  },
  block: () => (E, out, t) => {
    tone(E, out, t, { f: 140, f2: 80, d: 0.15, v: 0.35 });
    fm(E, out, t, { f: 400, ratio: 1.41, index: 600, d: 0.18, v: 0.12 });
    burst(E, out, t, { type: 'bandpass', f: 1500, q: 1, d: 0.12, v: 0.3 });
    return 0.3;
  },
  parry: () => (E, out, t) => {
    // KIIN: sino cristalino com cauda longa
    bell(E, out, t, 2093, 1.1, 0.35, [1, 1.5, 2.76, 4.07]);
    burst(E, out, t, { type: 'highpass', f: 5000, d: 0.05, v: 0.4 });
    whoosh(E, out, t - 0.0, { f: 3000, f2: 8000, d: 0.15, v: 0.15, kind: 'white' });
    return 1.2;
  },
  shieldUp: () => (E, out, t) => {
    tone(E, out, t, { type: 'sine', f: 220, f2: 440, d: 0.18, v: 0.12 });
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 1200, f2: 3000, q: 4, d: 0.18, v: 0.1 });
    return 0.2;
  },
  shieldBreak: () => (E, out, t) => {
    burst(E, out, t, { type: 'highpass', f: 2500, d: 0.5, v: 0.45 });
    for (let i = 0; i < 7; i++) bell(E, out, t + i * 0.025, rnd(1800, 5200), 0.25, 0.06, [1, 2.2]);
    tone(E, out, t, { type: 'sawtooth', f: 600, f2: 80, d: 0.4, v: 0.08 });
    return 0.6;
  },
  partBroken: () => (E, out, t) => {
    // KRAK: estalo + curto-circuito + servo morrendo
    burst(E, out, t, { type: 'bandpass', f: 1800, q: 0.7, d: 0.12, v: 0.7 });
    tone(E, out, t, { f: 160, f2: 40, d: 0.25, v: 0.5 });
    sparks(E, out, t + 0.03, 10, 0.5, 0.25);
    tone(E, out, t + 0.05, { type: 'sawtooth', f: 900, f2: 70, d: 0.6, v: 0.07 });
    fm(E, out, t + 0.1, { f: 60, ratio: 7.3, index: 800, d: 0.3, v: 0.1, type: 'square' });
    return 0.8;
  },

  // ---------- armas de fogo ----------
  shot(id, mult = 1) {
    return (E, out, t) => SHOT[id]?.(E, out, t, mult) ?? SHOT.pulse(E, out, t, mult);
  },
  dry: () => (E, out, t) => {
    burst(E, out, t, { type: 'bandpass', f: 3500, q: 4, d: 0.025, v: 0.3 });
    return 0.05;
  },
  // recarga física: tira o pente, põe, puxa o ferrolho (tempos relativos à duração da recarga)
  reload({ kind = 'mag', dur = 1.5, large = false }) {
    return (E, out, t) => {
      const click = (at, f, v = 0.35) => {
        burst(E, out, t + at, { type: 'bandpass', f, q: 3, d: 0.03, v });
        tone(E, out, t + at, { type: 'triangle', f: f / 3, d: 0.04, v: v * 0.2 });
      };
      if (kind === 'vent') {
        // energia: vapor saindo e célula trocada
        burst(E, out, t, { type: 'highpass', f: 2000, a: 0.05, d: Math.min(1.4, dur * 0.7), v: 0.35 });
        tone(E, out, t, { type: 'sine', f: 900, f2: 300, d: Math.min(1, dur * 0.5), v: 0.05 });
        click(dur * 0.55, 1600);
        tone(E, out, t + dur * 0.9, { type: 'square', f: 660, d: 0.05, v: 0.05 });
        tone(E, out, t + dur * 0.9 + 0.07, { type: 'square', f: 990, d: 0.07, v: 0.05 });
        return dur + 0.1;
      }
      if (kind === 'per') {
        click(0.05, 2200, 0.3);
        return 0.15;
      }
      click(0.05, large ? 1300 : 1900);
      click(dur * 0.55, large ? 1100 : 1600, 0.45);
      click(dur * 0.85, large ? 900 : 1400, 0.4);
      burst(E, out, t + dur * 0.85, { kind: 'pink', type: 'bandpass', f: 2500, d: 0.08, v: 0.2 });
      return dur + 0.1;
    };
  },
  overheat: () => (E, out, t) => {
    burst(E, out, t, { type: 'highpass', f: 3000, a: 0.02, d: 0.8, v: 0.35 });
    for (let i = 0; i < 3; i++) tone(E, out, t + i * 0.12, { type: 'square', f: 1400, d: 0.06, v: 0.05 });
    return 0.9;
  },
  impact: ({ size = 0.1, energy = false }) => (E, out, t) => {
    burst(E, out, t, { type: 'bandpass', f: vary(energy ? 2200 : 1600, 0.2), q: 1, d: 0.05 + size * 0.2, v: 0.3 });
    if (Math.random() < 0.3 && !energy) tone(E, out, t, { type: 'sine', f: rnd(2000, 3500), f2: rnd(900, 1500), d: 0.15, v: 0.05 }); // ricochete
    if (energy) tone(E, out, t, { type: 'sine', f: 700, f2: 200, d: 0.08, v: 0.08 });
    return 0.2;
  },
  bounce: () => (E, out, t) => {
    tone(E, out, t, { type: 'sine', f: rnd(2400, 3200), f2: rnd(1100, 1500), d: 0.18, v: 0.12 });
    burst(E, out, t, { type: 'bandpass', f: 3000, q: 2, d: 0.03, v: 0.2 });
    return 0.2;
  },
  explode(r = 5) {
    return (E, out, t) => {
      const k = Math.min(1.4, r / 5);
      burst(E, out, t, { kind: 'brown', type: 'lowpass', f: 3000, f2: 120, a: 0.003, d: 1.2 * k, v: 1.0 });
      burst(E, out, t, { type: 'bandpass', f: 1800, q: 0.6, d: 0.15, v: 0.7 });
      tone(E, out, t, { f: 70, f2: 28, d: 0.9 * k, v: 0.8 });
      sparks(E, out, t + 0.1, 12, 1.0 * k, 0.12); // destroços
      return 1.4 * k;
    };
  },
  vortex: () => (E, out, t) => {
    tone(E, out, t, { type: 'sine', f: 50, f2: 180, a: 0.6, d: 0.3, v: 0.4, curve: 'lin' });
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 200, f2: 2500, q: 3, a: 0.7, d: 0.2, v: 0.4 });
    tone(E, out, t + 0.85, { f: 120, f2: 30, d: 0.5, v: 0.6 }); // implosão
    return 1.4;
  },
  tinnitus: () => (E, out, t) => {
    tone(E, out, t, { f: 3900, a: 0.05, d: 1.6, v: 0.025 });
    return 1.7;
  },

  // ---------- habilidades ----------
  ability(fx) {
    return (E, out, t) => (ABIL[fx.type] ?? ABIL.buff)(E, out, t, fx);
  },
  leapImpact: (r) => R.explode(Math.max(2, r * 0.6)),

  // ---------- jogador local: interface e corpo ----------
  hitMarker: (crit, kill) => (E, out, t) => {
    tone(E, out, t, { type: 'square', f: crit ? 2400 : 1800, d: 0.035, v: 0.07 });
    if (crit) tone(E, out, t + 0.03, { type: 'square', f: 3200, d: 0.05, v: 0.05 });
    if (kill) {
      bell(E, out, t + 0.02, 1046, 0.5, 0.18, [1, 2, 3]);
      bell(E, out, t + 0.12, 1568, 0.6, 0.15, [1, 2, 3]);
    }
    return kill ? 0.8 : 0.1;
  },
  hurt: (k) => (E, out, t) => {
    // pancada abafada + falha de sinal no visor
    tone(E, out, t, { f: 90, f2: 40, d: 0.2 + k * 0.2, v: 0.4 + k * 0.4 });
    burst(E, out, t, { kind: 'brown', type: 'lowpass', f: 500, d: 0.15, v: 0.4 });
    fm(E, out, t + 0.02, { f: 180, ratio: 5.3, index: 500, d: 0.08, v: 0.05 * (0.5 + k), type: 'square' });
    return 0.45;
  },
  death: () => (E, out, t) => {
    tone(E, out, t, { type: 'sawtooth', f: 440, f2: 40, d: 1.4, v: 0.12 });
    fm(E, out, t, { f: 300, f2: 30, ratio: 1.5, index: 300, d: 1.2, v: 0.12 });
    burst(E, out, t, { kind: 'brown', type: 'lowpass', f: 600, d: 0.6, v: 0.4 });
    return 1.5;
  },
  respawn: () => (E, out, t) => {
    // "boot": ventoinha ligando e três bips de sistema
    tone(E, out, t, { type: 'sawtooth', f: 40, f2: 380, a: 0.5, d: 0.3, v: 0.06, curve: 'lin' });
    [0.4, 0.55, 0.7].forEach((d, i) => tone(E, out, t + d, { type: 'square', f: [660, 880, 1320][i], d: 0.06, v: 0.06 }));
    return 1;
  },
  heartbeat: () => (E, out, t) => {
    tone(E, out, t, { f: 60, f2: 40, d: 0.12, v: 0.5 });
    tone(E, out, t + 0.16, { f: 55, f2: 38, d: 0.14, v: 0.35 });
    return 0.35;
  },
  lockWarn: () => (E, out, t) => {
    tone(E, out, t, { type: 'square', f: 2900, d: 0.06, v: 0.05 });
    tone(E, out, t + 0.1, { type: 'square', f: 2900, d: 0.06, v: 0.05 });
    return 0.2;
  },
  abilityReady: (slot) => (E, out, t) => {
    const base = { 1: 523, 2: 587, 3: 659, 4: 698, Z: 784, X: 880 }[slot] ?? 600;
    [1, 1.25, 1.5].forEach((r, i) => tone(E, out, t + i * 0.04, { type: 'triangle', f: base * r, d: 0.25, v: 0.05 }));
    return 0.4;
  },
  pickup: () => (E, out, t) => {
    [0, 4, 7, 12].forEach((s, i) => tone(E, out, t + i * 0.055, { type: 'square', f: 523 * 2 ** (s / 12), d: 0.08, v: 0.05 }));
    return 0.35;
  },
  partSwap: () => (E, out, t) => {
    tone(E, out, t, { type: 'sawtooth', f: 200, f2: 500, d: 0.25, v: 0.06 });
    burst(E, out, t + 0.25, { type: 'bandpass', f: 1500, q: 2, d: 0.05, v: 0.35 });
    [0, 7, 12, 19].forEach((s, i) => tone(E, out, t + 0.3 + i * 0.05, { type: 'square', f: 392 * 2 ** (s / 12), d: 0.08, v: 0.05 }));
    return 0.6;
  },
  toast: () => (E, out, t) => {
    tone(E, out, t, { type: 'triangle', f: 1200, d: 0.05, v: 0.04 });
    return 0.1;
  },
  denied: () => (E, out, t) => {
    tone(E, out, t, { type: 'square', f: 240, d: 0.07, v: 0.05 });
    tone(E, out, t + 0.09, { type: 'square', f: 180, d: 0.1, v: 0.05 });
    return 0.25;
  },
  // menus
  uiMove: () => (E, out, t) => {
    tone(E, out, t, { type: 'square', f: 1760, d: 0.018, v: 0.05 });
    return 0.04;
  },
  uiConfirm: () => (E, out, t) => {
    tone(E, out, t, { type: 'square', f: 880, d: 0.04, v: 0.07 });
    tone(E, out, t + 0.045, { type: 'square', f: 1320, d: 0.07, v: 0.07 });
    return 0.15;
  },
  uiBack: () => (E, out, t) => {
    tone(E, out, t, { type: 'square', f: 1100, d: 0.04, v: 0.06 });
    tone(E, out, t + 0.045, { type: 'square', f: 740, d: 0.06, v: 0.06 });
    return 0.15;
  },
  uiTick: () => (E, out, t) => {
    tone(E, out, t, { type: 'triangle', f: 2400, d: 0.012, v: 0.03 });
    return 0.03;
  },
  stinger: (kind) => (E, out, t) => {
    const seq = { start: [0, 7, 12], win: [0, 4, 7, 12, 16], lose: [7, 3, 0, -5], first: [0, 12] }[kind] ?? [0, 7];
    seq.forEach((s, i) => {
      tone(E, out, t + i * 0.11, { type: 'sawtooth', f: 293.66 * 2 ** (s / 12), d: 0.35, v: 0.05 });
      tone(E, out, t + i * 0.11, { type: 'square', f: 587.33 * 2 ** (s / 12), d: 0.2, v: 0.025 });
    });
    return seq.length * 0.11 + 0.4;
  },

  // vocalização de robô sem palavras (FM), com timbre por cabeça
  voice({ head = 'kage', mood = 'hurt' }) {
    return (E, out, t) => {
      const base = { kage: 260, oni: 110, kabuto: 140, hood: 320, chrome: 220, mempo: 280, holo: 420, kitsune: 380, tactical: 200, mohawk: 240 }[head] ?? 250;
      const n = mood === 'hurt' ? 2 : mood === 'die' ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const up = mood === 'shout' ? 1.5 : mood === 'die' ? 0.5 : 0.8;
        fm(E, out, t + i * 0.07, { f: vary(base * (1 + i * 0.2), 0.08), f2: base * up, ratio: head === 'oni' ? 0.5 : 2.01, index: head === 'holo' ? 80 : 240, d: mood === 'die' ? 0.4 : 0.09, v: 0.07, type: head === 'oni' ? 'sawtooth' : 'sine' });
      }
      return 0.5;
    };
  },
};

// ---------- tiros: um por arma, a partir de camadas (estalo, corpo, grave, cauda) ----------
function crack(E, out, t, { f = 2500, d = 0.06, v = 0.6, body = 160, bodyD = 0.12, bodyV = 0.5, sub = 0, tail = 0 }) {
  // mesma régua de volume das outras armas (o estalo soma muitas camadas)
  v *= 0.42;
  bodyV *= 0.42;
  sub *= 0.6;
  burst(E, out, t, { type: 'highpass', f, d, v });
  burst(E, out, t, { type: 'bandpass', f: f * 0.45, q: 0.8, d: d * 1.5, v: v * 0.6 });
  tone(E, out, t, { f: body, f2: body * 0.4, d: bodyD, v: bodyV });
  if (sub) tone(E, out, t, { f: 55, f2: 30, d: 0.3 * sub, v: 0.5 * sub });
  if (tail) burst(E, out, t + 0.02, { kind: 'brown', type: 'lowpass', f: 900, a: 0.02, d: tail, v: 0.3 });
  return Math.max(bodyD, d * 1.5, tail) + 0.1;
}
const SHOT = {
  pulse: (E, out, t) => {
    tone(E, out, t, { type: 'square', f: vary(1900), f2: 280, d: 0.11, v: 0.12 });
    burst(E, out, t, { type: 'highpass', f: 4000, d: 0.03, v: 0.3 });
    tone(E, out, t, { f: 180, f2: 70, d: 0.08, v: 0.25 });
    return 0.2;
  },
  revolver: (E, out, t) => crack(E, out, t, { f: 2200, d: 0.09, v: 0.9, body: 140, bodyD: 0.2, bodyV: 0.7, sub: 0.8, tail: 0.5 }),
  vespa: (E, out, t) => crack(E, out, t, { f: vary(3200), d: 0.035, v: 0.35, body: 210, bodyD: 0.06, bodyV: 0.22 }),
  crossbow: (E, out, t) => {
    tone(E, out, t, { type: 'triangle', f: 196, f2: 180, d: 0.25, v: 0.3 });
    burst(E, out, t, { type: 'bandpass', f: 1800, q: 2, d: 0.04, v: 0.4 });
    whoosh(E, out, t + 0.02, { f: 1500, f2: 4000, d: 0.15, v: 0.15 });
    fm(E, out, t, { f: 600, ratio: 1.5, index: 300, d: 0.12, v: 0.06 });
    return 0.3;
  },
  needler: (E, out, t) => {
    burst(E, out, t, { type: 'highpass', f: vary(5500), d: 0.03, v: 0.25 });
    tone(E, out, t, { type: 'sine', f: vary(3200), f2: 2000, d: 0.04, v: 0.06 });
    return 0.06;
  },
  ricochet: (E, out, t) => {
    crack(E, out, t, { f: 2800, d: 0.05, v: 0.55, body: 190, bodyD: 0.1, bodyV: 0.35 });
    tone(E, out, t + 0.01, { type: 'sine', f: 2800, f2: 1900, d: 0.2, v: 0.06 });
    return 0.25;
  },
  flare: (E, out, t) => {
    tone(E, out, t, { f: 120, f2: 60, d: 0.15, v: 0.5 });
    burst(E, out, t, { type: 'bandpass', f: 900, d: 0.06, v: 0.4 });
    burst(E, out, t + 0.03, { type: 'highpass', f: 2500, a: 0.02, d: 0.6, v: 0.18 }); // chiado do fósforo
    return 0.7;
  },
  taser: (E, out, t) => {
    burst(E, out, t, { type: 'bandpass', f: 1200, d: 0.05, v: 0.3 });
    fm(E, out, t, { f: 110, ratio: 3.7, index: 900, d: 0.3, v: 0.12, type: 'square' });
    return 0.35;
  },
  disc: (E, out, t) => {
    const g = gain(E, out);
    env(g.gain, t, 0.02, 0.15, 0.5);
    const o = osc(E, 'sawtooth', 300, g, t, 0.55);
    o.frequency.exponentialRampToValueAtTime(120, t + 0.5);
    const lfo = osc(E, 'sine', 28, gain(E, o.frequency, 60), t, 0.55);
    lfo.frequency.value = 28;
    burst(E, out, t, { type: 'bandpass', f: 1500, d: 0.05, v: 0.3 });
    return 0.6;
  },
  seeker: (E, out, t) => {
    tone(E, out, t, { type: 'sine', f: 500, f2: 1800, d: 0.12, v: 0.15 });
    burst(E, out, t, { type: 'bandpass', f: 2500, d: 0.03, v: 0.2 });
    return 0.15;
  },
  railgun: (E, out, t, m) => {
    burst(E, out, t, { type: 'highpass', f: 2000, d: 0.15, v: 0.45 });
    tone(E, out, t, { type: 'sawtooth', f: 3200, f2: 60, d: 0.6, v: 0.1 * m });
    tone(E, out, t, { f: 80, f2: 30, d: 0.6, v: 0.45 * m });
    burst(E, out, t + 0.02, { kind: 'brown', type: 'lowpass', f: 1200, a: 0.02, d: 1.2, v: 0.25 });
    return 1.3;
  },
  shotgun: (E, out, t) => crack(E, out, t, { f: 1500, d: 0.12, v: 1.0, body: 110, bodyD: 0.25, bodyV: 0.9, sub: 1, tail: 0.7 }),
  plasma: (E, out, t) => {
    tone(E, out, t, { type: 'sawtooth', f: vary(950), f2: 190, d: 0.12, v: 0.12 });
    burst(E, out, t, { type: 'bandpass', f: 2200, d: 0.05, v: 0.25 });
    tone(E, out, t, { f: 150, f2: 60, d: 0.1, v: 0.3 });
    return 0.2;
  },
  rocket: (E, out, t) => {
    tone(E, out, t, { f: 90, f2: 40, d: 0.25, v: 0.6 });
    burst(E, out, t, { kind: 'pink', type: 'lowpass', f: 600, f2: 3000, a: 0.03, d: 0.8, v: 0.5 });
    return 0.9;
  },
  arc: (E, out, t) => {
    for (let i = 0; i < 6; i++) burst(E, out, t + i * 0.025, { type: 'bandpass', f: rnd(1500, 5000), q: 2, d: 0.02, v: 0.35 });
    fm(E, out, t, { f: 80, ratio: 6.1, index: 1200, d: 0.15, v: 0.1, type: 'square' });
    return 0.25;
  },
  minigun: (E, out, t) => crack(E, out, t, { f: vary(2600), d: 0.03, v: 0.3, body: 170, bodyD: 0.05, bodyV: 0.22 }),
  grenade: (E, out, t) => {
    tone(E, out, t, { f: 160, f2: 90, d: 0.12, v: 0.6 });
    burst(E, out, t, { kind: 'brown', type: 'lowpass', f: 1200, d: 0.1, v: 0.5 });
    return 0.2;
  },
  laser: (E, out, t) => {
    tone(E, out, t, { type: 'sawtooth', f: 1400, d: 0.05, v: 0.04 });
    return 0.08;
  },
  flamer: (E, out, t) => {
    burst(E, out, t, { kind: 'pink', type: 'lowpass', f: 1200, d: 0.12, v: 0.25 });
    return 0.15;
  },
  gravity: (E, out, t) => {
    tone(E, out, t, { f: 200, f2: 45, d: 0.6, v: 0.6 });
    fm(E, out, t, { f: 90, f2: 45, ratio: 0.5, index: 120, d: 0.6, v: 0.15, type: 'sawtooth' });
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 400, f2: 120, q: 4, d: 0.5, v: 0.3 });
    return 0.7;
  },
};

// ---------- habilidades por tipo de efeito (catalog.js fx.type) ----------
const ABIL = {
  scan: (E, out, t) => {
    tone(E, out, t, { f: 1200, d: 1.2, v: 0.2 });
    tone(E, out, t + 0.3, { f: 1200, d: 0.8, v: 0.08 });
    return 1.3;
  },
  nova: (E, out, t, fx) => {
    const r = fx.radius ?? 5;
    tone(E, out, t, { f: 90, f2: 35, d: 0.5, v: 0.6 });
    burst(E, out, t, { kind: 'pink', type: 'lowpass', f: 3000, f2: 200, d: 0.4 + r * 0.03, v: 0.6 });
    if (fx.stun) fm(E, out, t, { f: 140, ratio: 3.3, index: 700, d: 0.3, v: 0.08, type: 'square' });
    if (fx.slow) bell(E, out, t, 1400, 0.8, 0.1, [1, 2.9, 5.1]); // congelar
    if (fx.spin) whoosh(E, out, t, { f: 800, f2: 4000, d: 0.35, v: 0.4, kind: 'white' });
    return 0.8;
  },
  barrier: (E, out, t) => {
    [0, 7, 12].forEach((s, i) => tone(E, out, t + i * 0.05, { type: 'triangle', f: 330 * 2 ** (s / 12), a: 0.1, d: 0.6, v: 0.08 }));
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 600, f2: 4000, q: 3, a: 0.1, d: 0.4, v: 0.2 });
    return 0.8;
  },
  stealth: (E, out, t) => {
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 4000, f2: 400, q: 2, a: 0.25, d: 0.4, v: 0.3 });
    tone(E, out, t, { type: 'sine', f: 900, f2: 200, a: 0.1, d: 0.5, v: 0.06 });
    return 0.7;
  },
  buff: (E, out, t) => {
    [0, 4, 7, 12, 16].forEach((s, i) => tone(E, out, t + i * 0.04, { type: 'sawtooth', f: 220 * 2 ** (s / 12), d: 0.2, v: 0.05 }));
    tone(E, out, t, { type: 'sawtooth', f: 80, f2: 200, d: 0.4, v: 0.08 });
    return 0.5;
  },
  heal: (E, out, t) => {
    [0, 4, 7, 11, 14].forEach((s, i) => tone(E, out, t + i * 0.07, { type: 'sine', f: 660 * 2 ** (s / 12), d: 0.5, v: 0.07 }));
    return 0.9;
  },
  decoy: (E, out, t) => {
    for (let i = 0; i < 4; i++) tone(E, out, t + i * 0.05, { type: 'square', f: rnd(400, 1200), d: 0.04, v: 0.05, detune: rnd(-30, 30) });
    burst(E, out, t, { type: 'highpass', f: 3000, d: 0.2, v: 0.1 });
    return 0.4;
  },
  shot: (E, out, t, fx) => {
    const n = Math.min(4, fx.count ?? 1);
    for (let i = 0; i < n; i++) {
      tone(E, out, t + i * 0.06, { type: 'sawtooth', f: fx.homing ? 500 : 300, f2: fx.homing ? 1600 : 120, d: 0.2, v: 0.08 });
      burst(E, out, t + i * 0.06, { kind: 'pink', type: 'bandpass', f: 800, f2: 3000, d: 0.25, v: 0.3 });
    }
    if ((fx.dmg ?? 0) >= 35) tone(E, out, t, { f: 90, f2: 40, d: 0.3, v: 0.5 });
    return 0.5;
  },
  turret: (E, out, t) => {
    burst(E, out, t, { type: 'bandpass', f: 900, d: 0.08, v: 0.5 });
    tone(E, out, t + 0.1, { type: 'sawtooth', f: 200, f2: 600, d: 0.3, v: 0.06 });
    tone(E, out, t + 0.45, { type: 'square', f: 1320, d: 0.06, v: 0.05 });
    return 0.6;
  },
  shieldUp: (E, out, t) => {
    tone(E, out, t, { type: 'sine', f: 150, f2: 600, a: 0.3, d: 0.3, v: 0.2, curve: 'lin' });
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 500, f2: 3000, q: 4, a: 0.3, d: 0.2, v: 0.25 });
    return 0.6;
  },
  blink: (E, out, t) => {
    tone(E, out, t, { type: 'sine', f: 300, f2: 3000, d: 0.08, v: 0.15 });
    burst(E, out, t + 0.08, { type: 'highpass', f: 2500, d: 0.08, v: 0.4 });
    tone(E, out, t + 0.08, { f: 120, f2: 60, d: 0.1, v: 0.3 });
    return 0.25;
  },
  leap: (E, out, t) => {
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 300, f2: 2500, q: 2, d: 0.4, v: 0.5 });
    tone(E, out, t, { type: 'sawtooth', f: 80, f2: 300, d: 0.35, v: 0.08 });
    return 0.45;
  },
  dash: (E, out, t) => {
    whoosh(E, out, t, { f: 400, f2: 3000, d: 0.45, v: 0.5, kind: 'white' });
    tone(E, out, t, { type: 'sawtooth', f: 100, f2: 260, d: 0.4, v: 0.1 });
    return 0.5;
  },
  grab: (E, out, t) => {
    fm(E, out, t, { f: 70, ratio: 2, index: 150, d: 0.4, v: 0.15, type: 'sawtooth' });
    for (let i = 0; i < 5; i++) bell(E, out, t + 0.1 + i * 0.04, rnd(2000, 3000), 0.05, 0.05, [1, 1.7]);
    return 0.5;
  },
  mine: (E, out, t) => {
    for (let i = 0; i < 3; i++) {
      burst(E, out, t + i * 0.12, { type: 'bandpass', f: 1400, q: 3, d: 0.04, v: 0.35 });
      tone(E, out, t + i * 0.12 + 0.05, { type: 'square', f: 1800, d: 0.03, v: 0.04 });
    }
    return 0.45;
  },
  zip: (E, out, t) => R.hook(true)(E, out, t),
  smoke: (E, out, t) => {
    burst(E, out, t, { kind: 'pink', type: 'highpass', f: 1200, a: 0.05, d: 1.2, v: 0.4 });
    return 1.3;
  },
  reflect: (E, out, t) => {
    bell(E, out, t, 1600, 0.6, 0.15, [1, 1.41, 2.3]);
    burst(E, out, t, { type: 'highpass', f: 5000, a: 0.05, d: 0.4, v: 0.15 });
    return 0.7;
  },
  drone: (E, out, t) => {
    const g = gain(E, out);
    env(g.gain, t, 0.05, 0.08, 0.7);
    const o = osc(E, 'sawtooth', 210, g, t, 0.8);
    osc(E, 'sine', 45, gain(E, o.frequency, 30), t, 0.8);
    tone(E, out, t + 0.2, { type: 'square', f: 1100, d: 0.05, v: 0.05 });
    return 0.8;
  },
  stream: (E, out, t) => {
    tone(E, out, t, { type: 'sawtooth', f: 200, f2: 900, d: 0.2, v: 0.06 });
    return 0.25;
  },
  zone: (E, out, t) => {
    burst(E, out, t, { kind: 'pink', type: 'bandpass', f: 1500, q: 1, a: 0.05, d: 0.6, v: 0.3 });
    return 0.7;
  },
};

export const SHOT_IDS = Object.keys(SHOT);
