// Paisagem sonora (soundscape): chuva, vento, cidade. Cada arquétipo tem o seu fundo (keynote),
// sinais e um marco sonoro (soundmark); a altura do jogador troca o barulho da rua pelo vento dos
// telhados. Tudo contínuo, sintetizado, no barramento "ambiente" (o primeiro a abaixar).
import { R } from './synth.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const ARCH = ['metropolis', 'favela', 'citadel', 'industrial'];

export class Ambience {
  constructor(E) {
    this.E = E;
    const c = E.ctx;
    this.beds = {};
    this.timers = { drop: 0, train: rnd(20, 40), mark: rnd(25, 45), sig: rnd(4, 9), press: 0, radio: 0 };
    this.arch = 'metropolis';
    this.height = 0;
    this.speed = 0;
    // chuva: chiado largo + gotas
    this.rain = this._noiseLoop('pink', [['highpass', 700, 0.5], ['lowpass', 7500, 0.5]], E.amb, 0);
    this.rainRoof = this._noiseLoop('white', [['bandpass', 3800, 1.4]], E.amb, 0);
    // vento: corpo do jogador (velocidade) e telhados (altura)
    this.wind = this._noiseLoop('pink', [['bandpass', 400, 0.9]], E.world, 0);
    this.windHi = this._noiseLoop('white', [['bandpass', 3000, 0.7]], E.world, 0);
    this.gust = this._noiseLoop('brown', [['lowpass', 500, 0.7]], E.amb, 0);
    // fundo de cada arquétipo
    for (const a of ARCH) this.beds[a] = this._bed(a);
    this.street = this._noiseLoop('brown', [['lowpass', 350, 0.6]], E.amb, 0); // tráfego, rua
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.07;
    const lg = c.createGain();
    lg.gain.value = 0.25;
    lfo.connect(lg);
    lg.connect(this.street.g.gain);
    lfo.start();
  }

  _noiseLoop(kind, filters, to, v) {
    const c = this.E.ctx;
    const s = c.createBufferSource();
    s.buffer = this.E[kind];
    s.loop = true;
    const g = c.createGain();
    g.gain.value = v;
    let tail = s;
    const fs = [];
    for (const [type, f, q] of filters) {
      const b = c.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      tail.connect(b);
      tail = b;
      fs.push(b);
    }
    tail.connect(g);
    g.connect(to);
    s.start(0, Math.random() * 2);
    return { s, g, f: fs };
  }

  _hum(f, type, v, to, lp = 400) {
    const c = this.E.ctx;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.value = f;
    const b = c.createBiquadFilter();
    b.type = 'lowpass';
    b.frequency.value = lp;
    const g = c.createGain();
    g.gain.value = v;
    o.connect(b);
    b.connect(g);
    g.connect(to);
    o.start();
    return o;
  }

  _bed(a) {
    const c = this.E.ctx;
    const bus = c.createGain();
    bus.gain.value = 0;
    bus.connect(this.E.amb);
    if (a === 'metropolis') {
      this._hum(100, 'sine', 0.02, bus);
      this._noiseLoopTo('pink', 1200, 0.4, bus, 0.03); // ar de prédios de vidro
    } else if (a === 'favela') {
      this._hum(60, 'sawtooth', 0.035, bus, 260); // geradores
      this._hum(61.3, 'sawtooth', 0.02, bus, 260);
      this._noiseLoopTo('brown', 700, 0.5, bus, 0.05); // chuva na lona e na telha, mais perto
    } else if (a === 'citadel') {
      this._hum(41, 'sine', 0.08, bus, 200); // zumbido elétrico grave
      this._hum(82, 'sine', 0.02, bus, 300);
      this._noiseLoopTo('pink', 320, 1.2, bus, 0.07); // ar-condicionado gigante
    } else {
      this._hum(50, 'square', 0.015, bus, 180);
      this._noiseLoopTo('brown', 900, 0.4, bus, 0.06); // máquinas
    }
    return bus;
  }

  _noiseLoopTo(kind, f, q, bus, v) {
    return this._noiseLoop(kind, [['bandpass', f, q]], bus, v);
  }

  update(dt, { inGame, arch, height, speed, falling, roof, rainOn }) {
    const E = this.E;
    const t = E.now;
    if (ARCH.includes(arch)) this.arch = arch;
    this.height += (height - this.height) * Math.min(1, dt * 1.5);
    const h = Math.min(1, Math.max(0, this.height / 60)); // 0 = rua, 1 = telhados altos
    const sp = speed;
    const k = (x) => Math.min(1, Math.max(0, x));
    const T = 0.25;
    const g = (n, v) => n.gain.setTargetAtTime(v, t, T);
    const amb = inGame ? 1 : 0.6;
    g(this.rain.g, (rainOn ? 0.22 : 0.03) * amb * (1 - 0.3 * h));
    g(this.rainRoof.g, roof && rainOn ? 0.05 : 0);
    g(this.street.g, 0.5 * (1 - h) * amb);
    g(this.gust.g, (0.05 + 0.3 * h) * amb);
    for (const a of ARCH) g(this.beds[a], (a === this.arch ? 1 : 0) * (0.9 - 0.5 * h) * amb);
    // vento da velocidade: filtro abre e volume sobe de 10 a 42 m/s (e na queda)
    const v = k((sp - 8) / 34);
    const wv = inGame ? v ** 1.4 * 0.55 + k(falling / 30) * 0.3 : 0;
    g(this.wind.g, wv);
    this.wind.f[0].frequency.setTargetAtTime(300 + v * 1800, t, 0.15);
    g(this.windHi.g, inGame ? k((sp - 25) / 20) * 0.12 : 0);
    if (!inGame) return;

    // gotas e eventos espaçados no tempo
    const tm = this.timers;
    tm.drop -= dt;
    if (rainOn && tm.drop <= 0) {
      tm.drop = rnd(0.04, 0.16);
      E.play(drop(roof), { bus: 'amb', pan: rnd(-0.8, 0.8), gain: rnd(0.3, 1), verb: 0.05 });
    }
    tm.train -= dt;
    if (tm.train <= 0) {
      tm.train = rnd(35, 70);
      E.play(train(), { bus: 'amb', pan: rnd(-0.6, 0.6), gain: 0.8 * (1 - 0.4 * h), verb: 0.3 });
    }
    tm.sig -= dt;
    if (tm.sig <= 0) {
      tm.sig = rnd(5, 12);
      E.play(SIGNALS[this.arch](), { bus: 'amb', pan: rnd(-0.9, 0.9), gain: (0.7 - 0.4 * h), verb: 0.4 });
    }
    tm.mark -= dt;
    if (tm.mark <= 0) {
      tm.mark = rnd(55, 80);
      E.play(MARKS[this.arch](), { bus: 'amb', pan: rnd(-0.4, 0.4), gain: 0.8, verb: 0.9 });
    }
    // ritmo da indústria: prensas distantes
    if (this.arch === 'industrial') {
      tm.press -= dt;
      if (tm.press <= 0) {
        tm.press = 1.6;
        E.play(press(), { bus: 'amb', pan: -0.3, gain: 0.7 * (1 - 0.5 * h), verb: 0.6 });
      }
    }
    // favela: rádio de rua tocando um pagode processado ao longe
    if (this.arch === 'favela') {
      tm.radio -= dt;
      if (tm.radio <= 0) {
        tm.radio = 0.23;
        this.radioStep = (this.radioStep ?? 0) + 1;
        if (this.radioStep % 16 < 14) E.play(radio(this.radioStep), { bus: 'amb', pan: 0.5, gain: 0.5 * (1 - h), verb: 0.5 });
      }
    }
  }
}

// ---------- receitas da paisagem ----------
function drop(roof) {
  return (E, out, t) => {
    const c = E.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    const f = roof ? rnd(2500, 5000) : rnd(1500, 4000);
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.03);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(roof ? 0.03 : 0.015, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + 0.06);
    return 0.06;
  };
}
function lowRumble(E, out, t, d, f1, f2, v, kind = 'brown') {
  const c = E.ctx;
  const s = c.createBufferSource();
  s.buffer = E[kind];
  s.loop = true;
  const b = c.createBiquadFilter();
  b.type = 'lowpass';
  b.frequency.setValueAtTime(f1, t);
  b.frequency.linearRampToValueAtTime(f2, t + d / 2);
  b.frequency.linearRampToValueAtTime(f1, t + d);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(v, t + d / 2);
  g.gain.linearRampToValueAtTime(0.0001, t + d);
  s.connect(b);
  b.connect(g);
  g.connect(out);
  s.start(t, Math.random());
  s.stop(t + d + 0.05);
}
function beep(E, out, t, f, d, v, type = 'sine') {
  const c = E.ctx;
  const o = c.createOscillator();
  o.type = type;
  o.frequency.value = f;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(v, t + Math.min(0.05, d / 4));
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g);
  g.connect(out);
  o.start(t);
  o.stop(t + d + 0.05);
  return o;
}
function train() {
  return (E, out, t) => {
    lowRumble(E, out, t, 7, 150, 900, 0.35);
    // trilho: batidas ritmadas
    for (let i = 0; i < 14; i++) lowRumble(E, out, t + 1.5 + i * 0.3, 0.12, 300, 1200, 0.08 * Math.sin((i / 14) * Math.PI), 'white');
    return 7.2;
  };
}
function press() {
  return (E, out, t) => {
    beep(E, out, t, 55, 0.3, 0.12);
    lowRumble(E, out, t, 0.25, 200, 1500, 0.08, 'white');
    return 0.4;
  };
}
const PENTA = [0, 3, 5, 7, 10];
function radio(step) {
  return (E, out, t) => {
    const c = E.ctx;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1500;
    bp.Q.value = 1.2;
    bp.connect(out);
    const pattern = [1, 0, 1, 1, 0, 1, 0, 1]; // síncope de samba
    if (pattern[step % 8]) beep(E, bp, t, 293.66 * 2 ** (PENTA[(step * 7) % 5] / 12) * (step % 4 ? 2 : 1), 0.15, 0.06, 'triangle');
    if (step % 4 === 0) beep(E, bp, t, 73.4, 0.18, 0.08, 'square'); // surdo
    if (step % 2) lowRumble(E, bp, t, 0.05, 4000, 6000, 0.03, 'white'); // pandeiro
    return 0.3;
  };
}
const SIGNALS = {
  metropolis: () => (E, out, t) => {
    // carro flutuante passando
    lowRumble(E, out, t, 2.5, 300, 2400, 0.12, 'pink');
    beep(E, out, t + 1.1, 420, 1.2, 0.02, 'sawtooth');
    return 2.6;
  },
  favela: () => (E, out, t) => {
    // cachorro-robô latindo ou moto elétrica
    if (Math.random() < 0.5) for (let i = 0; i < 2; i++) beep(E, out, t + i * 0.25, rnd(380, 460), 0.12, 0.04, 'sawtooth');
    else lowRumble(E, out, t, 2, 400, 3000, 0.08, 'pink');
    return 2.1;
  },
  citadel: () => (E, out, t) => {
    // drone de segurança ou porta pneumática
    if (Math.random() < 0.6) {
      const o = beep(E, out, t, 230, 3, 0.03, 'sawtooth');
      o.frequency.linearRampToValueAtTime(260, t + 1.5);
      o.frequency.linearRampToValueAtTime(215, t + 3);
    } else lowRumble(E, out, t, 0.6, 3000, 6000, 0.08, 'white');
    return 3.1;
  },
  industrial: () => (E, out, t) => {
    if (Math.random() < 0.5) lowRumble(E, out, t, 1.2, 2500, 5000, 0.07, 'white'); // vapor
    else for (let i = 0; i < 6; i++) beep(E, out, t + i * 0.08, rnd(700, 1100), 0.06, 0.02, 'square'); // esteira
    return 1.3;
  },
};
const MARKS = {
  // sino digital da torre central
  metropolis: () => (E, out, t) => {
    [0, 0.6, 1.2].forEach((d, i) => {
      for (const r of [1, 2.76, 5.4]) beep(E, out, t + d, [523, 392, 440][i] * r, 2.5 / r, 0.05 / r);
    });
    return 4;
  },
  // alto-falante comunitário: vinheta de três notas
  favela: () => (E, out, t) => {
    [659, 523, 784].forEach((f, i) => beep(E, out, t + i * 0.35, f, 0.5, 0.05, 'square'));
    return 1.6;
  },
  // coro sintético da corporação
  citadel: () => (E, out, t) => {
    for (const f of [146.8, 220, 293.6, 349.2]) {
      const o = beep(E, out, t, f, 4, 0.025, 'sawtooth');
      o.detune.value = rnd(-12, 12);
    }
    return 4.1;
  },
  // sirene de fábrica distante
  industrial: () => (E, out, t) => {
    const o = beep(E, out, t, 300, 4, 0.04, 'sawtooth');
    o.frequency.linearRampToValueAtTime(520, t + 1.5);
    o.frequency.linearRampToValueAtTime(300, t + 4);
    return 4.1;
  },
};
