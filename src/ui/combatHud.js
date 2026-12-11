import { Vector3 } from 'three';
import { glyph } from '../player/gamepad.js';
import { PART_NAMES } from '../game/catalog.js';
import { partInfo } from '../game/supply.js';

// HUD de combate: mira central, vida e escudo, armas (munição/calor/recarga), barra de habilidades
// com os botões do dispositivo em uso, placas de nome sobre os inimigos, marcador de acerto, trava,
// feed de abates e tela de derrota. Tudo DOM, atualizado por frame com poucas escritas.
const _v = new Vector3();
const SLOT_ICON = { melee: '⚔', sidearm: '▪', longgun: '▬' };
const SLOT_NAME = { melee: 'Corpo a corpo', sidearm: 'Pistola', longgun: 'Pesada' };
const AB_KEYS = [1, 2, 3, 4, 'Z', 'X'];
const AB_ACTION = { 1: 'a1', 2: 'a2', 3: 'a3', 4: 'a4', Z: 'aZ', X: 'aX' };
const AB_SRC = { 1: 'Cabeça', 2: 'Braço esq.', 3: 'Braço dir.', 4: 'Pernas', Z: 'Arma', X: 'Acessório' };
const PART_ROWS = [['head', 'CABEÇA'], ['armL', 'B. ESQ'], ['armR', 'B. DIR'], ['legs', 'PERNAS']];

const h = (tag, cls, parent, html = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
};

export class CombatHud {
  constructor(camera) {
    this.camera = camera;
    this.root = h('div', 'chud', document.body);
    this.cross = h('div', 'cross', this.root, '<i class="t"></i><i class="b"></i><i class="l"></i><i class="r"></i><b></b>');
    this.hit = h('div', 'hitmark', this.root, '<i></i><i></i><i></i><i></i>');
    this.lockEl = h('div', 'lockmark', this.root);
    // vida e escudo
    const vit = h('div', 'vitals', this.root);
    this.nameEl = h('div', 'vname', vit);
    // vida por peça: cabeça (núcleo: zerou, caiu) em cima, braços e pernas embaixo
    this.partEls = {};
    const pg = h('div', 'vparts', vit);
    for (const [k, label] of PART_ROWS) {
      const e = h('div', `vbar hp part-${k}`, pg, `<div class="fill"></div><span><b>${label}</b> <em></em></span>`);
      this.partEls[k] = { e, fill: e.firstChild, txt: e.querySelector('em'), last: '' };
    }
    this.hpBar = this.partEls.head.e;
    this.shBar = h('div', 'vbar sh', vit, '<div class="fill"></div><span></span>');
    this.statusEl = h('div', 'vstatus', vit);
    // armas
    this.wpn = h('div', 'weapons', this.root);
    this.slots = {};
    for (const s of ['melee', 'sidearm', 'longgun']) {
      const e = h('div', 'wslot', this.wpn, `<em>${SLOT_ICON[s]}</em><div class="wn"></div><div class="wa"></div><div class="wh"><i></i></div>`);
      this.slots[s] = { e, name: e.querySelector('.wn'), ammo: e.querySelector('.wa'), heat: e.querySelector('.wh'), heatFill: e.querySelector('.wh i') };
    }
    this.wkeys = h('div', 'wkeys', this.wpn);
    // habilidades
    this.abBar = h('div', 'abilities', this.root);
    this.abs = {};
    for (const k of AB_KEYS) {
      const e = h('div', 'ab', this.abBar, '<div class="cd"></div><kbd></kbd><div class="an"></div><div class="as"></div><div class="at"></div>');
      this.abs[k] = { e, cd: e.querySelector('.cd'), key: e.querySelector('kbd'), name: e.querySelector('.an'), src: e.querySelector('.as'), t: e.querySelector('.at') };
    }
    this.toastEl = h('div', 'ctoast', this.root);
    this.promptEl = h('div', 'partprompt', this.root);
    this.promptKey = null;
    this.feed = h('div', 'killfeed', this.root);
    this.deathEl = h('div', 'death', this.root, '<div class="dt">DERROTADO</div><div class="ds"></div>');
    this.hurtEl = h('div', 'hurtfx', this.root);
    this.plates = [];
    this.plateLayer = h('div', 'plates', this.root);
    this.device = null;
    this.toastT = 0;
    this.hitT = 0;
    this.hurtT = 0;
    this.visible = false;
    this.root.style.display = 'none';
  }

  show(on) {
    this.visible = on;
    this.root.style.display = on ? '' : 'none';
  }

  toast(text) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    this.toastT = 1.2;
  }

  // aviso de peça no chão ao alcance: o que é, o que sai e os stats
  _prompt(box, a, device) {
    const key = box ? `${box.id}|${device}|${a.kit?.look?.[box.part?.slot]}` : null;
    if (key === this.promptKey) return;
    this.promptKey = key;
    const info = box && partInfo(box.part);
    if (!info) {
      this.promptEl.classList.remove('on');
      return;
    }
    const slot = box.part.slot;
    const cur = partInfo({ slot, id: a.kit?.look?.[slot] });
    const btn = `<kbd>${device === 'kbm' ? 'F' : glyph(device, 'swapPart')}</kbd>`;
    const same = cur && cur.id === info.id;
    const cmp = (v, w) => (w == null || v === w ? '' : v > w ? ' up' : ' down');
    this.promptEl.innerHTML = `<div class="pt">${PART_NAMES[slot].toUpperCase()} · <b>${esc(info.name)}</b></div>
      <div class="ps"><span class="${cmp(info.hp, cur?.hp)}">vida ${info.hp}</span><span class="${cmp(info.armor, cur?.armor)}">armadura ${info.armor}</span><span class="${cmp(-info.wt, -(cur?.wt ?? info.wt))}">peso ${info.wt}</span></div>
      <div class="pa">${info.ability ? `${esc(info.ability.name)}: ${esc(info.ability.desc)}` : ''}</div>
      <div class="pk">${same ? 'mesma peça · segure ' + btn + ' para trocar e renovar a vida' : `segure ${btn} para trocar${cur ? ` (sai ${esc(cur.name)})` : ''}`}</div>`;
    this.promptEl.classList.add('on');
  }

  partSwapped(part) {
    const info = partInfo(part);
    if (info) this.toast(`NOVA PEÇA: ${info.name.toUpperCase()} (vida cheia)`);
  }

  flashSlot(slot) {
    const s = this.slots[slot];
    s.e.classList.remove('flash');
    void s.e.offsetWidth;
    s.e.classList.add('flash');
  }

  hitMarker(crit, kill) {
    this.hit.className = `hitmark on ${crit ? 'crit' : ''} ${kill ? 'kill' : ''}`;
    this.hitT = kill ? 0.35 : 0.15;
  }

  hurt() {
    this.hurtT = 0.35;
  }

  abilityUsed(key, name) {
    const a = this.abs[key];
    a.e.classList.remove('used');
    void a.e.offsetWidth;
    a.e.classList.add('used');
  }

  killFeed(killer, victim, byMe, me) {
    const e = h('div', `kf ${byMe ? 'me' : ''} ${me ? 'dead' : ''}`, this.feed);
    e.innerHTML = killer && killer !== victim ? `<b>${esc(killer)}</b> eliminou <b>${esc(victim)}</b>` : `<b>${esc(victim)}</b> caiu`;
    setTimeout(() => e.remove(), 5000);
    while (this.feed.children.length > 5) this.feed.firstChild.remove();
  }

  // atualiza tudo; local: Actor local, combat: CombatSystem, device: kbm | xbox | ps | nin
  update(dt, combat, device) {
    if (!this.visible) return;
    const a = combat.local;
    const f = a.fighter;
    const st = f.stats;

    if (device !== this.device) this._relabel(device, f);
    this.nameEl.textContent = f.name;
    for (const [k] of PART_ROWS) {
      const p = f.part[k];
      const el = this.partEls[k];
      const kk = p.max ? p.hp / p.max : 0;
      const broken = k !== 'head' && p.hp <= 0;
      el.fill.style.width = `${(kk * 100).toFixed(1)}%`;
      const t = broken ? 'ESQUELETO · sem habilidade' : `${Math.ceil(p.hp)} / ${p.max}${k === 'head' && f.absorb > 0 ? ` +${Math.ceil(f.absorb)}` : ''}`;
      if (t !== el.last) el.txt.textContent = el.last = t;
      el.e.classList.toggle('low', !broken && kk < 0.3);
      el.e.classList.toggle('broken', broken);
    }
    const hpk = f.part.head.max ? f.part.head.hp / f.part.head.max : 0;
    this._prompt(combat.partNear, a, device);
    this.shBar.firstChild.style.width = `${(f.shield * 100).toFixed(1)}%`;
    this.shBar.lastChild.textContent = f.shieldLock > 0 ? 'ESCUDO QUEBRADO' : f.shieldUp ? (f.shieldT <= 0.2 ? 'PARRY' : 'ESCUDO') : 'ESCUDO';
    this.shBar.classList.toggle('up', f.shieldUp);
    this.shBar.classList.toggle('broken', f.shieldLock > 0);
    const s = f.st;
    const tags = [];
    if (s.stun > 0) tags.push('<i class="stun">ATORDOADO</i>');
    if (s.slow > 0) tags.push('<i class="slow">LENTO</i>');
    if (s.burn > 0) tags.push('<i class="burn">QUEIMANDO</i>');
    if (s.poison > 0) tags.push(`<i class="poison">VENENO ×${s.poisonStacks}</i>`);
    if (s.bleed > 0) tags.push('<i class="bleed">SANGRANDO</i>');
    if (f.stealthT > 0) tags.push('<i class="stealth">INVISÍVEL</i>');
    if (f.reflectT > 0) tags.push('<i class="reflect">REFLETINDO</i>');
    for (const b of f.buffs) {
      if (b.fx.damage) tags.push('<i class="buff">DANO+</i>');
      if (b.fx.speed && b.fx.speed > 1) tags.push('<i class="buff">VELOCIDADE+</i>');
      if (b.fx.reduction) tags.push('<i class="buff">RESISTÊNCIA</i>');
      if (b.fx.attackSpeed) tags.push('<i class="buff">FRENESI</i>');
      if (b.fx.noHeat) tags.push('<i class="buff">SEM CALOR</i>');
    }
    const html = tags.join('');
    if (html !== this._tags) this.statusEl.innerHTML = this._tags = html;

    // armas
    for (const slot of ['melee', 'sidearm', 'longgun']) {
      const el = this.slots[slot];
      const w = st[slot];
      el.e.classList.toggle('active', f.slot === slot);
      el.name.textContent = w.name;
      if (slot === 'melee') {
        el.ammo.textContent = '';
        el.heat.style.display = 'none';
        continue;
      }
      const g = f.guns[slot];
      const rl = f.reload && f.reload.slot === slot ? f.reload : null;
      if (g.mag != null) {
        el.heat.style.display = rl ? '' : 'none';
        el.ammo.innerHTML = `<b class="${g.mag === 0 ? 'empty' : ''}">${g.mag}</b> / ${g.reserve}`;
        if (rl) el.heatFill.style.width = `${((rl.kind === 'per' ? (g.mag + rl.t / rl.dur) / w.ammo.mag : rl.t / rl.dur) * 100).toFixed(0)}%`;
      } else {
        el.heat.style.display = '';
        el.ammo.innerHTML = g.overheated || rl ? '<b class="empty">VENTILANDO</b>' : `${Math.round(g.heat * 100)}%`;
        el.heatFill.style.width = `${((rl ? 1 - rl.t / rl.dur : g.heat) * 100).toFixed(0)}%`;
        el.heat.classList.toggle('hot', g.heat > 0.75 || g.overheated);
      }
      el.e.classList.toggle('reloading', !!rl);
    }

    // habilidades
    const abs = f.abilities();
    for (const k of AB_KEYS) {
      const el = this.abs[k];
      const ab = abs[k];
      const name = ab ? ab.name : '—';
      if (el._n !== name) {
        el._n = name;
        el.name.textContent = name;
        el.e.title = ab ? ab.desc : 'Sem habilidade ativa';
      }
      el.e.classList.toggle('none', !ab || !ab.fx);
      const cd = f.cd[k];
      const max = f.cdMax[k] || 1;
      el.e.classList.toggle('ready', !!ab && cd <= 0);
      el.cd.style.background = cd > 0 ? `conic-gradient(rgba(5,3,14,0.82) ${(cd / max) * 360}deg, transparent 0)` : 'none';
      el.t.textContent = cd > 0 ? Math.ceil(cd).toString() : '';
    }

    // mira: abre com dispersão, vermelha sobre inimigo
    const w = f.weapon();
    const moving = Math.hypot(a.player.velocity.x, a.player.velocity.z) > 3;
    const spread = f.slot === 'melee' ? 0.01 : (w.spread ?? 0) * (moving && w.id !== 'vespa' ? 1.6 : 1);
    const px = 6 + spread * 900 + (a.railCharge ? (1 - a.railCharge) * 20 : 0);
    if (px !== this._px) {
      this._px = px;
      this.cross.style.setProperty('--gap', `${px.toFixed(1)}px`);
    }
    this.cross.classList.toggle('enemy', !!combat.aimTarget);
    this.cross.classList.toggle('melee', f.slot === 'melee');
    this.cross.classList.toggle('charge', a.railCharge > 0);

    this.hitT -= dt;
    if (this.hitT <= 0) this.hit.classList.remove('on');
    this.hurtT -= dt;
    this.hurtEl.style.opacity = String(Math.max(0, this.hurtT * 2) + (hpk < 0.3 ? 0.25 + 0.1 * Math.sin(performance.now() / 150) : 0));
    this.toastT -= dt;
    if (this.toastT <= 0) this.toastEl.classList.remove('on');

    // derrota
    this.deathEl.classList.toggle('on', f.dead);
    if (f.dead) this.deathEl.lastChild.textContent = `renascendo em ${Math.max(0, Math.ceil(4 - f.deadT))} s`;

    this._plates(combat, a);
  }

  _relabel(device, f) {
    this.device = device;
    for (const k of AB_KEYS) {
      this.abs[k].key.textContent = glyph(device, AB_ACTION[k]);
      this.abs[k].src.textContent = AB_SRC[k];
    }
    const g = (x) => `<kbd>${glyph(device, x)}</kbd>`;
    this.wkeys.innerHTML = device === 'kbm'
      ? `${g('cycle')} troca · ${g('toggleRanged')} pistola/pesada · ${g('toggleMelee')} corpo a corpo · segure ${glyph(device, 'toggleRanged')} recarrega`
      : `${g('toggleRanged')} pistola/pesada (segure: recarrega) · ${g('toggleMelee')} corpo a corpo`;
    this.root.dataset.device = device;
  }

  _plates(combat, me) {
    const w = window.innerWidth;
    const hh = window.innerHeight;
    let n = 0;
    const scan = me.fighter.scanT > 0;
    for (const o of combat.actors) {
      if (o === me || o.fighter.dead) continue;
      if (o.fighter.stealthT > 0 && !scan) continue;
      o.chest(_v);
      _v.y += 1.0 * o.bulk;
      const dist = _v.distanceTo(this.camera.position);
      if (dist > 70 && !scan) continue;
      _v.project(this.camera);
      if (_v.z > 1) continue;
      let p = this.plates[n];
      if (!p) {
        p = h('div', 'plate', this.plateLayer, '<div class="pn"></div><div class="ph"><i></i></div><div class="ps"><i></i></div><div class="pp"></div>');
        this.plates[n] = p;
        p._n = p.querySelector('.pn');
        p._h = p.querySelector('.ph i');
        p._s = p.querySelector('.ps i');
        p._p = p.querySelector('.pp');
      }
      n++;
      const f = o.fighter;
      p.style.display = 'block';
      p.classList.toggle('scan', scan);
      p.classList.toggle('locked', me.lock === o);
      p.style.transform = `translate(${((_v.x + 1) / 2) * w}px, ${((1 - _v.y) / 2) * hh}px) translate(-50%, -100%) scale(${Math.max(0.6, Math.min(1, 14 / dist))})`;
      if (p._n.textContent !== f.name) p._n.textContent = f.name;
      p._h.style.width = `${((f.part.head.hp / Math.max(1, f.part.head.max)) * 100).toFixed(0)}%`;
      const pips = `${f.broken('armL') ? 0 : 1}${f.broken('armR') ? 0 : 1}${f.broken('legs') ? 0 : 1}`;
      if (p._pips !== pips) {
        p._pips = pips;
        p._p.innerHTML = [...pips].map((c) => `<i class="${c === '1' ? '' : 'off'}"></i>`).join('');
      }
      p._s.style.width = `${(f.shield * 100).toFixed(0)}%`;
    }
    for (let i = n; i < this.plates.length; i++) this.plates[i].style.display = 'none';
    // marcador de trava
    if (me.lock && !me.lock.fighter.dead) {
      me.lock.chest(_v).project(this.camera);
      this.lockEl.style.display = _v.z < 1 ? 'block' : 'none';
      this.lockEl.style.transform = `translate(${((_v.x + 1) / 2) * w}px, ${((1 - _v.y) / 2) * hh}px) translate(-50%, -50%) rotate(45deg)`;
    } else this.lockEl.style.display = 'none';
  }
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}
