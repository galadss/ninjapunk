// Onomatopeias estilo mangá (katakana + português) presas ao lugar do som, e o indicador visual de
// som (setas na borda da tela para o que acontece fora de vista). Servem de estética e de legenda:
// quem joga sem som (ou não ouve) recebe a mesma informação. Opções > Áudio > Acessibilidade.
import { Vector3 } from 'three';
import { sfx } from '../audio/bus.js';

const MELEE = {
  blade: ['ザン', 'ZAN!'], dual: ['シュバ', 'SHUBA!'], great: ['ドン', 'DOOM!'], staff: ['バシッ', 'PÁ!'],
  chain: ['ジャラ', 'CHAK!'], claw: ['ザシュ', 'ZASH!'], spear: ['ズバッ', 'ZUP!'], fan: ['ヒュン', 'FYUN!'],
};
const SHOT = {
  revolver: ['バン', 'BLAM!'], shotgun: ['ドバン', 'BLAM!'], railgun: ['ズドン', 'ZDOOM!'], rocket: ['シュー', 'FSHHH'],
  gravity: ['ヴォン', 'VWOMM'], minigun: ['ダダダ', 'RATATÁ'], taser: ['ビリッ', 'BZZT!'], arc: ['バチッ', 'BZZT!'],
  flamer: ['ゴォ', 'FWOOSH'], laser: ['ジー', 'ZIIIN'], plasma: ['ピュン', 'PEW!'], pulse: ['ピュン', 'PEW!'],
  crossbow: ['ビュン', 'TWANG'], disc: ['ヴン', 'VUUM'], grenade: ['ポン', 'PLOC'], vespa: ['タタタ', 'TRRRT'],
  needler: ['プス', 'PFFT'], ricochet: ['キュン', 'PIUM!'], flare: ['ボッ', 'FSSS'], seeker: ['ピッ', 'BWIP'],
};
const HEAVY_SHOTS = new Set(['revolver', 'shotgun', 'railgun', 'rocket', 'gravity', 'minigun']);
const ABIL = {
  nova: ['ドォン', 'BOOM!'], blink: ['シュッ', 'VUPT!'], dash: ['ギュン', 'VRUUM!'], heal: ['キラッ', '+VIDA'],
  stealth: ['スッ', '...'], scan: ['ピーン', 'PING'], barrier: ['ガキン', 'CLANG'], leap: ['ビョン', 'BOING!'],
  turret: ['ガシャ', 'CLAK'], decoy: ['ブン', 'BZZ'], grab: ['グイッ', 'PUXA!'], mine: ['カチ', 'TIC TIC'],
  smoke: ['プシュー', 'PSSSH'], reflect: ['キィン', 'TING'], buff: ['ゴゴゴ', 'VRRM'], shieldUp: ['ブォン', 'VUMM'],
};
const _v = new Vector3();
const _c = new Vector3();

export class Onomato {
  constructor({ camera, settings }) {
    this.camera = camera;
    this.settings = settings;
    this.items = [];
    this.arrows = [];
    this.cool = new Map();
    this.on = false;
    this.me = null;
    this.root = document.createElement('div');
    this.root.id = 'onomato';
    document.body.appendChild(this.root);
    injectCss();
    sfx.on((t, d) => this._on(t, d));
  }

  get mode() {
    return this.settings.get('audio.onomato') ?? 1;
  }

  _ok(key, gap) {
    const now = performance.now();
    if (now - (this.cool.get(key) ?? 0) < gap * 1000) return false;
    this.cool.set(key, now);
    return true;
  }

  _on(type, d) {
    if (!this.on) return;
    const m = this.mode;
    const me = this.me;
    switch (type) {
      case 'hit': {
        const { src, tgt, h, r } = d;
        const at = tgt.chest ? tgt.chest(_c).clone() : tgt.pos.clone();
        if (r?.parried) return this.pop(at, ['キン', 'KIIN!'], 'gold', 1.25);
        if (r?.broke) this.pop(at, ['パリン', 'PRANG!'], 'cyan', 1.1);
        if (r && r.blocked && r.dealt <= 0) return this._ok('blk' + tgt.fighter?.id, 0.25) && this.pop(at, ['ガン', 'GAN!'], 'cyan', 0.9);
        if (r && r.dealt <= 0) return;
        if (h.kind === 'melee') {
          const txt = MELEE[src?.fighter?.stats?.melee?.kind] ?? MELEE.blade;
          this.pop(at, txt, h.crit ? 'red' : 'white', h.heavy ? 1.35 : 1);
        } else if (m === 2 && h.crit && this._ok('crit', 0.3)) this.pop(at, ['ガキッ', 'CRÍTICO!'], 'red', 0.9);
        if (tgt !== me) this._viz(at, 'golpe', 40);
        break;
      }
      case 'fire': {
        const w = d.w;
        const heavy = HEAVY_SHOTS.has(w.id);
        if (!d.a.local) this._viz(d.a.pos, 'tiro', 90);
        if (m < 2 && !heavy) return;
        const gap = w.rate > 6 ? 0.6 : 0.12;
        if (!this._ok('shot' + d.a.fighter?.id, gap)) return;
        this.pop(d.a.chest ? d.a.chest(_c).clone().setY(_c.y + 0.4) : d.a.pos, SHOT[w.id] ?? ['バン', 'BANG'], d.a.local ? 'cyan' : 'orange', heavy ? 1.1 : 0.75);
        break;
      }
      case 'explode':
        this.pop(d.at, ['ドカーン', 'KABUM!'], 'orange', 1.6);
        this._viz(d.at, 'explosão', 140);
        break;
      case 'vortex':
        this.pop(d.at, ['ギュウン', 'VWOOM'], 'violet', 1.2);
        break;
      case 'partBroken':
        this.pop(d.a.chest(_c).clone().setY(_c.y + 0.3), ['バキッ', 'KRAK!'], 'red', 1.3);
        break;
      case 'kill':
        if (d.tgt) this.pop(d.tgt.chest ? d.tgt.chest(_c).clone().setY(_c.y + 0.8) : d.tgt.pos, ['撃破', 'ABATIDO!'], 'red', 1.3);
        break;
      case 'leapImpact':
        this.pop(d.a.pos.clone().setY(d.a.pos.y + 0.4), ['ズドン', 'TUM!'], 'orange', 1.3);
        break;
      case 'ability': {
        const t = ABIL[d.fx.type];
        if (!d.a.local) this._viz(d.a.pos, 'habilidade', 60);
        if (!t || (m < 2 && d.fx.type !== 'nova')) return;
        this.pop(d.a.chest(_c).clone().setY(_c.y + 0.5), t, d.a.local ? 'cyan' : 'violet', 1);
        break;
      }
      case 'move': {
        if (m < 2) return;
        const a = this._actorOf(d.pl);
        const local = a ? a.local : d.pl === me?.player;
        const at = d.pl.position.clone().setY(d.pl.position.y + 1.4);
        if (d.ev === 'gancho' || d.ev === 'balanço') local && this.pop(at, ['ガチッ', 'TCHAK!'], 'cyan', 0.8);
        else if (d.ev === 'esquiva') this.pop(at, ['シュッ', 'VUPT!'], local ? 'cyan' : 'white', 0.9);
        else if (d.ev === 'bullet jump') this.pop(at, ['ビュン', 'FIUUU!'], 'cyan', 0.9);
        else if (d.ev === 'salto duplo' && local) this.pop(at, ['ボッ', 'FUP!'], 'cyan', 0.7);
        break;
      }
      case 'land':
        if (m === 2 && d.impact > 18) this.pop(d.pl.position.clone().setY(d.pl.position.y + 0.3), ['ズン', 'TUM!'], 'white', 0.8 + Math.min(0.6, d.impact / 60));
        break;
      case 'step': {
        if (d.pl === me?.player) return;
        const p = d.pl.position;
        const near = me && p.distanceTo(me.pos) < 14;
        if (!near) return;
        if (m === 2 && this._ok('st' + d.pl.rig?.root?.id, 0.45)) this.pop(p.clone().setY(p.y + 0.15), ['タッ', 'tak'], 'dim', 0.55);
        this._viz(p, 'passos', 14);
        break;
      }
      case 'pickup':
        if (m === 2 && me) this.pop(me.chest(_c).clone().setY(_c.y + 0.7), ['ピロン', 'PEGOU!'], 'gold', 0.8);
        break;
    }
  }

  _actorOf(pl) {
    return this.actors?.find((a) => a.player === pl) ?? null;
  }

  // texto na posição do mundo: [japonês, português], cor, tamanho
  pop(pos, [jp, lat], tone = 'white', size = 1) {
    if (this.mode === 0 || !pos) return false;
    const cam = this.camera;
    if (this.me && pos.distanceTo(cam.position) > 70) return false;
    if (this.items.length > 12) this.items.shift().el.remove();
    const el = document.createElement('div');
    el.className = `ono ono-${tone}`;
    el.innerHTML = `<span><b>${jp}</b><i>${lat}</i></span>`;
    el.style.setProperty('--s', size.toFixed(2));
    el.style.setProperty('--r', `${(Math.random() * 24 - 12).toFixed(1)}deg`);
    this.root.appendChild(el);
    this.items.push({ el, pos: pos.clone(), t: 0, life: 0.75, dx: (Math.random() - 0.5) * 30, dy: -20 - Math.random() * 20 });
    return true;
  }

  // seta na borda para um som que não está na tela (só com a opção ligada; mesmo alcance do ouvido)
  _viz(pos, label, range) {
    if (!this.settings.get('audio.soundViz') || !this.me) return;
    if (pos.distanceTo(this.me.pos) > range) return;
    _v.copy(pos).project(this.camera);
    const onScreen = _v.z < 1 && Math.abs(_v.x) < 0.95 && Math.abs(_v.y) < 0.95;
    if (onScreen) return;
    const key = `${label}${Math.round(pos.x / 6)},${Math.round(pos.z / 6)}`;
    if (!this._ok(key, 0.5)) return;
    // direção no espaço da câmera (atrás = embaixo)
    _c.copy(pos).applyMatrix4(this.camera.matrixWorldInverse);
    const ang = Math.atan2(_c.x, -_c.z);
    if (this.arrows.length > 8) this.arrows.shift().el.remove();
    const el = document.createElement('div');
    el.className = 'ono-arrow';
    el.innerHTML = `<i></i><span>${label}</span>`;
    this.root.appendChild(el);
    this.arrows.push({ el, ang, t: 0, life: 1.1 });
  }

  update(dt, { inGame, me, actors }) {
    this.on = inGame && this.mode > 0 || (inGame && this.settings.get('audio.soundViz'));
    this.me = me;
    this.actors = actors ?? this.actors;
    this.root.style.display = inGame ? '' : 'none';
    const w = innerWidth;
    const h = innerHeight;
    const R = Math.min(w, h) * 0.13; // ninguém cobre a mira
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.t += dt;
      if (it.t >= it.life || !inGame) {
        it.el.remove();
        this.items.splice(i, 1);
        continue;
      }
      _v.copy(it.pos).project(this.camera);
      if (_v.z > 1) {
        it.el.style.opacity = '0';
        continue;
      }
      let x = (_v.x * 0.5 + 0.5) * w + it.dx * it.t;
      let y = (-_v.y * 0.5 + 0.5) * h + it.dy * it.t;
      const cx = x - w / 2;
      const cy = y - h / 2;
      const d = Math.hypot(cx, cy);
      if (d < R) {
        const k = R / Math.max(1, d);
        x = w / 2 + (d < 1 ? R : cx * k);
        y = h / 2 + (d < 1 ? -R * 0.3 : cy * k);
      }
      const f = it.t / it.life;
      it.el.style.opacity = String(f < 0.7 ? 1 : 1 - (f - 0.7) / 0.3);
      it.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    const rx = w * 0.42;
    const ry = h * 0.4;
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.t += dt;
      if (a.t >= a.life || !inGame) {
        a.el.remove();
        this.arrows.splice(i, 1);
        continue;
      }
      const x = w / 2 + Math.sin(a.ang) * rx;
      const y = h / 2 - Math.cos(a.ang) * ry;
      a.el.style.opacity = String(1 - a.t / a.life);
      a.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      a.el.firstChild.style.transform = `rotate(${a.ang}rad)`;
    }
  }
}

let cssDone = false;
function injectCss() {
  if (cssDone) return;
  cssDone = true;
  const s = document.createElement('style');
  s.textContent = `
#onomato{position:fixed;inset:0;pointer-events:none;z-index:6;overflow:hidden}
.ono{position:absolute;left:0;top:0;will-change:transform,opacity}
.ono span{display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%) rotate(var(--r)) scale(var(--s));animation:onoPop .75s cubic-bezier(.2,1.6,.4,1) both;font-family:'Chakra Petch',system-ui,sans-serif;line-height:.9}
.ono b{font-size:34px;font-weight:700;letter-spacing:-1px;-webkit-text-stroke:2px #05060c;paint-order:stroke fill;text-shadow:0 0 12px currentColor,3px 3px 0 #05060c}
.ono i{font-style:italic;font-weight:700;font-size:20px;letter-spacing:1px;-webkit-text-stroke:1.5px #05060c;paint-order:stroke fill;transform:skewX(-12deg);text-shadow:2px 2px 0 #05060c}
.ono-white{color:#f4f6ff}.ono-red{color:#ff3b6b}.ono-gold{color:#ffd23f}.ono-cyan{color:#3ff0ff}.ono-orange{color:#ff8a2a}.ono-violet{color:#c46bff}
.ono-dim{color:#c9d2e3;opacity:.8}.ono-dim b{font-size:22px}.ono-dim i{font-size:14px}
@keyframes onoPop{0%{transform:translate(-50%,-50%) rotate(var(--r)) scale(calc(var(--s)*.2))}35%{transform:translate(-50%,-50%) rotate(var(--r)) scale(calc(var(--s)*1.25))}100%{transform:translate(-50%,-50%) rotate(var(--r)) scale(var(--s))}}
.ono-arrow{position:absolute;left:0;top:0;display:flex;flex-direction:column;align-items:center;transform-origin:center;font:600 12px 'Chakra Petch',system-ui,sans-serif;color:#ffd23f;text-shadow:0 0 6px #000,1px 1px 0 #000;letter-spacing:1px;text-transform:uppercase}
.ono-arrow i{display:block;width:0;height:0;border-left:11px solid transparent;border-right:11px solid transparent;border-bottom:18px solid #ffd23f;filter:drop-shadow(0 0 6px #ffd23f);margin-bottom:2px}
.ono-arrow span{transform:translateY(2px)}
@media (prefers-reduced-motion: reduce){.ono span{animation:none}}
`;
  document.head.appendChild(s);
}
