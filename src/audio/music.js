// Trilha adaptativa procedural. Um sequenciador (132 BPM, semicolcheias) toca camadas — pad,
// baixo, bateria, lead e tensão — e o diretor liga ou desliga cada uma conforme o estado do jogo:
//   0 menu · 1 explorar · 2 movimento rápido · 3 combate · 4 perigo (cabeça baixa) · 5 morto
// As trocas acontecem no compasso seguinte (sem cortes no meio da frase). Cada arquétipo de cidade
// é um "dialeto" do mesmo tema: mesma tonalidade (Ré menor) e o motivo "Kage" (Ré-Fá-Lá-Sol).

const BPM = 132;
const STEP = 60 / BPM / 4;
const D2 = 73.416; // Ré grave
const hz = (semi, oct = 0) => D2 * 2 ** (semi / 12 + oct);
const MOTIF = [0, 3, 7, 5]; // Ré Fá Lá Sol

// progressões (graus em semitons a partir de Ré) e qualidade dos acordes
const STYLES = {
  menu: { prog: [0, -4, 3, -2], q: 'mMMM' },
  metropolis: { prog: [0, -4, 3, -2], q: 'mMMM' },
  favela: { prog: [0, 5, 7, 0], q: 'mmMm' },
  citadel: { prog: [0, -4, 5, 7], q: 'mMmM' },
  industrial: { prog: [0, 0, 1, -2], q: 'mmMM' },
};
//               pad  baixo bateria lead tensão
const LEVELS = [
  [0.9, 0, 0, 0.5, 0], // menu (lead = motivo de flauta)
  [0.8, 0.45, 0.25, 0, 0], // explorar
  [0.7, 0.9, 0.85, 0.25, 0], // movimento rápido
  [0.55, 1, 1, 0.8, 0.15], // combate
  [0.1, 0.9, 0.6, 0.2, 0.9], // perigo: a harmonia some, fica o baixo e a tensão
  [0.35, 0, 0, 0, 0.4], // morto
];

export class MusicDirector {
  constructor(E) {
    this.E = E;
    const c = E.ctx;
    this.out = c.createBiquadFilter();
    this.out.type = 'lowpass';
    this.out.frequency.value = 18000;
    this.out.Q.value = 0.5;
    this.outGain = c.createGain();
    this.out.connect(this.outGain);
    this.outGain.connect(E.music);
    this.verb = c.createGain();
    this.verb.gain.value = 0.25;
    this.verb.connect(E.verbIn);
    this.outGain.connect(this.verb);
    this.layers = ['pad', 'bass', 'drums', 'lead', 'tension'].map(() => {
      const g = c.createGain();
      g.gain.value = 0;
      g.connect(this.out);
      return g;
    });
    this.level = 0;
    this.want = 0;
    this.style = 'menu';
    this.wantStyle = 'menu';
    this.step = 0;
    this.bar = 0;
    this.next = 0;
    this.accents = [];
    this.tensionOsc = null;
    this._applyLevel(0, true);
  }

  // estado pedido pelo jogo (o sequenciador aplica no próximo compasso)
  set(level, style) {
    this.want = level;
    if (STYLES[style]) this.wantStyle = style;
  }

  // efeito sonoro musical no próximo tempo (interativo): 'parry' toca uma nota da escala,
  // 'kill' um prato, 'combo' um acento
  accent(kind) {
    this.accents.push(kind);
  }

  update(dt, { speed = 0, paused = false, inGame = false }) {
    const E = this.E;
    const now = E.now;
    // filtro: pausado fica abafado; em alta velocidade abre tudo
    const cut = paused ? 700 : inGame ? 5000 + Math.min(1, speed / 30) * 13000 : 9000;
    this.out.frequency.setTargetAtTime(cut, now, 0.3);
    this.outGain.gain.setTargetAtTime(paused ? 0.6 : 1, now, 0.3);
    if (this.next < now) this.next = now + 0.05;
    while (this.next < now + 0.18) {
      this._tick(this.next);
      this.next += STEP;
    }
  }

  _applyLevel(lv, instant = false) {
    const t = this.E.now;
    LEVELS[lv].forEach((v, i) => {
      const g = this.layers[i].gain;
      if (instant) g.value = v;
      else g.setTargetAtTime(v, t, i === 4 ? 0.8 : 0.35);
    });
    this.level = lv;
  }

  _chord() {
    const st = STYLES[this.style];
    const i = this.bar % 4;
    const root = st.prog[i];
    const minor = st.q[i] === 'm';
    return [root, root + (minor ? 3 : 4), root + 7];
  }

  _tick(t) {
    const s = this.step % 16;
    if (s === 0) {
      // compasso novo: troca de estado e de estilo aqui
      if (this.want !== this.level) this._applyLevel(this.want);
      if (this.wantStyle !== this.style && this.bar % 2 === 0) this.style = this.wantStyle;
      this._pad(t);
    }
    const lv = this.level;
    const ch = this._chord();
    const sty = this.style;
    if (lv >= 1 && lv <= 4) this._bass(t, s, ch, sty, lv);
    if (lv >= 1 && lv <= 4) this._drums(t, s, sty, lv);
    if (lv === 0 || lv >= 2) this._lead(t, s, ch, sty, lv);
    if (s === 0) this._tension(t, lv);
    // acentos interativos caem no próximo semicolcheia
    while (this.accents.length) {
      const k = this.accents.shift();
      if (k === 'parry') this._pluck(t, hz(ch[(this.step >> 2) % 3], 3), 0.5, 0.06, 'triangle', this.layers[3]);
      else if (k === 'kill') this._crash(t, 0.12);
      else if (k === 'combo') this._hat(t, 0.08, 0.12);
    }
    this.step++;
    if (this.step % 16 === 0) this.bar++;
  }

  // ---------- instrumentos ----------
  _voice(t, f, d, v, type, to, { a = 0.005, lp = 0, detune = 0, q = 0.7 } = {}) {
    const c = this.E.ctx;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = detune;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    let tail = o;
    if (lp) {
      const b = c.createBiquadFilter();
      b.type = 'lowpass';
      b.frequency.value = lp;
      b.Q.value = q;
      o.connect(b);
      tail = b;
    }
    tail.connect(g);
    g.connect(to);
    o.start(t);
    o.stop(t + a + d + 0.05);
    return o;
  }

  _pad(t) {
    const ch = this._chord();
    const bar = STEP * 16;
    const to = this.layers[0];
    const choir = this.style === 'citadel' || this.style === 'menu';
    for (const n of ch) {
      for (const dt of [-8, 8]) this._voice(t, hz(n, 2), bar * 1.1, 0.035, choir ? 'triangle' : 'sawtooth', to, { a: bar * 0.35, lp: choir ? 1600 : 1100, detune: dt });
    }
    this._voice(t, hz(ch[0], 1), bar, 0.04, 'sine', to, { a: 0.2 });
  }

  _bass(t, s, ch, sty, lv) {
    const to = this.layers[1];
    let hit = s % 2 === 0;
    if (sty === 'favela') hit = [0, 3, 6, 8, 11, 14].includes(s);
    if (sty === 'industrial') hit = s % 4 !== 3;
    if (lv <= 1) hit = s === 0 || s === 8;
    if (!hit) return;
    const oct = lv >= 2 && sty !== 'favela' && s % 4 === 2 ? 1 : 0;
    this._voice(t, hz(ch[0], oct), STEP * 1.6, 0.12, 'sawtooth', to, { lp: 380 + (lv >= 3 ? 500 : 0), q: 4 });
    this._voice(t, hz(ch[0], oct - 1), STEP * 1.6, 0.08, 'sine', to);
  }

  _drums(t, s, sty, lv) {
    const to = this.layers[2];
    const combat = lv >= 3;
    const kick = combat ? s % 4 === 0 : s === 0 || s === 8 || (lv >= 2 && s === 10);
    const surdo = sty === 'favela' && (s === 8 || (s === 0 && this.bar % 2));
    if (kick || surdo) {
      const o = this._voice(t, surdo ? 90 : 120, 0.25, surdo ? 0.35 : 0.5, 'sine', to);
      o.frequency.exponentialRampToValueAtTime(42, t + 0.15);
    }
    if ((s === 4 || s === 12) && lv >= 2) {
      if (sty === 'industrial') {
        for (const r of [1, 2.76, 5.4]) this._voice(t, 520 * r, 0.18 / r, 0.05 / r, 'sine', to); // pancada metálica
      }
      this._noise(t, 'bandpass', 1800, 0.14, 0.18, to);
      this._voice(t, 190, 0.08, 0.1, 'triangle', to);
    }
    const hatEvery = combat ? 1 : lv >= 2 ? 2 : 4;
    if (s % hatEvery === 0) this._hat(t, s % 4 === 2 ? 0.05 : 0.03, 0.04);
    // taiko no fim de cada 4 compassos em combate
    if (combat && this.bar % 4 === 3 && s >= 12) {
      const o = this._voice(t, [110, 98, 87, 73][s - 12], 0.3, 0.25, 'sine', to);
      o.frequency.exponentialRampToValueAtTime(45, t + 0.25);
      this._noise(t, 'lowpass', 600, 0.1, 0.12, to);
    }
    // favela: cuíca (glissando agudo-grave)
    if (sty === 'favela' && lv >= 2 && (s === 7 || s === 15) && this.bar % 2) {
      const o = this._voice(t, 700, 0.18, 0.04, 'sine', to);
      o.frequency.exponentialRampToValueAtTime(420, t + 0.15);
    }
  }

  _lead(t, s, ch, sty, lv) {
    const to = this.layers[3];
    if (lv === 0) {
      // menu: motivo em "shakuhachi" (seno com vibrato) a cada 2 compassos
      if (this.bar % 2 === 0 && s % 4 === 0) {
        const n = MOTIF[s / 4];
        const o = this._voice(t, hz(n, 3), STEP * 3.5, 0.06, 'sine', to, { a: 0.06 });
        const c = this.E.ctx;
        const vib = c.createOscillator();
        vib.frequency.value = 5;
        const vg = c.createGain();
        vg.gain.value = 6;
        vib.connect(vg);
        vg.connect(o.frequency);
        vib.start(t + 0.1);
        vib.stop(t + STEP * 4);
        this._noise(t, 'bandpass', 2500, 0.012, STEP * 3, to); // sopro
      }
      if (s % 2 === 0) this._pluck(t, hz(ch[(s >> 1) % 3], 2), 0.25, 0.015, 'triangle', to);
      return;
    }
    // motivo no começo de cada 4 compassos
    if (this.bar % 4 === 0 && s < 8 && s % 2 === 0) {
      this._voice(t, hz(MOTIF[s / 2], 3), STEP * 1.8, 0.05, 'square', to, { lp: 2400 });
      return;
    }
    // arpejo
    const pat = sty === 'favela' ? [0, 2, 1, 2] : sty === 'citadel' ? [0, 1, 2, 1] : [0, 1, 2, 1, 2, 0, 1, 2];
    const every = lv >= 3 ? 1 : 2;
    if (s % every) return;
    const n = ch[pat[(s / every) % pat.length]] + (s >= 8 ? 12 : 0);
    if (sty === 'citadel') {
      for (const r of [1, 2.76]) this._voice(t, hz(n, 3) * r, 0.4 / r, 0.025 / r, 'sine', to); // sinos
    } else if (sty === 'favela') this._pluck(t, hz(n, 3), 0.15, 0.04, 'triangle', to); // cavaquinho
    else this._voice(t, hz(n, 3), STEP * 0.9, 0.03, 'square', to, { lp: 1800 + lv * 400 });
  }

  _tension(t, lv) {
    if (lv < 3) return;
    const to = this.layers[4];
    const bar = STEP * 16;
    for (const n of [12, 13]) this._voice(t, hz(n, 3), bar, 0.025, 'sine', to, { a: bar * 0.4 });
    this._voice(t, hz(0, -0), bar, 0.05, 'sawtooth', to, { a: bar * 0.3, lp: 200 });
  }

  _pluck(t, f, d, v, type, to) {
    this._voice(t, f, d, v, type, to, { lp: 3000 });
  }

  _hat(t, v, d) {
    this._noise(t, 'highpass', 8000, v, d, this.layers[2]);
  }

  _crash(t, v) {
    this._noise(t, 'highpass', 5000, v, 1.4, this.layers[2]);
  }

  _noise(t, type, f, v, d, to) {
    const c = this.E.ctx;
    const s = c.createBufferSource();
    s.buffer = this.E.white;
    const b = c.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    s.connect(b);
    b.connect(g);
    g.connect(to);
    s.start(t, Math.random());
    s.stop(t + d + 0.05);
  }
}
