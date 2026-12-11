import { Euler, Vector3 } from 'three';

// Modo espectador (E2): quem entra com ?watch= ou pelo botão "Assistir" não tem jogador. A câmera
// segue um jogador da sala (seguir: câmera própria em volta dele; visão: a mesma câmera que ele vê,
// pelo camYaw/camPitch que vem no estado) ou voa livre (drone). O main.js põe o "foco" no lugar do
// jogador local, então os chunks, a física e o reflexo acompanham o que está sendo assistido.
const MODE_NAME = { follow: 'SEGUINDO', view: 'VISÃO DO JOGADOR', free: 'CÂMERA LIVRE' };
const PITCH_MAX = 1.5;
const _e = new Euler(0, 0, 0, 'YXZ');
const _f = new Vector3();
const _r = new Vector3();

export class Spectator {
  constructor({ camera, camCtrl, physics, input }) {
    this.camera = camera;
    this.camCtrl = camCtrl;
    this.physics = physics;
    this.input = input;
    this.net = null;
    this.active = false;
    this.mode = 'follow';
    this.targetId = null;
    this.focus = new Vector3();
    this.drone = new Vector3();
    this.yaw = 0;
    this.pitch = 0.35;
    this.hudOn = true;
    this.feed = [];
    this._hudT = 0;
    // toque (E3): arrastar gira a câmera; na câmera livre, o lado esquerdo de baixo vira um analógico
    this.touchLook = { dx: 0, dy: 0 };
    this.joy = { f: 0, r: 0, id: null, x: 0, y: 0 };
    this.onMenu = null;
    this.onFullscreen = null;
    this.wake = null;
    this._ui();
    this._touch();
  }

  // entrou na sala só para assistir; at = onde a câmera livre começa se ainda não há ninguém para seguir
  begin(net, at) {
    this.net = net;
    this.active = true;
    this.drone.set(at.x, at.y + 30, at.z);
    this.focus.copy(at);
    this.root.style.display = '';
    this._wakeLock();
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && this._wakeLock());
    const c = net.client;
    c.on('kill', (m) => this._push(m.by ? `${net._name(m.by)} ✕ ${net._name(m.id)}` : `${net._name(m.id)} caiu`, 'kill'));
    c.on('player+', (m) => this._push(`${m.p?.name ?? 'alguém'} entrou`, 'info'));
    c.on('player-', (m) => {
      this._push(`${net._name(m.id)} saiu`, 'info');
      if (m.id === this.targetId) this.targetId = null;
    });
    c.on('chat', (m) => this._push(`${m.spec ? `${m.name ?? 'espectador'} (assistindo)` : net._name(m.id)}: ${m.text}`, 'chat'));
    c.on('match', (m) => {
      if (m.state === 'results' && m.winner) this._push(`VENCEDOR: ${net._name(m.winner)}`, 'kill');
    });
  }

  show(on) {
    // no toque a barra de botões fica sempre (é o único jeito de trazer o painel de volta)
    this.root.style.display = on && this.active ? '' : 'none';
    this.root.classList.toggle('bare', !this.hudOn);
  }

  // jogadores que dá para assistir (com estado recebido), na ordem em que entraram
  list() {
    if (!this.net) return [];
    return [...this.net.remotes.values()].filter((r) => !r.away && r.last);
  }

  target() {
    const r = this.targetId ? this.net?.remotes.get(this.targetId) : null;
    return r && !r.away && r.last ? r : null;
  }

  _pick(r) {
    if (!r || r.id === this.targetId) return;
    this.targetId = r.id;
    this.camCtrl.initialized = false; // a câmera pula direto para o novo alvo
    // começa atrás dele, olhando para onde ele olha (depois o mouse/dedo gira à vontade)
    this.camCtrl.yaw = r.cam.yaw;
    this.camCtrl.pitch = Math.max(0.1, r.cam.pitch);
    this.camCtrl.faceOpen(r.player.position, this.physics);
    if (this.mode === 'free') this.mode = 'follow';
    this._hudT = 1;
  }

  _cycle(step) {
    const l = this.list();
    if (!l.length) return;
    const i = l.findIndex((r) => r.id === this.targetId);
    this._pick(l[(i + step + l.length) % l.length]);
  }

  _setMode(m) {
    if (m === 'free' && this.mode !== 'free') {
      // a câmera livre começa onde a câmera está, olhando para o mesmo lado
      this.drone.copy(this.camera.position);
      this.yaw = this.camCtrl.yaw;
      this.pitch = this.camCtrl.pitch;
    }
    if (m !== 'free' && this.mode === 'free') this.camCtrl.initialized = false;
    this.mode = m;
    this._hudT = 1;
  }

  // teclas, alvo e foco. Devolve o jogador seguido (o main.js passa a posição dele à câmera de
  // terceira pessoa) ou null na câmera livre (aí a câmera já foi posicionada aqui).
  update(dt, mouse, sens = 1, inv = 1) {
    const inp = this.input;
    if (inp.takePress('KeyE') || inp.takePress('Mouse0')) this._cycle(1);
    if (inp.takePress('KeyQ') || inp.takePress('Mouse2')) this._cycle(-1);
    for (let k = 1; k <= 9; k++) if (inp.takePress(`Digit${k}`)) this._pick(this.list()[k - 1]);
    if (inp.takePress('KeyV')) this._setMode(this.mode === 'view' ? 'follow' : 'view');
    if (inp.takePress('KeyF')) this._setMode(this.mode === 'free' ? 'follow' : 'free');
    if (inp.takePress('KeyH')) this.hudOn = !this.hudOn;
    // arrastar o dedo conta como mouse
    mouse = { dx: mouse.dx + this.touchLook.dx, dy: mouse.dy + this.touchLook.dy, wheel: mouse.wheel };
    this.touchLook.dx = this.touchLook.dy = 0;

    let t = this.target();
    if (!t && this.mode !== 'free') {
      // quem estava sendo seguido saiu (ou ainda não chegou ninguém): pega o primeiro da lista
      const first = this.list()[0];
      if (first) this._pick(first);
      t = this.target();
    }
    const cc = this.camCtrl;
    if (this.mode === 'free' || !t) {
      this.yaw -= mouse.dx * 0.0022 * sens;
      this.pitch = Math.min(PITCH_MAX, Math.max(-PITCH_MAX, this.pitch + mouse.dy * 0.0022 * sens * inv));
      if (!t && this.mode !== 'free') {
        // sem ninguém para seguir: a câmera fica no ar e gira devagar
        this.yaw += dt * 0.08;
      }
      // drone: WASD/analógico anda para onde olha, Espaço sobe, Ctrl/C desce, Shift acelera
      const fast = inp.down('ShiftLeft', 'ShiftRight') ? 4 : 1;
      const v = 28 * fast * dt;
      const fw = (inp.down('KeyW') ? 1 : 0) - (inp.down('KeyS') ? 1 : 0) + (inp.stick?.f ?? 0) + this.joy.f;
      const rt = (inp.down('KeyD') ? 1 : 0) - (inp.down('KeyA') ? 1 : 0) + (inp.stick?.r ?? 0) + this.joy.r;
      const up = (inp.down('Space') ? 1 : 0) - (inp.down('ControlLeft', 'ControlRight', 'KeyC') ? 1 : 0);
      const cp = Math.cos(this.pitch);
      _f.set(-Math.sin(this.yaw) * cp, -Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
      _r.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      this.drone.addScaledVector(_f, fw * v).addScaledVector(_r, rt * v);
      this.drone.y += up * v;
      const ground = this.physics.terrain(this.drone.x, this.drone.z);
      this.drone.y = Math.min(ground + 600, Math.max(ground + 1.5, this.drone.y));
      const cam = this.camera;
      cam.position.copy(this.drone);
      cam.quaternion.setFromEuler(_e.set(-this.pitch, this.yaw, 0));
      // chunks em volta do ponto do chão logo abaixo (a câmera alta enxerga longe, mas o raio é o mesmo)
      this.focus.set(this.drone.x, ground, this.drone.z);
      return null;
    }
    if (this.mode === 'view') {
      // o que o jogador vê: a mesma direção da câmera dele (interpolada como o resto do estado)
      cc.yaw = t.cam.yaw;
      cc.pitch = t.cam.pitch;
    } else cc.applyInput({ dx: mouse.dx * sens, dy: mouse.dy * sens * inv, wheel: mouse.wheel });
    this.focus.copy(t.player.position);
    return t;
  }

  // a tela não apaga enquanto assiste (celular parado na mesa)
  async _wakeLock() {
    try {
      if (!this.active || this.wake || !navigator.wakeLock) return;
      this.wake = await navigator.wakeLock.request('screen');
      this.wake.addEventListener('release', () => (this.wake = null));
    } catch {
      /* sem permissão (aba em segundo plano, economia de bateria): tenta de novo ao voltar */
    }
  }

  // ---------- toque ----------
  _touch() {
    const look = new Map(); // dedos girando a câmera: id -> último x, y
    const onUi = (e) => e.target instanceof Element && e.target.closest('.sp-touch, .sh, .sh-modal, button');
    addEventListener(
      'touchstart',
      (e) => {
        if (!this.active || onUi(e)) return;
        for (const t of e.changedTouches) {
          // câmera livre: dedo que começa no canto de baixo à esquerda anda (analógico)
          if (this.mode === 'free' && this.joy.id == null && t.clientX < innerWidth * 0.4 && t.clientY > innerHeight * 0.45) {
            Object.assign(this.joy, { id: t.identifier, x: t.clientX, y: t.clientY, f: 0, r: 0 });
            this.elJoy.style.cssText = `display:block;left:${t.clientX}px;top:${t.clientY}px`;
          } else look.set(t.identifier, [t.clientX, t.clientY]);
        }
      },
      { passive: true },
    );
    addEventListener(
      'touchmove',
      (e) => {
        if (!this.active) return;
        for (const t of e.changedTouches) {
          if (t.identifier === this.joy.id) {
            const R = 55;
            const dx = Math.max(-R, Math.min(R, t.clientX - this.joy.x));
            const dy = Math.max(-R, Math.min(R, t.clientY - this.joy.y));
            this.joy.r = dx / R;
            this.joy.f = -dy / R;
            this.elKnob.style.transform = `translate(${dx}px, ${dy}px)`;
            continue;
          }
          const l = look.get(t.identifier);
          if (!l) continue;
          // um dedo na tela inteira (~360 px) dá meia volta
          this.touchLook.dx += (t.clientX - l[0]) * 2.4;
          this.touchLook.dy += (t.clientY - l[1]) * 2.4;
          l[0] = t.clientX;
          l[1] = t.clientY;
        }
      },
      { passive: true },
    );
    const end = (e) => {
      for (const t of e.changedTouches) {
        look.delete(t.identifier);
        if (t.identifier === this.joy.id) {
          Object.assign(this.joy, { id: null, f: 0, r: 0 });
          this.elJoy.style.display = 'none';
          this.elKnob.style.transform = '';
        }
      }
    };
    addEventListener('touchend', end, { passive: true });
    addEventListener('touchcancel', end, { passive: true });
    // botões da barra de toque
    this.root.querySelector('.sp-touch').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || !this.active) return;
      const act = b.dataset.act;
      if (act === 'prev') this._cycle(-1);
      else if (act === 'next') this._cycle(1);
      else if (act === 'mode') this._setMode(this.mode === 'follow' ? 'view' : this.mode === 'view' ? 'free' : 'follow');
      else if (act === 'hud') {
        this.hudOn = !this.hudOn;
        this.root.classList.toggle('bare', !this.hudOn);
      } else if (act === 'menu') this.onMenu?.();
      else if (act === 'fs') this.onFullscreen?.();
    });
  }

  // ---------- HUD ----------
  _ui() {
    const el = document.createElement('div');
    el.className = 'spechud';
    el.style.display = 'none';
    el.innerHTML = `<div class="sp-list"></div>
      <div class="sp-feed"></div>
      <div class="sp-bar"><div class="sp-tag">ESPECTADOR</div><div class="sp-who"></div><div class="sp-hp"><i></i></div><div class="sp-mode"></div></div>
      <div class="sp-touch"><button data-act="prev" aria-label="jogador anterior">◀</button><button data-act="mode" class="wide">câmera</button><button data-act="next" aria-label="próximo jogador">▶</button><button data-act="hud" aria-label="esconder painel">◐</button><button data-act="fs" aria-label="tela cheia">⛶</button><button data-act="menu" aria-label="menu">☰</button></div>
      <div class="sp-joy"><i></i></div>
      <div class="sp-keys"><b>Q</b>/<b>E</b> ou <b>1-9</b> troca de jogador · <b>V</b> seguir/visão dele · <b>F</b> câmera livre (WASD, Espaço, Ctrl, Shift) · <b>H</b> esconde · <b>P</b> menu</div>`;
    document.body.appendChild(el);
    this.root = el;
    this.elList = el.querySelector('.sp-list');
    this.elFeed = el.querySelector('.sp-feed');
    this.elWho = el.querySelector('.sp-who');
    this.elHp = el.querySelector('.sp-hp i');
    this.elHpBox = el.querySelector('.sp-hp');
    this.elMode = el.querySelector('.sp-mode');
    this.elJoy = el.querySelector('.sp-joy');
    this.elKnob = el.querySelector('.sp-joy i');
    this.elModeBtn = el.querySelector('.sp-touch [data-act="mode"]');
    // sem API de tela cheia (alguns navegadores de celular), o botão não aparece, como no menu
    if (!window.__NP_ELECTRON?.fullscreen && !document.fullscreenEnabled) el.querySelector('.sp-touch [data-act="fs"]').hidden = true;
    if (!document.getElementById('spechud-css')) {
      const st = document.createElement('style');
      st.id = 'spechud-css';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
  }

  _push(text, kind) {
    this.feed.unshift({ text, kind, t: performance.now() });
    this.feed.length = Math.min(this.feed.length, 6);
    this._hudT = 1;
  }

  hud(dt) {
    if (!this.active) return;
    this._hudT += dt;
    if (this._hudT < 0.2) return;
    this._hudT = 0;
    const t = this.target();
    const free = this.mode === 'free' || !t;
    this.elWho.textContent = t && !free ? t.name : this.list().length ? '—' : 'esperando jogadores…';
    this.elMode.textContent = MODE_NAME[free ? 'free' : this.mode];
    this.elModeBtn.textContent = { follow: 'seguir', view: 'visão dele', free: 'livre' }[free ? 'free' : this.mode];
    this.elHpBox.style.visibility = t && !free ? '' : 'hidden';
    if (t) {
      const f = t.actor.fighter;
      this.elHp.style.width = `${f.dead ? 0 : Math.round((100 * Math.max(0, f.hp)) / Math.max(1, f.maxHp))}%`;
    }
    const now = performance.now();
    this.elList.innerHTML = this.list()
      .slice(0, 9)
      .map((r, i) => {
        const f = r.actor.fighter;
        const hp = f.dead ? 0 : Math.round((100 * Math.max(0, f.hp)) / Math.max(1, f.maxHp));
        return `<div class="${r.id === this.targetId && !free ? 'on' : ''}${f.dead ? ' dead' : ''}"><b>${i + 1}</b><span>${esc(r.name)}</span><em>${f.kills ?? 0}/${f.deaths ?? 0}</em><i style="width:${hp}%"></i></div>`;
      })
      .join('');
    this.feed = this.feed.filter((e) => now - e.t < 9000);
    this.elFeed.innerHTML = this.feed.map((e) => `<div class="${e.kind}">${esc(e.text)}</div>`).join('');
  }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const CSS = `
.spechud { position: fixed; inset: 0; pointer-events: none; z-index: 19; font: 12px/1.35 system-ui, sans-serif; color: #cfe9ff; text-shadow: 0 0 6px #000; }
.spechud .sp-bar { position: absolute; left: 50%; bottom: 46px; transform: translateX(-50%); display: flex; align-items: center; gap: 12px; padding: 8px 16px; background: rgba(8, 6, 20, 0.72); border: 1px solid rgba(0, 229, 255, 0.35); border-radius: 6px; }
.spechud .sp-tag { font-weight: 700; letter-spacing: 3px; font-size: 11px; color: #ff1fc4; }
.spechud .sp-who { font-weight: 700; font-size: 16px; color: #fff; min-width: 90px; }
.spechud .sp-hp { width: 140px; height: 6px; background: rgba(255, 255, 255, 0.12); border-radius: 3px; overflow: hidden; }
.spechud .sp-hp i { display: block; height: 100%; width: 100%; background: linear-gradient(90deg, #00e5ff, #6dffb0); transition: width 0.2s; }
.spechud .sp-mode { font-size: 10px; letter-spacing: 2px; color: #00e5ff; }
.spechud .sp-keys { position: absolute; left: 50%; bottom: 18px; transform: translateX(-50%); font-size: 11px; color: #8fa3c0; white-space: nowrap; }
.spechud .sp-keys b { color: #cfe9ff; font-weight: 700; }
.spechud .sp-list { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); display: flex; flex-direction: column; gap: 4px; min-width: 190px; }
.spechud .sp-list div { position: relative; display: flex; gap: 8px; align-items: baseline; padding: 4px 8px 6px; background: rgba(8, 6, 20, 0.55); border-left: 2px solid transparent; }
.spechud .sp-list div.on { border-left-color: #ffd21a; color: #ffd21a; background: rgba(40, 30, 10, 0.6); }
.spechud .sp-list div.dead { opacity: 0.5; }
.spechud .sp-list b { color: #00e5ff; width: 10px; }
.spechud .sp-list span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 140px; }
.spechud .sp-list em { font-style: normal; color: #8fa3c0; font-variant-numeric: tabular-nums; }
.spechud .sp-list i { position: absolute; left: 0; bottom: 0; height: 2px; background: #6dffb0; }
.spechud .sp-feed { position: absolute; right: 14px; top: 90px; display: flex; flex-direction: column; gap: 3px; align-items: flex-end; }
.spechud .sp-feed div { padding: 3px 8px; background: rgba(8, 6, 20, 0.6); }
.spechud .sp-feed .kill { color: #ff6a8a; }
.spechud .sp-feed .chat { color: #fff; }
@media (max-width: 760px) { .spechud .sp-list { top: auto; bottom: 110px; transform: none; min-width: 150px; } .spechud .sp-keys { white-space: normal; text-align: center; width: 90vw; } }
@media (hover: none) and (pointer: coarse) { body.spectating #hud { display: none; } }
.spechud.bare > :not(.sp-touch):not(.sp-joy) { display: none; }
.spechud .sp-touch { display: none; position: absolute; right: max(10px, env(safe-area-inset-right)); bottom: max(10px, env(safe-area-inset-bottom)); gap: 6px; pointer-events: auto; }
.spechud .sp-touch button { min-width: 44px; height: 44px; border-radius: 22px; border: 1px solid rgba(0, 229, 255, 0.45); background: rgba(8, 6, 20, 0.7); color: #cfe9ff; font: 700 16px system-ui, sans-serif; touch-action: manipulation; }
.spechud .sp-touch button.wide { min-width: 96px; font-size: 12px; letter-spacing: 1px; text-transform: uppercase; color: #00e5ff; }
.spechud .sp-touch button:active { background: rgba(0, 229, 255, 0.25); }
.spechud .sp-joy { display: none; position: absolute; width: 110px; height: 110px; margin: -55px 0 0 -55px; border-radius: 50%; border: 2px solid rgba(0, 229, 255, 0.35); background: rgba(8, 6, 20, 0.3); }
.spechud .sp-joy i { position: absolute; left: 35px; top: 35px; width: 40px; height: 40px; border-radius: 50%; background: rgba(0, 229, 255, 0.5); }
@media (hover: none) and (pointer: coarse) {
  .spechud .sp-keys { display: none; }
  .spechud .sp-touch { display: flex; }
  .spechud .sp-bar { left: max(10px, env(safe-area-inset-left)); bottom: max(10px, env(safe-area-inset-bottom)); transform: none; gap: 8px; padding: 6px 10px; }
  .spechud .sp-who { font-size: 14px; min-width: 0; max-width: 34vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .spechud .sp-hp { width: 70px; }
  .spechud .sp-tag, .spechud .sp-mode { display: none; }
  .spechud .sp-list { top: 56px; bottom: auto; transform: none; left: max(8px, env(safe-area-inset-left)); min-width: 0; font-size: 11px; }
  .spechud .sp-list div { padding: 2px 6px 4px; }
  .spechud .sp-list span { max-width: 90px; }
  .spechud .sp-feed { top: 56px; right: max(8px, env(safe-area-inset-right)); font-size: 11px; }
}
@media (hover: none) and (pointer: coarse) and (orientation: portrait) {
  .spechud .sp-bar { bottom: 66px; }
  .spechud .sp-list { display: none; }
}
`;
