import { glyph } from '../player/gamepad.js';

// Minimapa: canto da tela, gira com a câmera (sua direção sempre para cima), mostra ruas,
// jogadores, lançamentos aéreos e a trilha do hunt. M (ou os dois analógicos juntos) expande para
// o mapa grande, com o norte para cima, zoom na roda e a lista de jogadores: clique num jogador
// (ou escolha com o direcional e confirme) para caçá-lo. J caça o alvo travado ou na mira.
// Os blocos de rua vêm do worker de navegação em dois níveis de detalhe e ficam em cache.
const NEAR = { size: 256, res: 64 }; // 4 m/px
const FAR = { size: 1024, res: 64 }; // 16 m/px
const PAL = [
  [26, 18, 44, 255], // quarteirão
  [70, 78, 112, 255], // rua
  [120, 128, 160, 255], // calçada
  [20, 70, 120, 255], // canal
  [60, 20, 50, 255], // fronteira/energia
];

export class Minimap {
  constructor({ nav, camCtrl, input }) {
    this.nav = nav;
    this.camCtrl = camCtrl;
    this.input = input;
    this.tiles = new Map();
    this.queue = [];
    this.inflight = 0;
    this.open = false;
    this.zoom = 1500; // metros de lado no mapa grande
    this.sel = 0;
    this.root = document.createElement('div');
    this.root.className = 'minimap';
    this.root.innerHTML = '<canvas width="220" height="220"></canvas><div class="mm-n">N</div><div class="mm-hint"></div>';
    document.body.appendChild(this.root);
    this.small = this.root.querySelector('canvas');
    this.north = this.root.querySelector('.mm-n');
    this.hint = this.root.querySelector('.mm-hint');
    this.big = document.createElement('div');
    this.big.className = 'bigmap';
    this.big.innerHTML = '<canvas></canvas><div class="bm-side"><div class="bm-title">JOGADORES</div><div class="bm-list"></div><div class="bm-help"></div></div>';
    document.body.appendChild(this.big);
    this.bigCanvas = this.big.querySelector('canvas');
    this.list = this.big.querySelector('.bm-list');
    this.help = this.big.querySelector('.bm-help');
    this.onHunt = null;
    this.bigCanvas.addEventListener('wheel', (e) => {
      this.zoom = Math.min(6000, Math.max(300, this.zoom * (1 + Math.sign(e.deltaY) * 0.15)));
      e.preventDefault();
    }, { passive: false });
    this.bigCanvas.addEventListener('click', (e) => this._clickMap(e));
    this.list.addEventListener('click', (e) => {
      const row = e.target.closest('[data-i]');
      if (row) this._hunt(Number(row.dataset.i));
    });
    this.visible = false;
  }

  show(on) {
    this.visible = on;
    this.root.style.display = on ? '' : 'none';
    if (!on) this.setOpen(false);
  }

  setOpen(on) {
    if (on === this.open) return;
    this.open = on;
    this.big.classList.toggle('on', on);
    if (on) document.exitPointerLock?.();
  }

  // ---------- blocos ----------
  _tile(lod, tx, tz) {
    const key = `${lod.size}:${tx}:${tz}`;
    let t = this.tiles.get(key);
    if (!t) {
      t = { canvas: null, x0: tx * lod.size, z0: tz * lod.size, size: lod.size, used: 0 };
      this.tiles.set(key, t);
      this.queue.push({ t, lod });
    }
    t.used = performance.now();
    return t;
  }

  _pump() {
    while (this.inflight < 2 && this.queue.length) {
      const { t, lod } = this.queue.shift();
      this.inflight++;
      this.nav.tile(t.x0, t.z0, lod.size, lod.res).then((r) => {
        this.inflight--;
        const c = document.createElement('canvas');
        c.width = c.height = lod.res;
        const ctx = c.getContext('2d');
        const img = ctx.createImageData(lod.res, lod.res);
        for (let i = 0; i < r.data.length; i++) img.data.set(PAL[r.data[i]] ?? PAL[0], i * 4);
        ctx.putImageData(img, 0, 0);
        t.canvas = c;
      }).catch(() => {
        this.inflight--;
      });
    }
    // limpa cache velho
    if (this.tiles.size > 500) {
      const now = performance.now();
      for (const [k, t] of this.tiles) if (now - t.used > 20000 && t.canvas) this.tiles.delete(k);
    }
  }

  _drawTiles(ctx, cx, cz, half, lod) {
    const t0x = Math.floor((cx - half) / lod.size);
    const t1x = Math.floor((cx + half) / lod.size);
    const t0z = Math.floor((cz - half) / lod.size);
    const t1z = Math.floor((cz + half) / lod.size);
    // atrás: nível grosso; na frente: o detalhado quando já chegou
    for (let tz = t0z; tz <= t1z; tz++) for (let tx = t0x; tx <= t1x; tx++) {
      const t = this._tile(lod, tx, tz);
      if (t.canvas) ctx.drawImage(t.canvas, t.x0, t.z0, t.size, t.size);
      else if (lod === NEAR) {
        const ft = this._tile(FAR, Math.floor(t.x0 / FAR.size), Math.floor(t.z0 / FAR.size));
        if (ft.canvas) {
          const s = FAR.res / FAR.size;
          ctx.drawImage(ft.canvas, (t.x0 - ft.x0) * s, (t.z0 - ft.z0) * s, t.size * s, t.size * s, t.x0, t.z0, t.size, t.size);
        }
      }
    }
  }

  // ---------- desenho ----------
  update(dt, { me, actors, hunt, drops, device }) {
    if (!this.visible) return;
    this.actors = actors.filter((a) => a !== me);
    this.me = me;
    this.hunt = hunt;
    if (this.input.takePress('KeyM')) this.setOpen(!this.open);
    if (this.open) {
      if (this.input.takePress('Escape')) this.setOpen(false);
      // controle: direcional esquerda/direita escolhe, pular confirma
      const n = this.actors.length;
      if (n) {
        if (this.input.takePress('Digit2')) this.sel = (this.sel + 1) % n;
        if (this.input.takePress('Digit4')) this.sel = (this.sel + n - 1) % n;
        if (this.input.takePress('Space')) this._hunt(this.sel);
      }
    }
    this._pump();
    const p = me.pos;
    // pequeno: gira com a câmera, 300 m de lado
    const ctx = this.small.getContext('2d');
    const W = this.small.width;
    const side = 320;
    const k = W / side;
    ctx.save();
    ctx.fillStyle = '#120a22';
    ctx.fillRect(0, 0, W, W);
    ctx.translate(W / 2, W / 2);
    ctx.scale(k, k);
    // tela para cima = direção da câmera: (-sin yaw, -cos yaw) no mundo
    ctx.rotate(this.camCtrl.yaw);
    ctx.translate(-p.x, -p.z);
    ctx.imageSmoothingEnabled = false;
    this._drawTiles(ctx, p.x, p.z, side * 0.75, NEAR);
    this._drawWorld(ctx, k, drops, false);
    ctx.restore();
    this._drawSelf(ctx, W / 2, W / 2, 0);
    this.north.style.transform = `translate(-50%, -50%) rotate(${this.camCtrl.yaw}rad) translateY(-${W / 2 - 10}px) rotate(${-this.camCtrl.yaw}rad)`;
    const label = device === 'kbm' ? 'M' : `${glyph(device, 'sprint')}+${glyph(device, 'lock')}`;
    const h = hunt.target ? `${hunt.target.fighter.name} · ${Math.round(hunt.remaining(p))} m` : `${label} mapa`;
    if (this.hint.textContent !== h) this.hint.textContent = h;

    if (this.open) this._drawBig(p, drops, device);
  }

  _drawWorld(ctx, k, drops, big) {
    const hunt = this.hunt;
    // mapa finito: a cúpula
    const ar = this.arena;
    if (ar) {
      ctx.strokeStyle = '#40e8ff';
      ctx.lineWidth = (big ? 4 : 3) / k;
      ctx.shadowColor = '#40e8ff';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(ar.x, ar.z, ar.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    // Rei da montanha: a colina (dourada) e a próxima (piscando)
    const ob = this.objective;
    if (ob?.hill) {
      const blink = Math.sin(performance.now() / 120) > 0;
      const mark = (h, color) => {
        const r = Math.max(h.r, (big ? 7 : 6) / k);
        ctx.strokeStyle = ctx.fillStyle = color;
        ctx.lineWidth = (big ? 3 : 2.5) / k;
        ctx.shadowColor = color;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(h.x, h.z, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 0.35;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;
      };
      mark(ob.hill, ob.contested ? '#ff2050' : '#ffc23a');
      if (ob.next && blink) mark(ob.next, '#ff2bd6');
    }
    // trilha
    const path = hunt.path;
    if (hunt.target && path.length >= 4) {
      ctx.strokeStyle = '#ff2bd6';
      ctx.lineWidth = (big ? 3 : 2.5) / k;
      ctx.shadowColor = '#ff2bd6';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.moveTo(path[0], path[1]);
      for (let i = 2; i < path.length; i += 2) ctx.lineTo(path[i], path[i + 1]);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    for (const d of drops) {
      ctx.fillStyle = d.kind === 'drop' ? '#ff2bd6' : d.kind === 'ammo' ? '#ff9a1a' : d.kind === 'heal' ? '#40ff90' : d.kind === 'shield' ? '#40e8ff' : d.kind === 'part' ? '#b6ff3a' : '#ffd21a';
      const r = (d.kind === 'drop' ? 5 : 2.2) / k;
      if (d.kind !== 'drop' && !big) continue;
      ctx.fillRect(d.x - r, d.z - r, 2 * r, 2 * r);
    }
    this.actors.forEach((a, i) => {
      if (a.fighter.dead) return;
      const hunted = hunt.target === a;
      const king = !!this.objective?.holder && a.netId === this.objective.holder; // quem está na colina fica marcado
      const r = (hunted || king ? 6 : 4.2) / k;
      ctx.fillStyle = hunted ? '#ff2bd6' : king ? '#ffc23a' : a.ally ? '#00e5ff' : '#ff3050';
      ctx.beginPath();
      ctx.arc(a.pos.x, a.pos.z, r, 0, Math.PI * 2);
      ctx.fill();
      if (big && i === this.sel) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2 / k;
        ctx.beginPath();
        ctx.arc(a.pos.x, a.pos.z, r * 2, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (big) {
        ctx.save();
        ctx.translate(a.pos.x, a.pos.z);
        ctx.scale(1 / k, 1 / k);
        ctx.fillStyle = '#ffd0d8';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText(a.fighter.name, 8, 4);
        ctx.restore();
      }
    });
  }

  _drawSelf(ctx, x, y, rot) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = '#00e5ff';
    ctx.shadowColor = '#00e5ff';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(6, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawBig(p, drops, device) {
    const c = this.bigCanvas;
    const rect = c.getBoundingClientRect();
    if (c.width !== Math.round(rect.width) || c.height !== Math.round(rect.height)) {
      c.width = Math.round(rect.width);
      c.height = Math.round(rect.height);
    }
    const ctx = c.getContext('2d');
    const k = Math.min(c.width, c.height) / this.zoom;
    this.bigView = { cx: p.x, cz: p.z, k, w: c.width, h: c.height };
    ctx.save();
    ctx.fillStyle = '#0c0718';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.translate(c.width / 2, c.height / 2);
    ctx.scale(k, k);
    ctx.translate(-p.x, -p.z);
    ctx.imageSmoothingEnabled = false;
    const half = Math.max(c.width, c.height) / k / 2;
    this._drawTiles(ctx, p.x, p.z, half, this.zoom > 2500 ? FAR : NEAR);
    this._drawWorld(ctx, k, drops, true);
    ctx.restore();
    // você: seta na direção da câmera (norte para cima)
    this._drawSelf(ctx, c.width / 2, c.height / 2, -this.camCtrl.yaw);
    // lista
    const rows = this.actors.map((a, i) => {
      const d = Math.round(a.pos.distanceTo(p));
      const on = this.hunt.target === a;
      return `<div class="bm-row ${on ? 'on' : ''} ${i === this.sel ? 'sel' : ''} ${a.fighter.dead ? 'dead' : ''}" data-i="${i}"><b>${esc(a.fighter.name)}</b><span>${a.fighter.dead ? 'caído' : `${d} m`}</span><em>${on ? 'CAÇANDO' : 'CAÇAR'}</em></div>`;
    }).join('') || '<div class="bm-empty">ninguém por perto</div>';
    if (rows !== this._rows) this.list.innerHTML = this._rows = rows;
    const help = device === 'kbm'
      ? 'Clique num jogador para caçar · roda: zoom · M ou Esc fecha · J caça o alvo na mira'
      : `${glyph(device, 'a4')} ${glyph(device, 'a2')} escolhe · ${glyph(device, 'jump')} caça · ${glyph(device, 'sprint')}+${glyph(device, 'lock')} fecha`;
    if (this.help.textContent !== help) this.help.textContent = help;
  }

  _clickMap(e) {
    const v = this.bigView;
    if (!v) return;
    const r = this.bigCanvas.getBoundingClientRect();
    const x = (e.clientX - r.left - v.w / 2) / v.k + v.cx;
    const z = (e.clientY - r.top - v.h / 2) / v.k + v.cz;
    let best = -1;
    let bd = 14 / v.k;
    this.actors.forEach((a, i) => {
      const d = Math.hypot(a.pos.x - x, a.pos.z - z);
      if (d < bd && !a.fighter.dead) {
        bd = d;
        best = i;
      }
    });
    if (best >= 0) this._hunt(best);
  }

  _hunt(i) {
    const a = this.actors[i];
    if (!a || a.fighter.dead) return;
    this.sel = i;
    this.onHunt?.(a);
  }
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}
