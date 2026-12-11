// Teclado + mouse (pointer lock ao clicar, arrastar como alternativa; travado, os botões
// disparam os ganchos) + scroll.
export class Input {
  constructor(dom) {
    this.dom = dom;
    this.keys = new Set();
    this.pressed = new Set(); // bordas de descida (consumidas por frame)
    this.dx = 0;
    this.dy = 0;
    this.wheel = 0;
    this.dragging = false;
    this.onToggleHud = null;

    this.enabled = true; // falso no lobby: teclas não movem o personagem
    window.addEventListener('keydown', (e) => {
      if (!this.enabled || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
      if (e.code === 'KeyH' && !e.repeat && this.onToggleHud) this.onToggleHud();
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (e.code === 'ControlLeft' || e.code === 'ControlRight') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('pointerdown', (e) => {
      // com o mouse travado, os botões viram ganchos (Mouse0 = esquerdo, Mouse2 = direito)
      if (document.pointerLockElement === dom) {
        const code = `Mouse${e.button}`;
        this.keys.add(code);
        this.pressed.add(code);
        e.preventDefault();
        return;
      }
      this.dragging = true;
      if (document.pointerLockElement !== dom && dom.requestPointerLock) {
        try {
          const p = dom.requestPointerLock();
          if (p && p.catch) p.catch(() => {});
        } catch {
          /* pointer lock indisponível: segue com arrastar */
        }
      }
      e.preventDefault();
    });
    window.addEventListener('pointerup', (e) => {
      this.dragging = false;
      this.keys.delete(`Mouse${e.button}`);
    });
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === dom || this.dragging) {
        this.dx += e.movementX || 0;
        this.dy += e.movementY || 0;
      }
    });
    dom.addEventListener(
      'wheel',
      (e) => {
        this.wheel += Math.sign(e.deltaY);
        e.preventDefault();
      },
      { passive: false },
    );
  }

  down(...codes) {
    return codes.some((c) => this.keys.has(c));
  }

  // true uma única vez por toque de tecla
  takePress(code) {
    if (!this.pressed.has(code)) return false;
    this.pressed.delete(code);
    return true;
  }

  endFrame() {
    this.pressed.clear();
  }

  consumeMouse() {
    const r = { dx: this.dx, dy: this.dy, wheel: this.wheel };
    this.dx = this.dy = this.wheel = 0;
    return r;
  }
}
