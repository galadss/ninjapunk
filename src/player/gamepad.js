// Controle (Xbox, DualSense/DualShock, Pro Controller e genéricos no mapeamento "standard" do
// navegador). Cada frame lê o controle e escreve teclas virtuais no mesmo Input do teclado, então o
// jogador, os cabos e o combate não sabem de onde veio o comando. Os analógicos viram movimento
// (input.stick) e câmera (input.dx/dy).
// A interface mostra os botões do último dispositivo usado (input.device: kbm | xbox | ps | nin).
//
// Mapa (posição física dos botões):
//   baixo: pular · direita: esquiva (segurar: agachar/slide) · esquerda: toque alterna pistola/pesada,
//   segurar recarrega · cima: toque corpo a corpo <-> arma de fogo, segurar linha de balanço
//   LB/RB ganchos · LT escudo (com arma de fogo: mira no ombro) · RT ataque · L3 corrida ninja · R3 trava no alvo (segurar troca o ombro)
//   L3+R3 juntos: mapa grande (nele o direcional escolhe e o botão de baixo caça)
//   direcional: habilidades 1-4 · View/Create/−: toque habilidade Z, segurar escalada livre
//   Menu/Options/+: toque habilidade X, segurar volta ao lobby
const HOLD = 0.3;
const DEAD = 0.18;

// rótulos por índice de botão (mapeamento standard)
const LABELS = {
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', '↑', '↓', '←', '→'],
  ps: ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Create', 'Options', 'L3', 'R3', '↑', '↓', '←', '→'],
  nin: ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '−', '+', 'LS', 'RS', '↑', '↓', '←', '→'],
};

// ação -> [botão do controle, tecla]
export const BINDINGS = {
  jump: [0, 'Espaço'],
  dodge: [1, 'C'],
  crouch: [1, 'Ctrl'],
  toggleRanged: [2, 'G'],
  reload: [2, 'G (segurar)'],
  toggleMelee: [3, 'F'],
  swapPart: [3, 'F (segurar perto da peça)'],
  swing: [3, 'R'],
  hookL: [4, 'Q'],
  hookR: [5, 'E'],
  shield: [6, 'Botão dir.'],
  attack: [7, 'Botão esq.'],
  sprint: [10, 'Shift'],
  lock: [11, 'Tab'],
  a1: [12, '1'],
  a2: [15, '2'],
  a3: [13, '3'],
  a4: [14, '4'],
  aZ: [8, 'Z'],
  climb: [8, 'T'],
  aX: [9, 'X'],
  lobby: [9, 'P'],
  cycle: [null, 'Roda'],
};

function kindOf(id) {
  if (/054c|playstation|dualsense|dualshock|wireless controller/i.test(id)) return 'ps';
  if (/057e|nintendo|pro controller|joy-con/i.test(id)) return 'nin';
  return 'xbox';
}

export function glyph(device, action) {
  const b = BINDINGS[action];
  if (!b) return '';
  if (device === 'kbm' || b[0] == null) return b[1];
  return LABELS[device][b[0]];
}

export class GamepadInput {
  constructor(input) {
    this.input = input;
    input.device = 'kbm';
    input.stick = { f: 0, r: 0 };
    this.prev = [];
    this.downT = [];
    this.held = new Set(); // teclas virtuais seguradas por este controle
    this.lookSens = 3.2; // rad/s com o analógico no máximo
    window.addEventListener('keydown', (e) => e.isTrusted && this._kbm());
    window.addEventListener('mousedown', (e) => e.isTrusted && this._kbm());
  }

  _kbm() {
    if (this.input.device !== 'kbm') this.input.device = 'kbm';
  }

  _set(code, on) {
    const inp = this.input;
    if (on && !this.held.has(code)) {
      this.held.add(code);
      inp.keys.add(code);
      inp.pressed.add(code);
    } else if (!on && this.held.has(code)) {
      this.held.delete(code);
      inp.keys.delete(code);
    }
  }

  _tap(code) {
    this.input.pressed.add(code);
  }

  poll(dt) {
    const inp = this.input;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let gp = null;
    for (const p of pads) if (p && p.connected && p.mapping === 'standard') { gp = p; break; }
    if (!gp) for (const p of pads) if (p && p.connected) { gp = p; break; }
    if (!gp || !inp.enabled) {
      for (const c of [...this.held]) this._set(c, false);
      inp.stick.f = inp.stick.r = 0;
      return;
    }
    const b = gp.buttons.map((x) => (typeof x === 'object' ? x.pressed || x.value > 0.4 : x > 0.4));
    const ax = gp.axes;
    const dz = (v) => (Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD));
    const lx = dz(ax[0] ?? 0);
    const ly = dz(ax[1] ?? 0);
    const rx = dz(ax[2] ?? 0);
    const ry = dz(ax[3] ?? 0);
    const any = b.some(Boolean) || Math.abs(lx) + Math.abs(ly) + Math.abs(rx) + Math.abs(ry) > 0;
    if (any) inp.device = kindOf(gp.id);
    if (inp.device === 'kbm') {
      for (const c of [...this.held]) this._set(c, false);
      inp.stick.f = inp.stick.r = 0;
      return;
    }
    inp.stick.f = -ly;
    inp.stick.r = lx;
    // câmera: curva quadrática para precisão no centro (px equivalentes do mouse)
    const k = (this.lookSens / 0.0025) * dt;
    inp.dx += Math.sign(rx) * rx * rx * k;
    inp.dy += Math.sign(ry) * ry * ry * k * 0.8;

    const edge = (i) => b[i] && !this.prev[i];
    const rel = (i) => !b[i] && this.prev[i];
    for (let i = 0; i < b.length; i++) {
      if (edge(i)) this.downT[i] = 0;
      else if (b[i]) this.downT[i] = (this.downT[i] ?? 0) + dt;
    }
    const heldFor = (i) => (b[i] ? this.downT[i] ?? 0 : 0);
    const held0 = (i) => this.downT[i] ?? 0;

    this._set('Space', b[0]);
    // esquiva no toque; segurando, agacha (slide/planar)
    if (edge(1)) this._tap('KeyC');
    this._set('ControlLeft', b[1] && heldFor(1) > 0.12);
    // G: o próprio combate mede toque/segurar
    this._set('KeyG', b[2]);
    // cima: toque F, segurar linha de balanço
    if (this.input.partNear) {
      // perto de uma peça no chão: o botão vira F segurado (toque alterna corpo a corpo, segurar troca)
      this._set('KeyF', b[3]);
      this._set('KeyR', false);
    } else {
      if (rel(3) && held0(3) < HOLD) this._tap('KeyF');
      this._set('KeyR', b[3] && heldFor(3) >= HOLD);
    }
    this._set('KeyQ', b[4]);
    this._set('KeyE', b[5]);
    this._set('Mouse2', b[6]);
    this._set('Mouse0', b[7]);
    // os dois analógicos juntos abrem o mapa (e não contam como corrida/trava)
    if ((edge(10) && b[11]) || (edge(11) && b[10])) {
      this._tap('KeyM');
      this.chord = true;
    }
    if (!b[10] && !b[11]) this.chord = false;
    if (edge(10) && !this.chord) this._tap('ShiftLeft');
    if (rel(11) && held0(11) < 0.45 && !this.chord) this._tap('Tab');
    if (b[11] && heldFor(11) >= 0.45 && heldFor(11) - dt < 0.45) this._tap('KeyV');
    this._set('Digit1', b[12]);
    this._set('Digit2', b[15]);
    this._set('Digit3', b[13]);
    this._set('Digit4', b[14]);
    if (rel(8) && held0(8) < HOLD) this._tap('KeyZ');
    if (b[8] && heldFor(8) >= HOLD && heldFor(8) - dt < HOLD) this._tap('KeyT');
    if (rel(9) && held0(9) < 0.5) this._tap('KeyX');
    if (b[9] && heldFor(9) >= 0.6 && heldFor(9) - dt < 0.6) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP' }));
    this.prev = b;
  }

  vibrate(strength = 0.5, ms = 80) {
    if (this.input.device === 'kbm') return;
    const gp = [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected);
    gp?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.6 }).catch?.(() => {});
  }
}
