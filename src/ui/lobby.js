import { AmbientLight, Box3, DirectionalLight, Object3D, PerspectiveCamera, Scene, Vector3, WebGLRenderer, ACESFilmicToneMapping, Mesh, CylinderGeometry, MeshBasicMaterial } from 'three';
import { ACCESSORIES, ARMS_L, ARMS_R, ATTRS, BODIES, HEADS, LEGS, LONGGUNS, MELEE, SIDEARMS } from '../game/catalog.js';
import { SpinControl } from './menu/spin.js';
import { ATTR_MAX, ATTR_MIN, NAME_MAX, computeStats, pointsLeft, sanitizeProfile } from '../game/stats.js';
import { animateAppearance, applyAppearance, buildWeaponModel } from '../player/appearance.js';
import { Rig } from '../player/rig.js';

// Editor de personagem (tela Personagem do menu): nome, aparência (corpo, peças, cores), equipamento
// (armas, acessório) e atributos, com prévia 3D (toggle de giro automático/manual embaixo) e o resumo
// dos stats finais. Quem salva é o menu (ProfileStore): aqui só editamos uma cópia do perfil.

const ATTR_LABEL = Object.fromEntries(ATTRS.map((a) => [a.key, a.name]));
const fmtMods = (mods = {}) =>
  Object.entries(mods)
    .map(([k, v]) => `<span class="${v > 0 ? 'up' : 'down'}">${v > 0 ? '+' : ''}${v} ${ATTR_LABEL[k]}</span>`)
    .join(' ');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export class Lobby {
  constructor(profile, { onSave, onCancel, settings } = {}) {
    this.profile = sanitizeProfile(profile);
    this.onSave = onSave;
    this.onCancel = onCancel;
    this.settings = settings;
    this.dirty = false;
    this.tab = 'look';
    this.weaponSlot = 'melee';
    this.el = document.createElement('div');
    this.el.id = 'lobby';
    this.el.innerHTML = `
      <div class="lb-top"><div class="lb-title">NINJA<span>PUNK</span></div><div class="lb-sub">personagem</div><div class="lb-crumb"></div></div>
      <div class="lb-main">
        <div class="lb-left">
          <label class="lb-name">Nome do personagem<input maxlength="${NAME_MAX}" spellcheck="false" /></label>
          <div class="lb-tabs">
            <button data-tab="look">Corpo</button><button data-tab="parts">Peças</button><button data-tab="weapons">Armas</button><button data-tab="gear">Acessório</button><button data-tab="attrs">Atributos</button>
          </div>
          <div class="lb-panel"></div>
        </div>
        <div class="lb-center"><canvas class="lb-preview"></canvas><div class="lb-inspect"></div><div class="lb-spin"></div></div>
        <div class="lb-right"><div class="lb-summary"></div><button class="lb-play">SALVAR E VOLTAR</button><button class="lb-cancel">Descartar mudanças</button></div>
      </div>`;
    document.body.appendChild(this.el);
    this.panel = this.el.querySelector('.lb-panel');
    this.summary = this.el.querySelector('.lb-summary');
    this.nameInput = this.el.querySelector('.lb-name input');
    this.nameInput.value = this.profile.name;
    this.nameInput.addEventListener('input', () => {
      this.profile.name = this.nameInput.value;
      this.dirty = true;
      this._changed(false);
    });
    for (const b of this.el.querySelectorAll('.lb-tabs button')) b.addEventListener('click', () => this._setTab(b.dataset.tab));
    this.el.querySelector('.lb-play').addEventListener('click', () => this.save());
    this.el.querySelector('.lb-cancel').addEventListener('click', () => this.onCancel?.(this.dirty));
    this.panel.addEventListener('click', (e) => this._onPanelClick(e));
    this.panel.addEventListener('input', (e) => this._onPanelInput(e));
    this.open = true;
    this._initPreview();
    this._setTab('look');
    this._changed(true);
  }

  show() {
    this.el.classList.remove('hidden');
    this.open = true;
    this._loop();
  }

  hide() {
    this.el.classList.add('hidden');
    this.open = false;
  }

  // carrega outro personagem no editor (novo, duplicado ou existente)
  edit(profile, { crumb = '' } = {}) {
    this.profile = sanitizeProfile(profile);
    this.dirty = false;
    this.nameInput.value = this.profile.name;
    this.el.querySelector('.lb-crumb').textContent = crumb;
    this.weaponSlot = 'melee';
    this.spin.focus('front', 1500);
    this._setTab('look');
    this._changed(true);
  }

  save() {
    this.profile = sanitizeProfile(this.profile);
    this.nameInput.value = this.profile.name;
    this.dirty = false;
    this.onSave?.(this.profile);
  }

  _setTab(tab) {
    this.tab = tab;
    this._setInspect(tab === 'weapons' ? this.weaponSlot : null);
    for (const b of this.el.querySelectorAll('.lb-tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
    this._renderPanel();
  }

  _grid(slot, list, current) {
    return `<div class="lb-grid">${list
      .map((it, i) => {
        const key = { head: '1', armL: '2', armR: '3', legs: '4' }[slot];
        const extra = [
          it.passive ? `<div class="pas"><b>Passiva · ${esc(it.passive.name)}</b> ${esc(it.passive.desc)}</div>` : '',
          it.active ? `<div class="act"><b>X · ${esc(it.active.name)}</b> ${esc(it.active.desc)} <i>(${it.active.cd} s)</i></div>` : '',
          it.ability ? `<div class="act"><b>${key} · ${esc(it.ability.name)}</b> ${esc(it.ability.desc)} <i>(${it.ability.cd} s)</i></div>` : '',
        ].join('');
        return `<button class="lb-card${it.id === current ? ' on' : ''}" data-slot="${slot}" data-id="${it.id}">
          <div class="nm"><span class="n">${i + 1}</span>${esc(it.name)}</div>
          <div class="mods">${it.hp ? `<span class="pst">vida ${it.hp} · armadura ${it.armor} · peso ${it.wt}</span> ` : ''}${fmtMods(it.mods)}</div>
          ${it.desc ? `<div class="ds">${esc(it.desc)}</div>` : ''}${extra}
        </button>`;
      })
      .join('')}</div>`;
  }

  _renderPanel() {
    const p = this.profile;
    if (this.tab === 'look') {
      const col = (k, label) => `<label class="lb-color"><input type="color" data-color="${k}" value="${p.look[k]}" />${label}</label>`;
      this.panel.innerHTML = `
        <h3>Tipo de corpo</h3>${this._grid('body', BODIES, p.look.body)}
        <h3>Cores</h3><div class="lb-colors">${col('primary', 'Blindagem')}${col('secondary', 'Detalhes')}${col('neon', 'Neon')}${col('accent', 'Gema')}</div>`;
    } else if (this.tab === 'parts') {
      this.panel.innerHTML = `
        <h3>Cabeça (com tronco) · habilidade 1</h3>${this._grid('head', HEADS, p.look.head)}
        <h3>Braço esquerdo · habilidade 2</h3>${this._grid('armL', ARMS_L, p.look.armL)}
        <h3>Braço direito · habilidade 3</h3>${this._grid('armR', ARMS_R, p.look.armR)}
        <h3>Pernas · habilidade 4</h3>${this._grid('legs', LEGS, p.look.legs)}`;
    } else if (this.tab === 'weapons') {
      const ws = this.weaponSlot;
      const list = { melee: MELEE, sidearm: SIDEARMS, longgun: LONGGUNS }[ws];
      const sub = (k, n, l) => `<button data-wslot="${k}" class="${ws === k ? 'on' : ''}"><span>${n}</span>${l}</button>`;
      this.panel.innerHTML = `<div class="lb-buy">${sub('melee', '⚔', 'Corpo a corpo')}${sub('sidearm', '▪', 'Pistolas')}${sub('longgun', '▬', 'Pesadas')}</div>
        <div class="lb-rows">${list
          .map((it, i) => `<button class="lb-row${it.id === p.gear[ws] ? ' on' : ''}" data-slot="${ws}" data-id="${it.id}">
            <span class="n">${i + 1}</span><span class="nm">${esc(it.name)}</span><span class="mods">${fmtMods(it.mods)}</span>
            <span class="ab">${esc(it.passive.name)} · <b>Z</b> ${esc(it.active.name)}</span></button>`)
          .join('')}</div>`;
    } else if (this.tab === 'gear') {
      this.panel.innerHTML = `<h3>Acessório</h3>${this._grid('accessory', ACCESSORIES, p.gear.accessory)}`;
    } else {
      const left = pointsLeft(p.attrs);
      this.panel.innerHTML = `<div class="lb-points">Pontos livres: <b>${left}</b></div>
        ${ATTRS.map(
          (a) => `<div class="lb-attr"><div class="an"><b>${a.name}</b><small>${a.desc}</small></div>
            <button data-attr="${a.key}" data-d="-1" ${p.attrs[a.key] <= ATTR_MIN ? 'disabled' : ''}>−</button>
            <div class="av">${p.attrs[a.key]}</div>
            <button data-attr="${a.key}" data-d="1" ${p.attrs[a.key] >= ATTR_MAX || left <= 0 ? 'disabled' : ''}>+</button>
            <div class="bar"><i style="width:${(p.attrs[a.key] / ATTR_MAX) * 100}%"></i></div></div>`,
        ).join('')}
        <button class="lb-reset">Redistribuir (5 em tudo)</button>`;
    }
  }

  _onPanelClick(e) {
    const card = e.target.closest('.lb-card, .lb-row');
    const p = this.profile;
    const wsb = e.target.closest('button[data-wslot]');
    if (wsb) {
      this.weaponSlot = wsb.dataset.wslot;
      this._setInspect(this.weaponSlot);
      this._renderPanel();
      return;
    }
    if (card) {
      const { slot, id } = card.dataset;
      if (['body', 'head', 'armL', 'armR', 'legs'].includes(slot)) {
        p.look[slot] = id;
        this.spin.focus(slot); // vira o modelo para mostrar a peça escolhida
      } else p.gear[slot] = id;
      this.dirty = true;
      for (const c of this.panel.querySelectorAll(`[data-slot="${slot}"]`)) c.classList.toggle('on', c === card);
      this._changed(true);
      if (this.tab === 'weapons') this._setInspect(slot);
      return;
    }
    const ab = e.target.closest('button[data-attr]');
    if (ab) {
      const k = ab.dataset.attr;
      const d = Number(ab.dataset.d);
      const nv = p.attrs[k] + d;
      if (nv >= ATTR_MIN && nv <= ATTR_MAX && (d < 0 || pointsLeft(p.attrs) > 0)) p.attrs[k] = nv;
      this.dirty = true;
      this._renderPanel();
      this._changed(false);
      return;
    }
    if (e.target.closest('.lb-reset')) {
      for (const a of ATTRS) p.attrs[a.key] = 5;
      this.dirty = true;
      this._renderPanel();
      this._changed(false);
    }
  }

  _onPanelInput(e) {
    const k = e.target.dataset.color;
    if (!k) return;
    this.profile.look[k] = e.target.value;
    this.dirty = true;
    this._changed(true);
  }

  _changed(visual) {
    if (visual) {
      applyAppearance(this.rig, this.profile);
      if (this.inspect) this._buildInspect();
    }
    this._renderSummary();
  }

  _renderSummary() {
    const st = computeStats(sanitizeProfile(this.profile));
    const row = (l, v) => `<div class="r"><span>${l}</span><b>${v}</b></div>`;
    const pct = (x) => `${Math.round(x * 100)}%`;
    const w = st.melee;
    const a = st.accessory;
    const gun = (g, slot) => `<div class="ab"><b>${slot} · ${esc(g.name)}</b> ${Math.round(g.damage * (g.pellets || 1) * st.damage)} de dano · ${g.rate} tiros/s · <i>Z: ${esc(g.active.name)}</i></div>`;
    this.summary.innerHTML = `
      <h3>Atributos finais</h3>
      ${ATTRS.map((x) => row(x.name, `${st.attrs[x.key]}${st.bonus[x.key] ? ` <small>(${st.bonus[x.key] > 0 ? '+' : ''}${st.bonus[x.key]})</small>` : ''}`)).join('')}
      <h3>Combate</h3>
      ${row('Corpo', st.body.name)}
      ${row('Vida cabeça / tronco', `${st.partHp.head} <small>(arm. ${pct(st.partRed.head)})</small>`)}
      ${row('Vida braço esq. / dir.', `${st.partHp.armL} / ${st.partHp.armR}`)}
      ${row('Vida pernas', st.partHp.legs)}
      ${row('Peso das peças', `${st.weight} <small>(12 = neutro)</small>`)}
      ${row('Dano leve / pesado', `${Math.round(st.hit.light)} / ${Math.round(st.hit.heavy)}`)}
      ${row('Velocidade de ataque', pct(st.attackSpeed * w.speed))}
      ${row('Crítico', pct(st.crit))}
      ${row('Redução de dano (núcleo)', pct(st.reduction))}
      ${row('Recarga de habilidades', pct(st.cooldown))}
      <h3>Movimento</h3>
      ${row('Velocidade', pct(st.moveSpeed))}
      ${row('Gasto de stamina', pct(st.staminaDrain))}
      <h3>Peças</h3>
      ${[1, 2, 3, 4].map((k) => `<div class="ab"><b>${k} · ${esc(st.abilities[k].name)}</b> ${esc(st.abilities[k].desc)}</div>`).join('')}
      <h3>Armas <small>(roda do mouse troca)</small></h3>
      <div class="ab"><b>${esc(w.name)}</b> <i>Z: ${esc(w.active.name)}</i> · ${esc(w.passive.name)}</div>
      ${gun(st.sidearm, 'Pistola')}${gun(st.longgun, 'Pesada')}
      <h3>Acessório</h3>
      ${a.active ? `<div class="ab"><b>X · ${esc(a.active.name)}</b> ${esc(a.active.desc)}</div>` : ''}
      ${a.passive ? `<div class="ab pas"><b>${esc(a.passive.name)}</b> ${esc(a.passive.desc)}</div>` : ''}`;
  }

  // visualizador de arma (estilo loja de armas): modelo girando + barras de atributo
  _setInspect(slot) {
    this.inspect = slot;
    this._buildInspect();
  }

  _buildInspect() {
    const box = this.el.querySelector('.lb-inspect');
    if (this.weaponModel) this.weaponModel.parent?.remove(this.weaponModel);
    this.weaponModel = null;
    this.rig.root.visible = !this.inspect;
    this.disc.visible = !this.inspect;
    if (!this.inspect) {
      box.innerHTML = '';
      box.classList.remove('show');
      this.camPos.set(0, 1.25, 5.2);
      this.camLook.set(0, 0.95, 0);
      this.cam.position.copy(this.camPos);
      this.cam.lookAt(this.camLook);
      return;
    }
    const slot = this.inspect;
    const id = this.profile.gear[slot];
    const def = { melee: MELEE, sidearm: SIDEARMS, longgun: LONGGUNS }[slot].find((x) => x.id === id);
    const model = buildWeaponModel(this.rig, slot, id);
    // centraliza e deita a arma (cano/lâmina na horizontal), escala para caber
    const holder = new Object3D();
    model.rotation.z = -Math.PI / 2;
    holder.add(model);
    const bb = new Box3().setFromObject(holder);
    const c = bb.getCenter(new Vector3());
    const size = bb.getSize(new Vector3());
    model.position.sub(c);
    // cabe na largura visível do visualizador (que costuma ser em pé)
    const vh = 2 * Math.tan((this.cam.fov * Math.PI) / 360) * 2.6;
    const fit = Math.min(vh * this.cam.aspect * 0.8, vh * 0.55);
    holder.scale.setScalar(fit / Math.max(size.x, size.y * 1.5, size.z, 0.2));
    const spin = new Object3D();
    spin.position.set(0, 1.1, 0);
    spin.add(holder);
    this.scene.add(spin);
    this.weaponModel = spin;
    this.cam.position.set(0, 1.75, 2.45);
    this.cam.lookAt(0, 1.1, 0);
    const bar = (l, v) => `<div class="sb"><span>${l}</span><div><i style="width:${Math.round(Math.max(0.04, Math.min(1, v)) * 100)}%"></i></div></div>`;
    let bars;
    if (slot === 'melee') {
      bars = bar('Dano', def.damage / 34) + bar('Velocidade', def.speed / 1.6) + bar('Alcance', def.range / 4.2);
    } else {
      bars =
        bar('Dano', (def.damage * (def.pellets || 1)) / 72) +
        bar('Cadência', def.rate / 12) +
        bar('Alcance', def.range / 200) +
        bar('Precisão', 1 - (def.spread || 0) / 0.09) +
        bar('Resfriamento', 1 - def.heat / 0.45);
    }
    box.innerHTML = `<div class="ti">${esc(def.name)}</div><div class="ty">${{ melee: 'corpo a corpo', sidearm: 'arma de fogo pequena', longgun: 'arma de fogo grande' }[slot]}</div>${bars}
      <div class="ds"><b>${esc(def.passive.name)}:</b> ${esc(def.passive.desc)}<br><b>Z · ${esc(def.active.name)}:</b> ${esc(def.active.desc)} (${def.active.cd} s)</div>`;
    box.classList.add('show');
  }

  // ---------------- prévia 3D ----------------
  _initPreview() {
    const canvas = this.el.querySelector('.lb-preview');
    this.canvas = canvas;
    this.r3 = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.r3.toneMapping = ACESFilmicToneMapping;
    this.r3.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.scene = new Scene();
    this.scene.add(new AmbientLight(0x6a5cff, 1.1));
    const key = new DirectionalLight(0xffffff, 2.2);
    key.position.set(1.5, 2, 2.5);
    const rim = new DirectionalLight(0xff3fbf, 2);
    rim.position.set(-2, 1, -1.5);
    const rim2 = new DirectionalLight(0x00d5ff, 1.6);
    rim2.position.set(2, 0.5, -1.5);
    this.scene.add(key, rim, rim2);
    this.cam = new PerspectiveCamera(30, 1, 0.1, 50);
    this.cam.position.set(0, 1.25, 5.2);
    this.cam.lookAt(0, 0.95, 0);
    const discMat = new MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.25 });
    const disc = new Mesh(new CylinderGeometry(0.75, 0.75, 0.02, 40), discMat);
    disc.position.y = -0.01;
    this.scene.add(disc);
    this.disc = disc;
    this.rig = new Rig();
    this.scene.add(this.rig.root);
    this._idlePose();
    // toggle automático/manual embaixo do modelo, com troca inteligente (ver menu/spin.js)
    this.spin = new SpinControl({ canvas, bar: this.el.querySelector('.lb-spin'), settings: this.settings });
    this.camLook = new Vector3(0, 0.95, 0);
    this.camPos = new Vector3(0, 1.25, 5.2);
    this.t0 = performance.now();
    this.tPrev = this.t0;
    this._loop();
  }

  // câmera da prévia: aproxima da cabeça ou desce para as pernas enquanto mostra a peça
  _frameCamera(dt) {
    if (this.inspect) return;
    const part = this.spin.focusT?.part;
    const look = part === 'head' ? 1.45 : part === 'legs' ? 0.55 : 0.95;
    const dist = part === 'head' ? 3.6 : part === 'legs' ? 4.3 : 5.2;
    const k = 1 - Math.exp(-dt * 4);
    this.camLook.y += (look - this.camLook.y) * k;
    this.camPos.y += (look + 0.3 - this.camPos.y) * k;
    this.camPos.z += (dist - this.camPos.z) * k;
    this.cam.position.copy(this.camPos);
    this.cam.lookAt(this.camLook);
  }

  // pose de guarda relaxada (o rig sem animador fica em pé, braços pendendo)
  _idlePose() {
    const r = this.rig;
    for (const a of r.arms) {
      a.upper.rotation.set(0.05, 0, a.s * 0.18, 'XZY');
      a.fore.rotation.set(-0.35, 0, 0, 'XZY');
    }
    for (const l of r.legs) l.thigh.rotation.set(0, 0, l.s * 0.08, 'XZY');
    for (const l of r.legs) l.foot.rotation.set(0, 0, -l.s * 0.08, 'XZY');
  }

  _loop() {
    if (!this.open || this._raf) return;
    const step = () => {
      this._raf = null;
      if (!this.open) return;
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;
      if (w && h && (this.canvas.width !== Math.floor(w * this.r3.getPixelRatio()) || this.canvas.height !== Math.floor(h * this.r3.getPixelRatio()))) {
        this.r3.setSize(w, h, false);
        this.cam.aspect = w / h;
        this.cam.updateProjectionMatrix();
      }
      const now = performance.now();
      const t = (now - this.t0) / 1000;
      const dt = Math.min(0.25, (now - this.tPrev) / 1000);
      this.tPrev = now;
      const yaw = this.spin.update(dt);
      this.rig.root.rotation.y = yaw;
      if (this.weaponModel) this.weaponModel.rotation.y = yaw;
      this._frameCamera(dt);
      this.rig.chest.rotation.x = Math.sin(t * 1.6) * 0.02; // respiração
      animateAppearance(this.rig, t);
      this.r3.render(this.scene, this.cam);
      this._raf = requestAnimationFrame(step);
    };
    this._raf = requestAnimationFrame(step);
  }
}
