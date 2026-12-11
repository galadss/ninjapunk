import { glyph } from '../player/gamepad.js';

// Indicador dos ganchos ao lado da mira: uma marca à esquerda (gancho Q / L1) e outra à direita
// (gancho E / R1). Apagada = o raio daquele gancho não acha parede no alcance; acesa na cor do cabo =
// dá para prender (com a distância embaixo); cheia = gancho preso.
const SIDES = [
  { cls: 'l', action: 'hookL' },
  { cls: 'r', action: 'hookR' },
];

export class HookIndicator {
  constructor(parent = document.body) {
    this.root = document.createElement('div');
    this.root.className = 'hookind';
    this.marks = SIDES.map(({ cls }) => {
      const e = document.createElement('div');
      e.className = `hk ${cls}`;
      e.innerHTML = '<i></i><kbd></kbd><span></span>';
      this.root.appendChild(e);
      return { e, key: e.querySelector('kbd'), dist: e.querySelector('span'), state: '', d: -1 };
    });
    parent.appendChild(this.root);
    this.device = null;
    this.visible = true;
  }

  show(on) {
    if (on === this.visible) return;
    this.visible = on;
    this.root.style.display = on ? '' : 'none';
  }

  update(cables, device = 'kbm') {
    if (!this.visible) return;
    if (device !== this.device) {
      this.device = device;
      SIDES.forEach((s, i) => (this.marks[i].key.textContent = glyph(device, s.action)));
    }
    for (let i = 0; i < 2; i++) {
      const m = this.marks[i];
      const hk = cables.hooks[i];
      const aim = cables.aim[i];
      const state = hk.attached ? 'on' : aim.ok ? 'ok' : '';
      if (state !== m.state) {
        m.state = state;
        m.e.className = `hk ${SIDES[i].cls} ${state}`;
      }
      const d = state === 'ok' ? Math.round(aim.dist) : -1;
      if (d !== m.d) {
        m.d = d;
        m.dist.textContent = d > 0 ? `${d} m` : '';
      }
    }
  }
}
