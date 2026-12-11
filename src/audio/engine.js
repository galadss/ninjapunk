// Motor de áudio sobre a Web Audio API: contexto, barramentos (modelo IEZA), mixagem dinâmica,
// espacialização 3D e controle de vozes. Tudo é sintetizado em tempo real (ver synth.js): o jogo
// não baixa nenhum arquivo de som.
//
//   música ──duckMusic──┐
//   vozes ──────────────┤
//   efeitos ─┬ mundo ───┼── master ── agudos suaves ── compressor ── mono? ── saída
//            ├ interface│
//            └ ambiente ┘ (duckAmb)
//   reverberação (convolução por arquétipo) volta no barramento "mundo"

const VOICE_CAP = 44; // vozes simultâneas no total
const HRTF_CAP = 8; // fontes com HRTF ao mesmo tempo (o resto usa equalpower, mais barato)

export class AudioEngine {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.ready = false;
    this.voices = 0;
    this.hrtf = 0;
    this.keys = new Map(); // chave -> { n, last }
    this.focused = true;
    this.onReady = null;
    this._unlock = () => this.unlock();
    for (const ev of ['pointerdown', 'keydown', 'touchstart', 'mousedown']) addEventListener(ev, this._unlock, { capture: true });
    addEventListener('blur', () => this._focus(false));
    addEventListener('focus', () => this._focus(true));
    document.addEventListener('visibilitychange', () => this._focus(!document.hidden));
    settings.onChange((k) => k.startsWith('audio.') && this.applySettings());
  }

  // o navegador só libera o som depois de um gesto do jogador
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC({ latencyHint: 'interactive' });
      } catch {
        return;
      }
      this._build();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    // os ouvintes de gesto ficam: se o navegador suspender o áudio (aba em segundo plano), o
    // próximo clique ou tecla religa
    if (!this.ready && this.ctx.state !== 'closed') {
      this.ready = true;
      this.onReady?.();
    }
  }

  get now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  _build() {
    const c = this.ctx;
    const g = (to) => {
      const n = c.createGain();
      if (to) n.connect(to);
      return n;
    };
    this.out = g(c.destination);
    this.mono = g(this.out);
    this.comp = c.createDynamicsCompressor();
    this.comp.connect(this.mono);
    this.shelf = c.createBiquadFilter();
    this.shelf.type = 'highshelf';
    this.shelf.frequency.value = 6000;
    this.shelf.connect(this.comp);
    this.master = g(this.shelf);
    this.focusGain = g(this.master);
    this.duckMusic = g(this.focusGain);
    this.music = g(this.duckMusic);
    this.voice = g(this.focusGain);
    this.sfx = g(this.focusGain);
    this.world = g(this.sfx);
    this.ui = g(this.sfx);
    this.duckAmb = g(this.sfx);
    this.amb = g(this.duckAmb);
    // reverberação
    this.verbIn = g();
    this.verb = c.createConvolver();
    this.verbOut = g(this.world);
    this.verbOut.gain.value = 0.55;
    this.verbIn.connect(this.verb);
    this.verb.connect(this.verbOut);
    this.setRoom('metropolis');
    // ruídos prontos
    const sr = c.sampleRate;
    this.white = this._noise(2, (b) => {
      for (let i = 0; i < b.length; i++) b[i] = Math.random() * 2 - 1;
    });
    this.pink = this._noise(3, (b) => {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < b.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        b[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
    });
    this.brown = this._noise(3, (b) => {
      let last = 0;
      for (let i = 0; i < b.length; i++) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        b[i] = last * 3.5;
      }
    });
    this.sr = sr;
    this.applySettings();
  }

  _noise(sec, fill) {
    const b = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * sec), this.ctx.sampleRate);
    fill(b.getChannelData(0));
    return b;
  }

  // sala acústica: resposta ao impulso gerada (cauda de ruído com decaimento e cor por arquétipo)
  setRoom(kind) {
    if (!this.ctx || this.room === kind) return;
    this.room = kind;
    const R = {
      metropolis: { t: 2.4, damp: 0.55, metal: 0, pre: 0.02 },
      favela: { t: 1.0, damp: 0.25, metal: 0, pre: 0.006 },
      citadel: { t: 3.4, damp: 0.75, metal: 0, pre: 0.035 },
      industrial: { t: 2.0, damp: 0.4, metal: 1, pre: 0.015 },
    }[kind] ?? { t: 2, damp: 0.5, metal: 0, pre: 0.02 };
    const c = this.ctx;
    const len = Math.floor(c.sampleRate * R.t);
    const ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let lp = 0;
      const pre = Math.floor(R.pre * c.sampleRate);
      for (let i = 0; i < len; i++) {
        const x = i / len;
        const n = Math.random() * 2 - 1;
        const k = R.damp * x + 0.05; // agudos somem antes dos graves
        lp += (n - lp) * (1 - Math.min(0.97, k));
        let v = lp * (1 - x) ** 2.2;
        if (R.metal) v *= 0.7 + 0.3 * Math.sin(i * 0.071 + ch) * Math.sin(i * 0.0173);
        d[i] = i < pre ? 0 : v;
      }
    }
    this.verb.buffer = ir;
  }

  applySettings() {
    if (!this.ctx) return;
    const s = this.settings;
    const t = this.now;
    const vol = (k) => (s.get(k) / 100) ** 1.6;
    this.master.gain.setTargetAtTime(vol('audio.master'), t, 0.05);
    this.music.gain.setTargetAtTime(vol('audio.music') * 0.55, t, 0.05);
    this.sfx.gain.setTargetAtTime(vol('audio.sfx'), t, 0.05);
    this.voice.gain.setTargetAtTime(vol('audio.voice'), t, 0.05);
    this.shelf.gain.value = s.get('audio.softHighs') ? -7 : 0;
    const dyn = [
      { th: -32, ratio: 8, knee: 10, makeup: 1.5 }, // compacta (noturno): tudo perto do mesmo volume
      { th: -20, ratio: 4, knee: 12, makeup: 1.15 },
      { th: -8, ratio: 2.5, knee: 6, makeup: 1 }, // ampla: só segura os picos
    ][s.get('audio.dynamic') ?? 1];
    this.comp.threshold.value = dyn.th;
    this.comp.ratio.value = dyn.ratio;
    this.comp.knee.value = dyn.knee;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.22;
    this.out.gain.value = dyn.makeup;
    // mono: soma os dois canais (quem ouve de um lado só não perde nada)
    const mono = !!s.get('audio.mono');
    this.mono.channelCount = mono ? 1 : 2;
    this.mono.channelCountMode = 'explicit';
    this.mono.channelInterpretation = 'speakers';
    this._focus(this.focused, true);
  }

  _focus(on, force = false) {
    if (this.focused === on && !force) return;
    this.focused = on;
    if (!this.ctx) return;
    if (on && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    const mute = !on && this.settings.get('audio.muteUnfocused');
    this.focusGain.gain.setTargetAtTime(mute ? 0 : 1, this.now, 0.15);
  }

  // abaixa música e ambiente para um sinal importante passar (dB negativos, segundos)
  duck(musicDb, ambDb, hold = 0.3, release = 0.6) {
    if (!this.ctx) return;
    const t = this.now;
    const m = 10 ** (musicDb / 20);
    const a = 10 ** (ambDb / 20);
    for (const [node, v] of [[this.duckMusic, m], [this.duckAmb, a]]) {
      const p = node.gain;
      p.cancelScheduledValues(t);
      p.setValueAtTime(Math.min(p.value, 1), t);
      p.linearRampToValueAtTime(Math.min(p.value, v), t + 0.04);
      p.setValueAtTime(Math.min(p.value, v), t + 0.04 + hold);
      p.linearRampToValueAtTime(1, t + 0.04 + hold + release);
    }
  }

  // limite por tipo de som: no máximo n tocando e um intervalo mínimo entre dois
  allow(key, max = 6, gap = 0) {
    if (!this.ready || this.voices >= VOICE_CAP) return false;
    let k = this.keys.get(key);
    if (!k) this.keys.set(key, (k = { n: 0, last: -1 }));
    const t = this.now;
    if (k.n >= max || t - k.last < gap) return false;
    k.n++;
    k.last = t;
    return k;
  }

  // Toca uma receita. opts: { bus, pos (Vector3), ref (m), max (m), key, cap, gap, pan, verb, hrtf, gain }
  // recipe(E, out, t) devolve a duração em segundos.
  play(recipe, opts = {}) {
    if (!this.ready || this.ctx.state !== 'running') return null;
    const c = this.ctx;
    let dist = 0;
    if (opts.pos && this.listenerPos) {
      dist = opts.pos.distanceTo(this.listenerPos);
      if (dist > (opts.max ?? 140)) return null;
    }
    const k = opts.key ? this.allow(opts.key, opts.cap ?? 6, opts.gap ?? 0) : this.voices < VOICE_CAP ? { n: 0 } : null;
    if (!k) return null;
    this.voices++;
    const t = c.currentTime + 0.005;
    const bus = opts.bus ? this[opts.bus] : this.world;
    const out = c.createGain();
    out.gain.value = opts.gain ?? 1;
    const nodes = [out];
    let tail = out;
    let usedHrtf = false;
    if (opts.pos) {
      // ar absorve agudos com a distância
      const air = c.createBiquadFilter();
      air.type = 'lowpass';
      air.frequency.value = Math.max(900, 20000 * Math.exp(-dist / 90));
      tail.connect(air);
      tail = air;
      nodes.push(air);
      const p = c.createPanner();
      usedHrtf = opts.hrtf !== false && this.hrtf < HRTF_CAP && dist < 40;
      if (usedHrtf) this.hrtf++;
      p.panningModel = usedHrtf ? 'HRTF' : 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = opts.ref ?? 3;
      p.rolloffFactor = opts.rolloff ?? 1;
      p.maxDistance = 10000;
      p.positionX.value = opts.pos.x;
      p.positionY.value = opts.pos.y;
      p.positionZ.value = opts.pos.z;
      tail.connect(p);
      tail = p;
      nodes.push(p);
    } else if (opts.pan) {
      const sp = c.createStereoPanner();
      sp.pan.value = opts.pan;
      tail.connect(sp);
      tail = sp;
      nodes.push(sp);
    }
    tail.connect(bus);
    const verb = (opts.verb ?? (opts.pos ? 0.25 : 0.08)) * (1 + Math.min(2, dist / 40));
    let send = null;
    if (verb > 0.01) {
      send = c.createGain();
      send.gain.value = Math.min(1.2, verb);
      tail.connect(send);
      send.connect(this.verbIn);
      nodes.push(send);
    }
    let dur = 0.5;
    try {
      dur = recipe(this, out, t, dist) ?? 0.5;
    } catch (err) {
      console.warn('[audio]', err);
    }
    setTimeout(() => {
      for (const n of nodes) n.disconnect();
      this.voices--;
      if (usedHrtf) this.hrtf--;
      if (k.n) k.n--;
    }, (dur + 0.25) * 1000);
    return out;
  }

  setListener(pos, fwd, up) {
    if (!this.ctx) return;
    const L = this.ctx.listener;
    this.listenerPos = pos;
    if (L.positionX) {
      const t = this.now;
      L.positionX.setTargetAtTime(pos.x, t, 0.02);
      L.positionY.setTargetAtTime(pos.y, t, 0.02);
      L.positionZ.setTargetAtTime(pos.z, t, 0.02);
      L.forwardX.setTargetAtTime(fwd.x, t, 0.02);
      L.forwardY.setTargetAtTime(fwd.y, t, 0.02);
      L.forwardZ.setTargetAtTime(fwd.z, t, 0.02);
      L.upX.setTargetAtTime(up.x, t, 0.02);
      L.upY.setTargetAtTime(up.y, t, 0.02);
      L.upZ.setTargetAtTime(up.z, t, 0.02);
    } else {
      L.setPosition(pos.x, pos.y, pos.z);
      L.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z);
    }
  }
}
