// Navegação dos menus por teclado e controle (o mouse funciona sozinho).
//  - setas (ou D-pad / analógico esquerdo): move o foco para o item mais próximo naquela direção
//  - Enter / Espaço / A: ativa · Esc / B: volta · Q/E ou LB/RB: troca de aba
//  - analógico direito: entregue ao onLook (gira o personagem no editor)
// O GamepadInput do jogo para de ler o controle quando o jogo está sem input, então os menus leem
// o controle por conta própria aqui.
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), a[href], [data-nav]';
const DEAD = 0.45;

export class MenuNav {
  constructor({ getRoot, onBack, onTab, onLook, isActive }) {
    this.getRoot = getRoot; // () => elemento com os itens da tela atual
    this.onBack = onBack;
    this.onTab = onTab; // (dir) => void
    this.onLook = onLook; // (x, dt) => void
    this.isActive = isActive;
    this.prev = [];
    this.repeatT = 0;
    this.lastDir = null;
    this.usingPad = false;
    window.addEventListener('keydown', (e) => this._key(e), true);
    window.addEventListener('mousemove', () => document.body.classList.remove('pad-nav'));
  }

  items() {
    const root = this.getRoot();
    if (!root) return [];
    return [...root.querySelectorAll(FOCUSABLE)].filter((el) => {
      if (el.closest('.hidden, [hidden], [inert]')) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
  }

  focusFirst() {
    const root = this.getRoot();
    const pref = root?.querySelector('[data-autofocus]:not([disabled])') ?? this.items()[0];
    pref?.focus({ preventScroll: false });
  }

  _key(e) {
    if (!this.isActive()) return;
    const typing = e.target instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'color', 'button'].includes(e.target.type);
    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation(); // o Esc é do menu (não pode reabrir a pausa)
      if (typing) e.target.blur();
      else this.onBack?.();
      return;
    }
    if (typing || e.target instanceof HTMLSelectElement) return;
    const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.code];
    if (dir) {
      // range: esquerda/direita mudam o valor (comportamento nativo)
      if (e.target instanceof HTMLInputElement && e.target.type === 'range' && (dir === 'left' || dir === 'right')) return;
      e.preventDefault();
      this.move(dir);
    } else if (e.code === 'KeyQ' || e.code === 'KeyE') {
      if (this.onTab?.(e.code === 'KeyQ' ? -1 : 1)) e.preventDefault();
    }
  }

  move(dir) {
    const items = this.items();
    if (!items.length) return;
    const cur = document.activeElement;
    if (!items.includes(cur)) {
      this.focusFirst();
      return;
    }
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2;
    const ay = a.top + a.height / 2;
    let best = null;
    let bestScore = Infinity;
    for (const el of items) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2;
      const by = b.top + b.height / 2;
      const dx = bx - ax;
      const dy = by - ay;
      let main;
      let side;
      if (dir === 'up') [main, side] = [-dy, dx];
      else if (dir === 'down') [main, side] = [dy, dx];
      else if (dir === 'left') [main, side] = [-dx, dy];
      else [main, side] = [dx, dy];
      if (main <= 4) continue;
      const score = main + Math.abs(side) * 2.2;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (best) {
      best.focus();
      best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  _adjust(el, d) {
    if (el instanceof HTMLInputElement && el.type === 'range') {
      el.value = Number(el.value) + d * Number(el.step || 1);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    if (el instanceof HTMLSelectElement) {
      el.selectedIndex = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + d));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    return false;
  }

  // chamado todo quadro enquanto um menu está aberto
  poll(dt) {
    if (!this.isActive()) return;
    const gp = [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected);
    if (!gp) return;
    const b = gp.buttons.map((x) => x.pressed);
    const edge = (i) => b[i] && !this.prev[i];
    const ax = gp.axes[0] ?? 0;
    const ay = gp.axes[1] ?? 0;
    let dir = null;
    if (b[12] || ay < -DEAD) dir = 'up';
    else if (b[13] || ay > DEAD) dir = 'down';
    else if (b[14] || ax < -DEAD) dir = 'left';
    else if (b[15] || ax > DEAD) dir = 'right';
    const any = b.some(Boolean) || Math.abs(ax) > DEAD || Math.abs(ay) > DEAD;
    if (any) document.body.classList.add('pad-nav');
    if (dir) {
      this.repeatT -= dt;
      if (dir !== this.lastDir || this.repeatT <= 0) {
        const el = document.activeElement;
        if (!((dir === 'left' || dir === 'right') && this._adjust(el, dir === 'left' ? -1 : 1))) this.move(dir);
        this.repeatT = dir === this.lastDir ? 0.11 : 0.38;
      }
    }
    this.lastDir = dir;
    if (edge(0)) {
      const el = document.activeElement;
      if (el && el !== document.body && this.items().includes(el)) {
        if (el instanceof HTMLInputElement && el.type === 'checkbox') el.click();
        else if (el instanceof HTMLInputElement && el.type !== 'range') el.focus();
        else el.click();
      } else this.focusFirst();
    }
    if (edge(1) || edge(9)) this.onBack?.();
    if (edge(4)) this.onTab?.(-1);
    if (edge(5)) this.onTab?.(1);
    const rx = gp.axes[2] ?? 0;
    if (Math.abs(rx) > 0.2) this.onLook?.(rx, dt);
    this.prev = b;
  }
}
