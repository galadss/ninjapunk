// Giro da prévia do personagem, com um toggle "Automático / Manual" embaixo do modelo.
//
// Troca inteligente entre os dois modos:
//  - Automático: gira devagar sozinho. Ao passar o mouse por cima, desacelera (você está olhando).
//    Ao arrastar, o giro automático pausa; soltando com um "peteleco", o modelo segue no embalo e
//    para com atrito. Depois de alguns segundos sem mexer, volta a girar suavemente (sem tranco).
//    Quanto mais você mexe seguidas vezes, mais tempo ele espera antes de voltar (2,5 s → 6 s → 12 s);
//    depois de meio minuto sem mexer, a espera volta ao normal.
//  - Manual: só gira quando você arrasta (com embalo e atrito). Duplo clique deixa de frente.
//  - Nos dois modos, escolher uma peça vira o modelo para mostrá-la (braço direito, esquerdo,
//    cabeça, pernas). No automático ele segura essa vista um tempo e depois volta a girar; no
//    manual ele fica parado ali.
//  - A escolha do modo fica salva (Opções › preview.autoSpin).
const AUTO_SPEED = 0.35; // rad/s
const HOVER_SPEED = 0.12;
const FRONT = 0.35; // leve três-quartos

// ângulo que mostra cada parte para a câmera (o modelo olha para +Z; braço direito fica em −X)
export const FOCUS = {
  front: { yaw: FRONT, label: 'de frente' },
  body: { yaw: FRONT, label: 'corpo inteiro' },
  head: { yaw: 0.2, label: 'cabeça e tronco' },
  armR: { yaw: 0.95, label: 'braço direito' },
  armL: { yaw: -0.95, label: 'braço esquerdo' },
  legs: { yaw: 0.55, label: 'pernas' },
  back: { yaw: Math.PI, label: 'costas' },
};

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class SpinControl {
  constructor({ canvas, bar, settings, yaw = FRONT }) {
    this.canvas = canvas;
    this.settings = settings;
    this.yaw = yaw;
    this.vel = 0;
    this.auto = settings ? settings.get('preview.autoSpin') : true;
    this.holdUntil = 0;
    this.focusT = null; // { yaw, until, label }
    this.dragging = false;
    this.hover = false;
    this.touches = []; // instantes das últimas interações (espera adaptativa)
    this._samples = [];
    this._status = '';
    this._buildBar(bar);
    this._bindPointer();
    settings?.onChange((k, v) => k === 'preview.autoSpin' && this._applyMode(v, false));
  }

  // ---------- modo ----------
  setAuto(on) {
    this.settings ? this.settings.set('preview.autoSpin', on) : this._applyMode(on, true);
  }

  _applyMode(on) {
    this.auto = on;
    this.holdUntil = 0; // ligou o automático: volta a girar já, com rampa suave
    this.touches.length = 0;
    if (!on) this.focusT = null;
    this._renderBar();
  }

  // ---------- foco numa peça ----------
  focus(part, ms = 3500) {
    const f = FOCUS[part];
    if (!f) return;
    // escolhe a volta mais curta a partir do ângulo atual
    const target = this.yaw + wrap(f.yaw - this.yaw);
    this.focusT = { yaw: target, until: performance.now() + ms, label: f.label, part };
    this.vel = 0;
  }

  // analógico/teclas: gira na mão sem precisar de mouse (conta como interação)
  nudge(radPerSec, dt) {
    if (!radPerSec) return;
    this.focusT = null;
    this.yaw += radPerSec * dt;
    this.vel = radPerSec * 0.6;
    this._touched();
  }

  // ---------- quadro ----------
  update(dt) {
    const now = performance.now();
    if (this.dragging) {
      // yaw já vem do ponteiro
    } else if (this.focusT) {
      const k = 1 - Math.exp(-dt * 5);
      this.yaw += (this.focusT.yaw - this.yaw) * k;
      this.vel = 0;
      if (this.auto && now > this.focusT.until) {
        this.focusT = null;
        this.holdUntil = now; // retoma com rampa
      }
    } else if (this.auto && now >= this.holdUntil) {
      const want = this.hover ? HOVER_SPEED : AUTO_SPEED;
      this.vel += (want - this.vel) * (1 - Math.exp(-dt * 1.4));
      this.yaw += this.vel * dt;
    } else {
      this.vel *= Math.exp(-dt * 2.6); // embalo com atrito
      if (Math.abs(this.vel) < 0.002) this.vel = 0;
      this.yaw += this.vel * dt;
    }
    this._tickStatus(now);
    return this.yaw;
  }

  // ---------- ponteiro ----------
  _bindPointer() {
    const c = this.canvas;
    let lastX = 0;
    c.addEventListener('pointerenter', () => (this.hover = true));
    c.addEventListener('pointerleave', () => (this.hover = false));
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.dragging = true;
      this.focusT = null;
      this.vel = 0;
      lastX = e.clientX;
      this._samples = [[performance.now(), this.yaw]];
      c.setPointerCapture(e.pointerId);
      c.classList.add('grabbing');
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.yaw += (e.clientX - lastX) * 0.01;
      lastX = e.clientX;
      const now = performance.now();
      this._samples.push([now, this.yaw]);
      while (this._samples.length > 2 && now - this._samples[0][0] > 90) this._samples.shift();
    });
    const up = () => {
      if (!this.dragging) return;
      this.dragging = false;
      c.classList.remove('grabbing');
      // velocidade do peteleco nos últimos ~90 ms
      const s = this._samples;
      const now = performance.now();
      if (s.length >= 2 && now - s[s.length - 1][0] < 60) {
        const [t0, y0] = s[0];
        const [t1, y1] = s[s.length - 1];
        this.vel = Math.max(-7, Math.min(7, ((y1 - y0) / Math.max(16, t1 - t0)) * 1000));
      }
      this._touched();
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('dblclick', () => this.focus('front', 4000));
  }

  _touched() {
    const now = performance.now();
    this.touches = this.touches.filter((t) => now - t < 30000);
    this.touches.push(now);
    const n = this.touches.filter((t) => now - t < 20000).length;
    this.holdUntil = now + (n >= 6 ? 12000 : n >= 3 ? 6000 : 2500);
  }

  // ---------- toggle ----------
  _buildBar(bar) {
    this.bar = bar;
    if (!bar) return;
    bar.classList.add('spin-bar');
    bar.innerHTML = `
      <div class="spin-toggle" role="radiogroup" aria-label="Giro do personagem">
        <button type="button" data-spin="auto" role="radio"><span class="ic">⟳</span>Automático</button>
        <button type="button" data-spin="manual" role="radio"><span class="ic">✋</span>Manual</button>
        <i class="knob"></i>
      </div>
      <div class="spin-st"><i class="ring"></i><span></span></div>`;
    this.stEl = bar.querySelector('.spin-st span');
    this.ringEl = bar.querySelector('.spin-st .ring');
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-spin]');
      if (b) this.setAuto(b.dataset.spin === 'auto');
    });
    this._renderBar();
  }

  _renderBar() {
    if (!this.bar) return;
    this.bar.classList.toggle('manual', !this.auto);
    for (const b of this.bar.querySelectorAll('[data-spin]')) {
      const on = (b.dataset.spin === 'auto') === this.auto;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on);
    }
    this._status = '';
  }

  _tickStatus(now) {
    if (!this.stEl) return;
    let txt;
    let wait = 0;
    if (this.dragging) txt = 'girando na mão';
    else if (this.focusT) txt = `mostrando ${this.focusT.label}`;
    else if (!this.auto) txt = 'arraste para girar · duplo clique: de frente';
    else if (now < this.holdUntil) {
      const s = Math.ceil((this.holdUntil - now) / 1000);
      txt = `pausado · volta a girar em ${s} s`;
      wait = Math.max(0, Math.min(1, (this.holdUntil - now) / 12000));
    } else txt = this.hover ? 'devagar enquanto você olha' : 'girando sozinho · arraste para pausar';
    if (txt !== this._status) {
      this._status = txt;
      this.stEl.textContent = txt;
      this.bar.classList.toggle('waiting', wait > 0);
    }
    if (wait > 0) this.ringEl.style.setProperty('--p', `${Math.round((1 - (this.holdUntil - now) / Math.max(1, this.holdUntil - (this.touches.at(-1) ?? now))) * 100)}%`);
  }
}
