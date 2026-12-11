import { BODIES } from '../../game/catalog.js';
import { MAX_PROFILES, blankProfile } from '../../game/profile.js';
import { DURATIONS, MAPS, MAP_ORDER, MODES, MODE_ORDER, fixCombo, mapWarning, modeAllowsMap } from '../../game/matchRules.js';
import { SETTINGS } from './settings.js';
import { MenuNav } from './nav.js';
import { fillPortraits } from './thumbs.js';
import './menu.css';

// Casca de menus do jogo: título, menu principal, Single player, Multiplayer (salas no servidor
// local), Personagem (lista de até 20 + editor), Opções, Quem somos nós e a pausa da partida.
// A cidade continua viva no fundo; o personagem ativo aparece nela como "herói" do menu.
//
// game = { inGame, online, seedParam, startSolo(o), startOnline(o, cb), cancelOnline(), resume(),
//          leaveToMenu(), listRooms(), session(), setHero(profile) }

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const bodyName = (id) => BODIES.find((b) => b.id === id)?.name ?? '';
const ago = (t) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 90) return 'agora há pouco';
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return `há ${Math.round(s / 86400)} dia(s)`;
};

const MAIN_ITEMS = [
  { id: 'sp', name: 'Single player', sub: 'explore a cidade sozinho ou treine contra bots' },
  { id: 'mp', name: 'Multiplayer', sub: 'partida rápida, salas abertas, criar sala, código' },
  { id: 'chars', name: 'Personagem', sub: 'monte e guarde até 20 personagens' },
  { id: 'options', name: 'Opções', sub: 'áudio, gráfico, tela e controle' },
  { id: 'about', name: 'Quem somos nós', sub: 'quem faz o NinjaPunk' },
];

// modos e mapas vêm das regras compartilhadas com o servidor (ready = já implementado)
const MODES_UI = MODE_ORDER.map((id) => ({ id, name: MODES[id].name, ok: MODES[id].ready }));
const MAPS_UI = MAP_ORDER.map((id) => ({ id, name: MAPS[id].name, ok: MAPS[id].ready }));
const PHASE_UI = { warmup: 'aquecendo', countdown: 'começando', match: 'em partida', results: 'resultados' };
const WATCH_UI = [
  { id: 'off', name: 'Ninguém' },
  { id: 'link', name: 'Quem tem o código' },
  { id: 'public', name: 'Qualquer um' },
];

const KEYS_UI = [
  ['WASD', 'mover'], ['Shift', 'corrida ninja'], ['Espaço', 'pular'], ['Ctrl', 'slide / planar'], ['T', 'escalar'],
  ['Q / E', 'ganchos'], ['R (segurar)', 'linha de balanço'], ['V', 'troca o ombro'], ['Botão esq.', 'ataque (segure: pesado)'],
  ['Botão dir.', 'escudo / parry (com arma de fogo: mira no ombro)'], ['C', 'esquiva'], ['Tab', 'travar alvo'], ['Roda', 'troca de arma'], ['G', 'pistola/pesada (segure: recarrega)'],
  ['F', 'corpo a corpo'], ['1 2 3 4', 'habilidades das peças'], ['Z', 'ativa da arma'], ['X', 'acessório'], ['M', 'mapa'], ['J', 'caçar alvo'],
  ['P ou Esc', 'pausa'], ['H', 'esconde a ajuda'],
];

export class Shell {
  constructor({ game, store, settings, createEditor }) {
    this.game = game;
    this.store = store;
    this.settings = settings;
    this.createEditor = createEditor; // () => Lobby (criado na primeira vez que abre o editor)
    this.editor = null;
    this.stack = [];
    this.screen = null;
    this.modal = null;
    this.selChar = store.activeId;
    this.optTab = 'audio';
    this.rooms = { state: 'idle', list: [], error: '' };
    this.createForm = { name: '', password: '', public: true, duration: 10, custom: 15, maxPlayers: 8, mode: 'deathmatch', map: 'infinite', spectators: 'link' };
    this.solo = { seed: game.seedParam, bots: 3 };

    this.el = document.createElement('div');
    this.el.id = 'shell';
    this.el.innerHTML = `<div class="sh-bg"></div><div class="sh-body"></div><div class="sh-foot"></div><div class="sh-modal hidden"></div><button class="sh-fs" data-act="fullscreen" aria-label="Tela cheia" title="Tela cheia"></button>`;
    document.body.appendChild(this.el);
    // botão de tela cheia no canto (some onde o navegador não deixa, como no iPhone)
    this.fsBtn = this.el.querySelector('.sh-fs');
    this.fsOn = false; // no Electron a janela inteira vai para tela cheia (document.fullscreenElement fica vazio)
    if (!window.__NP_ELECTRON?.fullscreen && !document.fullscreenEnabled) this.fsBtn.hidden = true;
    const fsSync = () => {
      const on = this._isFull();
      this.fsBtn.classList.toggle('on', on);
      this.fsBtn.setAttribute('aria-label', on ? 'Sair da tela cheia' : 'Tela cheia');
      this.fsBtn.title = this.fsBtn.getAttribute('aria-label');
    };
    document.addEventListener('fullscreenchange', fsSync);
    // no Electron o F11 também muda a janela: o estado vem do tamanho real dela
    if (window.__NP_ELECTRON?.fullscreen) window.addEventListener('resize', () => {
      this.fsOn = Math.abs(window.innerWidth - screen.width) < 2 && Math.abs(window.innerHeight - screen.height) < 2;
      fsSync();
    });
    this._fsSync = fsSync;
    fsSync();
    this.body = this.el.querySelector('.sh-body');
    this.foot = this.el.querySelector('.sh-foot');
    this.modalEl = this.el.querySelector('.sh-modal');
    this.el.addEventListener('click', (e) => this._click(e));
    this.el.addEventListener('input', (e) => this._input(e));
    this.el.addEventListener('change', (e) => e.target.dataset.set && e.target.tagName === 'SELECT' && this._input(e));

    this.nav = new MenuNav({
      getRoot: () => (this.modal ? this.modalEl : this.screen === 'editor' ? this.editor?.el : this.body),
      isActive: () => this.open,
      onBack: () => this.back(),
      onTab: (d) => this._tab(d),
      onLook: (x, dt) => this.screen === 'editor' && this.editor?.spin.nudge(x * 3, dt),
    });
    this.open = false;
  }

  _isFull() {
    return window.__NP_ELECTRON?.fullscreen ? this.fsOn : !!document.fullscreenElement;
  }

  toggleFullscreen() {
    if (window.__NP_ELECTRON?.fullscreen) {
      this.fsOn = !this.fsOn;
      window.__NP_ELECTRON.fullscreen(this.fsOn);
    } else if (document.fullscreenElement) document.exitFullscreen?.();
    else {
      document.documentElement
        .requestFullscreen?.({ navigationUI: 'hide' })
        // no celular, tela cheia já trava deitado (onde o navegador deixa)
        .then(() => matchMedia('(pointer: coarse)').matches && screen.orientation?.lock?.('landscape').catch(() => {}))
        .catch(() => {});
    }
    this._fsSync();
  }

  // ---------------- pilha de telas ----------------
  show(id, { reset = false } = {}) {
    if (reset) this.stack = [];
    if (this.screen && this.screen !== id && !reset) this.stack.push(this.screen);
    this._go(id);
  }

  _go(id) {
    this.screen = id;
    this.open = true;
    this.el.classList.remove('hidden');
    this.el.dataset.screen = id;
    const inEditor = id === 'editor';
    this.el.classList.toggle('editing', inEditor);
    if (!inEditor) this.editor?.hide();
    this.render();
    requestAnimationFrame(() => this.nav.focusFirst());
  }

  back() {
    if (this.modal) return this.closeModal(this.modal.cancel);
    switch (this.screen) {
      case 'title':
        return;
      case 'main':
        return this.show('title', { reset: true });
      case 'pause':
        return this.game.resume();
      case 'editor':
        return this._leaveEditor();
      default: {
        const prev = this.stack.pop() ?? (this.game.inGame ? 'pause' : 'main');
        this._go(prev);
      }
    }
  }

  hide() {
    this.open = false;
    this.el.classList.add('hidden');
    this.editor?.hide();
    this.closeModal();
  }

  _tab(d) {
    if (this.screen === 'options') {
      const tabs = ['audio', 'gfx', 'display', 'input'];
      this.optTab = tabs[(tabs.indexOf(this.optTab) + d + tabs.length) % tabs.length];
      this.render();
      return true;
    }
    if (this.screen === 'editor' && this.editor) {
      const tabs = ['look', 'parts', 'weapons', 'gear', 'attrs'];
      this.editor._setTab(tabs[(tabs.indexOf(this.editor.tab) + d + tabs.length) % tabs.length]);
      return true;
    }
    return false;
  }

  poll(dt) {
    this.nav.poll(dt);
  }

  // ---------------- render ----------------
  render() {
    const fn = this[`_r_${this.screen}`];
    this.body.innerHTML = fn ? fn.call(this) : '';
    this.foot.innerHTML = this._footer();
    fillPortraits(this.el, (id) => this.store.get(id)?.profile);
  }

  _footer() {
    if (this.screen === 'title') return '';
    const back = this.screen === 'main' ? 'título' : this.screen === 'pause' ? 'voltar ao jogo' : 'voltar';
    return `<span><kbd>↑↓←→</kbd><kbd class="pad">✚</kbd> navegar</span><span><kbd>Enter</kbd><kbd class="pad">A</kbd> escolher</span><span><kbd>Esc</kbd><kbd class="pad">B</kbd> ${back}</span>${['options', 'editor'].includes(this.screen) ? '<span><kbd>Q</kbd><kbd>E</kbd><kbd class="pad">LB</kbd><kbd class="pad">RB</kbd> abas</span>' : ''}<span class="ver">NinjaPunk · protótipo</span>`;
  }

  _head(title, sub = '') {
    return `<header class="sh-head"><button class="sh-back" data-act="back" aria-label="Voltar">‹</button><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div></header>`;
  }

  _heroCard() {
    const e = this.store.active;
    if (!e) return `<button class="sh-hero empty" data-act="go" data-to="chars"><div class="ph">?</div><div><b>Nenhum personagem</b><small>monte o seu primeiro</small></div></button>`;
    return `<button class="sh-hero" data-act="go" data-to="chars"><img data-portrait="${e.id}" alt="" /><div><small>jogando com</small><b>${esc(e.profile.name)}</b><small>${esc(bodyName(e.profile.look.body))} · trocar</small></div></button>`;
  }

  _r_title() {
    return `<div class="sh-title">
      <div class="logo">NINJA<span>PUNK</span></div>
      <div class="tag">cidade infinita</div>
      <button class="press" data-act="go" data-to="main" data-autofocus><span class="kb-only">pressione <kbd>Enter</kbd> ou <kbd class="pad">A</kbd> · clique para começar</span><span class="touch-only">toque para começar</span></button>
    </div>`;
  }

  _r_main() {
    return `<div class="sh-main">
      <div class="logo small">NINJA<span>PUNK</span></div>
      <nav class="sh-list">${MAIN_ITEMS.map((it, i) => `<button class="sh-item" data-act="go" data-to="${it.id}" ${i === 0 ? 'data-autofocus' : ''}><b>${it.name}</b><small>${it.sub}</small></button>`).join('')}${window.__NP_ELECTRON ? '<button class="sh-item" data-act="quit"><b>Sair</b><small>fecha o jogo</small></button>' : ''}</nav>
    </div>${this._heroCard()}`;
  }

  // ---------- Personagem ----------
  _r_chars() {
    const list = this.store.list;
    const n = list.length;
    if (!n) {
      return `${this._head('Personagem')}
        <div class="sh-empty"><div class="hex">⬡</div><h2>Monte seu primeiro personagem</h2>
        <p>Escolha corpo, cabeça, braços, pernas, armas e cores com as peças do jogo. Você pode guardar até ${MAX_PROFILES} personagens.</p>
        <button class="sh-btn primary" data-act="char-new" data-autofocus>+ Novo personagem</button></div>`;
    }
    if (!this.store.get(this.selChar)) this.selChar = this.store.activeId;
    const sel = this.store.get(this.selChar);
    const cards = list
      .map(
        (e) => `<button class="sh-char${e.id === this.selChar ? ' sel' : ''}${e.id === this.store.activeId ? ' active' : ''}" data-act="char-sel" data-id="${e.id}" ${e.id === this.selChar ? 'data-autofocus' : ''}>
          <img data-portrait="${e.id}" alt="" /><b>${esc(e.profile.name)}</b><small>${esc(bodyName(e.profile.look.body))}</small>${e.id === this.store.activeId ? '<i class="tagx">em uso</i>' : ''}</button>`,
      )
      .join('');
    const add = this.store.full
      ? `<div class="sh-char add off" title="Limite de ${MAX_PROFILES} personagens">limite de ${MAX_PROFILES}<small>apague um para criar outro</small></div>`
      : `<button class="sh-char add" data-act="char-new"><span>+</span>Novo personagem</button>`;
    return `${this._head('Personagem', `${n} de ${MAX_PROFILES} personagens · escolha um para jogar ou editar`)}
      <div class="sh-chars">
        <div class="grid">${cards}${add}</div>
        <aside class="sh-charside">
          <img class="big" data-portrait="${sel.id}" alt="" />
          <h2>${esc(sel.profile.name)}</h2>
          <p>${esc(bodyName(sel.profile.look.body))} · editado ${ago(sel.updated)}</p>
          <button class="sh-btn primary" data-act="char-use" ${sel.id === this.store.activeId ? 'disabled' : ''}>${sel.id === this.store.activeId ? 'Em uso' : 'Usar este'}</button>
          <button class="sh-btn" data-act="char-edit">Editar</button>
          <button class="sh-btn" data-act="char-dup" ${this.store.full ? 'disabled title="Limite de 20"' : ''}>Duplicar</button>
          <button class="sh-btn danger" data-act="char-del">Apagar</button>
        </aside>
      </div>`;
  }

  openEditor(id, isNew = false) {
    this.editor ??= this.createEditor({
      onSave: (p) => this._saveEditor(p),
      onCancel: (dirty) => this._leaveEditor(dirty),
    });
    this.editing = { id: isNew ? null : id };
    const base = isNew ? blankProfile(this.store.list) : this.store.get(id).profile;
    this.editor.edit(base, { crumb: isNew ? '› novo personagem' : `› editando ${base.name}` });
    if (this.screen !== 'editor') this.stack.push(this.screen);
    this._go('editor');
    this.editor.show();
  }

  _saveEditor(p) {
    const e = this.store.put(this.editing?.id ?? null, p);
    if (!e) return this.alert('Limite atingido', `Você já tem ${MAX_PROFILES} personagens. Apague um para salvar outro.`);
    this.selChar = e.id;
    this.game.setHero(e.profile);
    this.editor.dirty = false;
    this._exitEditor();
  }

  _leaveEditor(dirty = this.editor?.dirty) {
    if (!dirty) return this._exitEditor();
    this.confirm('Descartar mudanças?', 'As mudanças neste personagem não foram salvas.', 'Descartar', () => this._exitEditor(), { danger: true });
  }

  _exitEditor() {
    this.editor?.hide();
    const prev = this.stack.pop() ?? 'chars';
    this._go(prev === 'editor' ? 'chars' : prev);
  }

  // ---------- Single player ----------
  _needChar(then) {
    if (this.store.active) return then();
    this.confirm('Crie um personagem', 'Para jogar você precisa montar um personagem primeiro.', 'Montar agora', () => this.openEditor(null, true));
  }

  _r_sp() {
    const s = this.game.session();
    const cont = s
      ? `<button class="sh-mode" data-act="sp-cont" data-autofocus><b>Continuar</b><small>${esc(s.char || '')} · cidade "${esc(s.seed)}" · ${ago(s.t)}</small></button>`
      : `<div class="sh-mode off"><b>Continuar</b><small>nenhuma sessão salva ainda</small></div>`;
    return `${this._head('Single player', 'sessão solo na cidade')}
      <div class="sh-cols">
        <div class="sh-modes">
          ${cont}
          <div class="sh-mode form">
            <b>Exploração livre</b><small>sem bots: só você, a cidade e o parkour</small>
            <label>Cidade (semente)<span class="row"><input data-bind="solo.seed" value="${esc(this.solo.seed)}" maxlength="24" spellcheck="false" /><button class="sh-btn small" data-act="sp-rand">aleatória</button></span></label>
            <button class="sh-btn primary" data-act="sp-free" ${s ? '' : 'data-autofocus'}>Explorar</button>
          </div>
          <div class="sh-mode form">
            <b>Treino com bots</b><small>bots de treino na mesma cidade · B põe mais um, N tira</small>
            <label>Bots<span class="row stepper"><button class="sh-btn small" data-act="sp-bots" data-d="-1">−</button><output>${this.solo.bots}</output><button class="sh-btn small" data-act="sp-bots" data-d="1">+</button></span></label>
            <button class="sh-btn primary" data-act="sp-bots-go">Treinar</button>
          </div>
        </div>
      </div>${this._heroCard()}`;
  }

  // ---------- Multiplayer ----------
  _r_mp() {
    return `${this._head('Multiplayer', 'quem cria a sala hospeda a partida no próprio jogo · até 16 por sala')}
      <div class="sh-modes wide">
        <button class="sh-mode" data-act="mp-quick" data-autofocus><b>Partida rápida</b><small>entra na sala rápida com mais gente, ou abre uma</small></button>
        <button class="sh-mode" data-act="go" data-to="rooms"><b>Salas abertas</b><small>veja as salas públicas e escolha uma</small></button>
        <button class="sh-mode" data-act="go" data-to="create"><b>Criar sala</b><small>nome, senha, duração e vagas</small></button>
        <button class="sh-mode" data-act="go" data-to="code"><b>Entrar com código</b><small>código de 6 letras que um amigo passou</small></button>
        <button class="sh-mode span" data-act="mp-watch"><b>Assistir uma partida</b><small>só olhar, sem jogar: a sala aberta a espectadores com mais gente</small></button>
      </div>${this._heroCard()}`;
  }

  _r_rooms() {
    const r = this.rooms;
    let body;
    if (r.state === 'loading') body = `<div class="sh-note">procurando salas…</div>`;
    else if (r.state === 'error') body = `<div class="sh-note err">${esc(r.error)}<br><small>Confira a internet e tente atualizar de novo.</small></div>`;
    else if (!r.list.length) body = `<div class="sh-note">Nenhuma sala pública agora.<br><button class="sh-btn" data-act="go" data-to="create">Criar uma sala</button> <button class="sh-btn" data-act="mp-quick">Partida rápida</button></div>`;
    else
      body = `<table class="sh-table"><thead><tr><th>Sala</th><th>Modo</th><th>Jogadores</th><th>Estado</th><th></th></tr></thead><tbody>${r.list
        .map(
          (x) => `<tr><td><b>${esc(x.name)}</b> <small>${esc(x.code)}</small></td><td>${esc(MODES[x.mode]?.name ?? x.mode)}${x.map && MAPS[x.map] ? ` <small>${esc(MAPS[x.map].name)}</small>` : ''}</td><td>${x.players}/${x.max}</td><td>${PHASE_UI[x.phase] ?? esc(x.phase)}${x.locked ? ' · 🔒' : ''}</td>
          <td class="acts"><button class="sh-btn small" data-act="room-join" data-code="${esc(x.code)}" data-locked="${x.locked ? 1 : ''}" ${x.players >= x.max ? 'disabled' : ''}>${x.players >= x.max ? 'cheia' : 'Entrar'}</button>${
            x.watch && x.watch !== 'off' && x.players > 0
              ? ` <button class="sh-btn small ghost" data-act="room-watch" data-code="${esc(x.code)}" data-locked="${x.locked ? 1 : ''}" ${(x.specs ?? 0) >= (x.maxSpecs ?? 8) ? 'disabled' : ''} title="só assistir, sem ocupar vaga">${(x.specs ?? 0) >= (x.maxSpecs ?? 8) ? 'sem lugar' : `Assistir${x.specs ? ` · ${x.specs}` : ''}`}</button>`
              : ''
          }</td></tr>`,
        )
        .join('')}</tbody></table>`;
    return `${this._head('Salas abertas', 'salas públicas abertas agora')}
      <div class="sh-toolbar"><button class="sh-btn" data-act="rooms-refresh" data-autofocus>Atualizar</button><span>${r.state === 'ok' ? `${r.list.length} sala(s)` : ''}</span></div>
      <div class="sh-panel">${body}</div>`;
  }

  _seg(bind, opts, cur) {
    return `<div class="sh-seg">${opts
      .map((o) => `<button data-act="seg" data-bind="${bind}" data-v="${o.id}" class="${String(o.id) === String(cur) ? 'on' : ''}" ${o.ok === false ? `disabled title="${o.why ?? 'em breve'}"` : ''}>${o.name}${o.ok === false ? `<i>${o.why ? 'não combina' : 'em breve'}</i>` : ''}</button>`)
      .join('')}</div>`;
  }

  _r_create() {
    const f = this.createForm;
    const durs = DURATIONS.map((d) => ({ id: d, name: d ? `${d} min` : 'Infinito' }));
    durs.splice(3, 0, { id: 'custom', name: 'Personalizado' });
    return `${this._head('Criar sala', 'você vira o anfitrião (pode expulsar e começar a partida)')}
      <div class="sh-form">
        <label>Nome da sala<input data-bind="create.name" value="${esc(f.name)}" maxlength="24" placeholder="Sala de ${esc(this.store.active?.profile.name ?? 'Ninja')}" data-autofocus /></label>
        <label>Senha <small>(opcional)</small><input data-bind="create.password" value="${esc(f.password)}" maxlength="24" type="password" autocomplete="new-password" /></label>
        <label class="chk"><input type="checkbox" data-bind="create.public" ${f.public ? 'checked' : ''} /> Aparece em Salas abertas</label>
        <div class="fld"><span>Modo</span>${this._seg('create.mode', MODES_UI.map((m) => ({ ...m, ok: !!m.ok })), f.mode)}</div>
        <div class="fld"><span>Mapa</span>${this._seg('create.map', MAPS_UI.map((m) => (m.ok && !modeAllowsMap(f.mode, m.id) ? { ...m, ok: false, why: `${MODES[f.mode].name} não usa este mapa` } : { ...m, ok: !!m.ok })), f.map)}</div>
        <div class="fld"><span>Duração</span>${this._seg('create.duration', durs, f.duration)}
          ${f.duration === 'custom' ? `<label class="inline">minutos <input type="number" min="1" max="120" data-bind="create.custom" value="${f.custom}" /></label>` : ''}</div>
        <div class="fld"><span>Quem pode assistir</span>${this._seg('create.spectators', WATCH_UI, f.spectators)}</div>
        <div class="fld"><span>Vagas</span><span class="row stepper"><button class="sh-btn small" data-act="cr-max" data-d="-1">−</button><output>${f.maxPlayers}</output><button class="sh-btn small" data-act="cr-max" data-d="1">+</button></span></div>
        ${this.createNotes?.length ? `<p class="sh-hint warn">${this.createNotes.map(esc).join('<br>')}</p>` : ''}
        ${mapWarning(this._createRules()) ? `<p class="sh-hint warn">${esc(mapWarning(this._createRules()))}</p>` : ''}
        <p class="sh-hint">Outros modos e tamanhos de mapa chegam numa próxima etapa. A cidade da sala é a mesma desta tela.</p>
        <button class="sh-btn primary big" data-act="cr-go">Criar e entrar</button>
      </div>`;
  }

  // regras que o formulário de criar sala vai mandar
  _createRules() {
    const f = this.createForm;
    const duration = f.duration === 'custom' ? Math.max(1, Math.min(120, Math.round(Number(f.custom) || 15))) : f.duration;
    return { mode: f.mode, map: f.map, duration, maxPlayers: f.maxPlayers, scoreLimit: f.scoreLimit ?? MODES[f.mode]?.scoreLimit ?? 0, spectators: f.spectators ?? 'link' };
  }

  _r_code() {
    return `${this._head('Entrar com código')}
      <div class="sh-form narrow">
        <label>Código da sala<input class="code" data-bind="code.code" maxlength="6" placeholder="ABC123" value="${esc(this.codeForm?.code ?? '')}" spellcheck="false" autocomplete="off" data-autofocus /></label>
        <label>Senha <small>(se a sala tiver)</small><input data-bind="code.password" type="password" maxlength="24" value="${esc(this.codeForm?.password ?? '')}" autocomplete="off" /></label>
        <button class="sh-btn primary big" data-act="code-go">Entrar</button>
        <button class="sh-btn big" data-act="code-watch">Só assistir</button>
        <p class="sh-hint">Assistir não ocupa vaga nem precisa de personagem. O link da partida também serve: ninjapunk2.vercel.app/?watch=CÓDIGO</p>
      </div>`;
  }

  // ---------- Opções ----------
  _row(k, label, fmt = (v) => v) {
    const d = SETTINGS[k];
    const v = this.settings.get(k);
    if (typeof d.def === 'boolean') return `<label class="opt"><span>${label}</span><input type="checkbox" class="sw" data-set="${k}" ${v ? 'checked' : ''} /></label>`;
    if (d.options) return `<label class="opt"><span>${label}</span><select data-set="${k}">${d.options.map((o) => `<option value="${o}" ${o === v ? 'selected' : ''}>${fmt(o)}</option>`).join('')}</select></label>`;
    return `<label class="opt"><span>${label}</span><input type="range" min="${d.min}" max="${d.max}" step="${d.step}" value="${v}" data-set="${k}" /><output data-out="${k}">${fmt(v)}</output></label>`;
  }

  _r_options() {
    const t = this.optTab;
    const tabs = [['audio', 'Áudio'], ['gfx', 'Gráfico'], ['display', 'Tela'], ['input', 'Controle']];
    const pct = (v) => `${v}%`;
    let rows = '';
    if (t === 'audio')
      rows = `${this._row('audio.master', 'Volume geral', pct)}${this._row('audio.music', 'Música', pct)}${this._row('audio.sfx', 'Efeitos', pct)}${this._row('audio.voice', 'Vozes dos robôs', pct)}${this._row('audio.muteUnfocused', 'Silenciar fora da janela')}
        ${this._row('audio.dynamic', 'Faixa dinâmica', (v) => ['Compacta (noturno)', 'Padrão', 'Ampla'][v])}
        <h3>Acessibilidade</h3>
        ${this._row('audio.onomato', 'Onomatopeias na tela', (v) => ['Desligadas', 'Só combate', 'Tudo'][v])}${this._row('audio.soundViz', 'Indicador visual de som (setas na borda)')}${this._row('audio.mono', 'Áudio mono')}${this._row('audio.softHighs', 'Suavizar agudos estridentes')}${this._row('audio.tinnitus', 'Zumbido depois de explosão perto')}
        <p class="sh-hint">Todos os sons são gerados na hora pelo jogo. Use fone de ouvido para ouvir de onde vêm os passos e tiros.</p>`;
    else if (t === 'gfx')
      rows = `${this._row('gfx.renderScale', 'Escala de renderização', pct)}${this._row('gfx.maxDpr', 'Densidade máxima de pixels', (v) => `${v}x`)}${this._row('gfx.dynamicRes', 'Resolução dinâmica (abaixa se o FPS cair)')}${this._row('gfx.bloom', 'Brilho do neon (bloom)')}${this._row('gfx.rain', 'Chuva')}
        <p class="sh-hint">Distância de visão e qualidade da cidade entram com o estudo de iluminação.</p>`;
    else if (t === 'display')
      rows = `<label class="opt"><span>Tela cheia</span><button class="sh-btn small" data-act="fullscreen">${this._isFull() ? 'Sair da tela cheia' : 'Entrar em tela cheia'}</button></label>
        ${this._row('display.fov', 'Campo de visão', (v) => `${v > 0 ? '+' : ''}${v}°`)}${this._row('display.brightness', 'Brilho', pct)}${this._row('display.hudScale', 'Tamanho do HUD', pct)}${this._row('display.showFps', 'Mostrar FPS e dados técnicos')}${this._row('display.showHelp', 'Mostrar ajuda de teclas')}`;
    else
      rows = `${this._row('input.mouseSens', 'Sensibilidade do mouse', pct)}${this._row('input.invertY', 'Inverter eixo vertical')}${this._row('input.padSens', 'Sensibilidade do analógico', pct)}${this._row('input.vibration', 'Vibração do controle')}
        <h3>Teclas</h3><div class="sh-keys">${KEYS_UI.map(([k, a]) => `<div><kbd>${k}</kbd><span>${a}</span></div>`).join('')}</div>
        <p class="sh-hint">Trocar teclas entra numa próxima etapa. Controles de Xbox, PlayStation e Switch funcionam sem configurar.</p>`;
    return `${this._head('Opções')}
      <div class="sh-tabs">${tabs.map(([id, n]) => `<button data-act="opt-tab" data-tab="${id}" class="${id === t ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="sh-panel opts">${rows}<div class="sh-toolbar"><button class="sh-btn" data-act="opt-reset">Restaurar padrão desta aba</button></div></div>`;
  }

  _r_about() {
    return `${this._head('Quem somos nós')}
      <div class="sh-about">
        <div class="ava">GM</div>
        <div>
          <h2>Gio Martins</h2>
          <p>Criador do NinjaPunk. Desenvolvedor e game designer, apaixonado por jogos de ação, parkour e cidades cyberpunk. O NinjaPunk nasceu da vontade de juntar movimento ninja, combate rápido e uma cidade infinita gerada por código, onde cada partida acontece num lugar novo.</p>
          <a class="sh-btn primary" href="https://github.com/galadss" target="_blank" rel="noopener noreferrer" data-autofocus>GitHub · galadss ↗</a>
          <h3>Créditos</h3>
          <p class="cred">Feito com Three.js e Vite · fonte Chakra Petch (SIL Open Font License) · desenvolvido com a ajuda do Claude.</p>
        </div>
      </div>`;
  }

  _r_pause() {
    const online = this.game.online;
    return `<div class="sh-pause">
      <h1>${online ? 'Menu' : 'Pausado'}</h1>
      ${online ? '<p>A partida continua rolando enquanto este menu está aberto.</p>' : ''}
      <nav class="sh-list">
        <button class="sh-item" data-act="resume" data-autofocus><b>Continuar</b></button>
        <button class="sh-item" data-act="go" data-to="chars"><b>Personagem</b></button>
        <button class="sh-item" data-act="go" data-to="options"><b>Opções</b></button>
        <button class="sh-item" data-act="leave"><b>${online ? 'Sair da partida' : 'Menu principal'}</b></button>
      </nav></div>`;
  }

  // ---------------- modais ----------------
  confirm(title, text, okLabel, onOk, { danger = false, cancelLabel = 'Cancelar' } = {}) {
    this._modal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="acts"><button class="sh-btn" data-act="modal-cancel" data-autofocus>${esc(cancelLabel)}</button><button class="sh-btn ${danger ? 'danger' : 'primary'}" data-act="modal-ok">${esc(okLabel)}</button></div>`, { ok: onOk });
  }

  alert(title, text) {
    this._modal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="acts"><button class="sh-btn primary" data-act="modal-cancel" data-autofocus>Ok</button></div>`, {});
  }

  prompt(title, label, onOk, { type = 'text' } = {}) {
    this._modal(`<h2>${esc(title)}</h2><label class="mfield">${esc(label)}<input type="${type}" class="mval" maxlength="24" data-autofocus autocomplete="off" /></label><div class="acts"><button class="sh-btn" data-act="modal-cancel">Cancelar</button><button class="sh-btn primary" data-act="modal-ok">Entrar</button></div>`, {
      ok: () => onOk(this.modalEl.querySelector('.mval').value),
    });
    this.modalEl.querySelector('.mval').addEventListener('keydown', (e) => e.code === 'Enter' && this.closeModal(this.modal.ok));
  }

  connecting(text, onCancel) {
    this._modal(`<div class="spinner"></div><h2>${esc(text)}</h2><p class="mstatus">conectando…</p><div class="acts"><button class="sh-btn" data-act="modal-cancel" data-autofocus>Cancelar</button></div>`, { cancel: onCancel });
  }

  _modal(html, handlers) {
    this.modal = handlers;
    this.modalEl.innerHTML = `<div class="box">${html}</div>`;
    this.modalEl.classList.remove('hidden');
    requestAnimationFrame(() => this.nav.focusFirst());
  }

  closeModal(fn) {
    if (!this.modal) return;
    this.modal = null;
    this.modalEl.classList.add('hidden');
    this.modalEl.innerHTML = '';
    fn?.();
    if (this.open) requestAnimationFrame(() => this.nav.focusFirst());
  }

  // ---------------- ações ----------------
  _click(e) {
    const a = e.target.closest('[data-act]');
    if (!a || a.disabled) return;
    const act = a.dataset.act;
    const g = this.game;
    switch (act) {
      case 'back':
        return this.back();
      case 'go': {
        const to = a.dataset.to;
        if (to === 'rooms') this._loadRooms();
        if (to === 'create' && !this.store.active) return this._needChar(() => {});
        return this.show(to);
      }
      case 'modal-ok':
        return this.closeModal(this.modal?.ok);
      case 'modal-cancel':
        return this.closeModal(this.modal?.cancel);
      case 'resume':
        return g.resume();
      case 'leave':
        if (g.online) return this.confirm('Sair da partida?', 'Você sai da sala e volta ao menu principal.', 'Sair', () => g.leaveToMenu(), { danger: true });
        return g.leaveToMenu();
      // personagem
      case 'char-new':
        return this.openEditor(null, true);
      case 'char-sel':
        this.selChar = a.dataset.id;
        return this.render();
      case 'char-use':
        this.store.setActive(this.selChar);
        g.setHero(this.store.active.profile);
        return this.render();
      case 'char-edit':
        return this.openEditor(this.selChar);
      case 'char-dup': {
        const e2 = this.store.duplicate(this.selChar);
        if (e2) this.selChar = e2.id;
        g.setHero(this.store.activeProfile());
        return this.render();
      }
      case 'char-del': {
        const e2 = this.store.get(this.selChar);
        return this.confirm(`Apagar ${e2.profile.name}?`, 'Esse personagem some deste navegador. Não dá para desfazer.', 'Apagar', () => {
          this.store.remove(e2.id);
          this.selChar = this.store.activeId;
          g.setHero(this.store.activeProfile());
          this.render();
        }, { danger: true });
      }
      // single player
      case 'sp-cont':
        return this._needChar(() => g.startSolo({ cont: true }));
      case 'sp-rand':
        this.solo.seed = Math.random().toString(36).slice(2, 8);
        return this.render();
      case 'sp-free':
        return this._needChar(() => g.startSolo({ seed: this.solo.seed.trim() || 'ninjapunk', bots: 0 }));
      case 'sp-bots':
        this.solo.bots = Math.max(1, Math.min(8, this.solo.bots + Number(a.dataset.d)));
        return this.render();
      case 'sp-bots-go':
        return this._needChar(() => g.startSolo({ seed: this.solo.seed.trim() || 'ninjapunk', bots: this.solo.bots }));
      // multiplayer
      case 'mp-quick':
        return this._needChar(() => this._online({ quick: true }, 'Procurando partida'));
      case 'mp-watch':
        return this._online({ spectate: true }, 'Procurando uma partida para assistir');
      case 'rooms-refresh':
        return this._loadRooms();
      case 'room-join': {
        const code = a.dataset.code;
        if (a.dataset.locked) return this._needChar(() => this.prompt('Sala com senha', 'Senha', (pw) => this._online({ code, password: pw }, `Entrando na sala ${code}`), { type: 'password' }));
        return this._needChar(() => this._online({ code }, `Entrando na sala ${code}`));
      }
      case 'room-watch': {
        // espectador: não precisa de personagem nem ocupa vaga
        const code = a.dataset.code;
        if (a.dataset.locked) return this.prompt('Sala com senha', 'Senha', (pw) => this._online({ code, password: pw, spectate: true }, `Abrindo a sala ${code}`), { type: 'password' });
        return this._online({ code, spectate: true }, `Abrindo a sala ${code}`);
      }
      case 'code-watch': {
        const code = (this.codeForm?.code ?? '').trim().toUpperCase();
        if (!/^[A-Z0-9]{4,6}$/.test(code)) return this.alert('Código inválido', 'O código tem de 4 a 6 letras ou números.');
        return this._online({ code, password: this.codeForm?.password ?? '', spectate: true }, `Abrindo a sala ${code}`);
      }
      case 'seg': {
        const [obj, key] = a.dataset.bind.split('.');
        const v = a.dataset.v;
        if (obj === 'create') {
          this.createForm[key] = key === 'duration' && v !== 'custom' ? Number(v) : v;
          if (key === 'mode') delete this.createForm.scoreLimit;
          // modo que não aceita o mapa ou a duração atual: troca pelo padrão e avisa
          const { rules, notes } = fixCombo(this._createRules());
          this.createNotes = notes;
          if (rules.map !== this.createForm.map) this.createForm.map = rules.map;
          if (rules.duration !== this._createRules().duration) this.createForm.duration = rules.duration;
          if (rules.scoreLimit !== this._createRules().scoreLimit) this.createForm.scoreLimit = rules.scoreLimit;
        }
        return this.render();
      }
      case 'cr-max':
        this.createForm.maxPlayers = Math.max(2, Math.min(16, this.createForm.maxPlayers + Number(a.dataset.d)));
        return this.render();
      case 'cr-go':
        return this._needChar(() => {
          const f = this.createForm;
          const name = f.name.trim() || `Sala de ${this.store.activeProfile().name}`;
          this._online({ create: { name, password: f.password, public: f.public, rules: this._createRules() } }, `Criando ${name}`);
        });
      case 'code-go': {
        const code = (this.codeForm?.code ?? '').trim().toUpperCase();
        if (!/^[A-Z0-9]{4,6}$/.test(code)) return this.alert('Código inválido', 'O código tem de 4 a 6 letras ou números.');
        return this._needChar(() => this._online({ code, password: this.codeForm?.password ?? '' }, `Entrando na sala ${code}`));
      }
      // opções
      case 'opt-tab':
        this.optTab = a.dataset.tab;
        return this.render();
      case 'opt-reset':
        this.settings.reset(`${this.optTab}.`);
        return this.render();
      case 'quit':
        return this.confirm('Sair do jogo?', 'O NinjaPunk vai fechar.', 'Sair', () => window.__NP_ELECTRON?.quit(), { danger: true });
      case 'fullscreen':
        this.toggleFullscreen();
        setTimeout(() => this.screen === 'options' && this.render(), 300);
        return;
    }
  }

  _input(e) {
    const t = e.target;
    if (t.dataset.set) {
      const d = SETTINGS[t.dataset.set];
      const v = t.type === 'checkbox' ? t.checked : d.options ? Number(t.value) : Number(t.value);
      this.settings.set(t.dataset.set, v);
      const out = this.el.querySelector(`[data-out="${t.dataset.set}"]`);
      if (out) out.textContent = this._fmtOut(t.dataset.set, this.settings.get(t.dataset.set));
      return;
    }
    const bind = t.dataset.bind;
    if (!bind) return;
    const [obj, key] = bind.split('.');
    const v = t.type === 'checkbox' ? t.checked : t.value;
    if (obj === 'solo') this.solo[key] = v;
    else if (obj === 'create') this.createForm[key] = v;
    else if (obj === 'code') {
      this.codeForm ??= {};
      this.codeForm[key] = key === 'code' ? v.toUpperCase().replace(/[^A-Z0-9]/g, '') : v;
      if (key === 'code' && t.value !== this.codeForm.code) t.value = this.codeForm.code;
    }
  }

  _fmtOut(k, v) {
    if (k === 'display.fov') return `${v > 0 ? '+' : ''}${v}°`;
    if (k === 'gfx.maxDpr') return `${v}x`;
    return `${v}%`;
  }

  // ---------------- online ----------------
  _online(opts, label) {
    this.connecting(label, () => this.game.cancelOnline());
    this.game.startOnline(opts, {
      status: (txt) => {
        const st = this.modalEl.querySelector('.mstatus');
        if (st) st.textContent = txt;
      },
      fail: (msg) => {
        this.closeModal();
        this.alert('Não deu para entrar', msg);
      },
      joined: () => this.closeModal(),
    });
  }

  async _loadRooms() {
    this.rooms = { state: 'loading', list: [], error: '' };
    if (this.screen === 'rooms') this.render();
    try {
      const list = await this.game.listRooms();
      this.rooms = { state: 'ok', list, error: '' };
    } catch (err) {
      this.rooms = { state: 'error', list: [], error: String(err?.message ?? err) };
    }
    if (this.screen === 'rooms') {
      const focusRefresh = document.activeElement?.dataset?.act === 'rooms-refresh';
      this.render();
      if (focusRefresh) this.body.querySelector('[data-act="rooms-refresh"]')?.focus();
    }
  }
}
