import { Vector3 } from 'three';
import { CONFIG } from '../config.js';

// Cabos do ninja:
//  - linha de balanço (segurar E): ancora sozinha num ponto alto à frente; pêndulo com restrição
//    de distância; soltar no ponto baixo dá impulso; dá para encadear balanços.
//  - ganchos duplos (botão esquerdo / direito do mouse): disparam onde a mira aponta, recolhem o
//    cabo puxando o ninja e deixam orbitar o ponto; Espaço segurado gasta gás para acelerar.
// Tudo resolvido dentro dos subpassos de 120 Hz do jogador.
const P = CONFIG.player;
const C = CONFIG.cables;
const SWING_OFF = 1.45; // a linha de balanço sai do punho, perto do ombro
const HOOK_OFF = 1.0; // os ganchos saem dos dispositivos da cintura
const _o = new Vector3();
const _d = new Vector3();
const _dir = new Vector3();
const _fwd = new Vector3();
const _look = new Vector3();
const _mid = new Vector3();
const _probe = new Vector3();

export class Cables {
  constructor() {
    this.swing = { attached: false, anchor: new Vector3(), L: 0, time: 0 };
    this.hooks = [0, 1].map((i) => ({ attached: false, anchor: new Vector3(), L: 0, side: i ? -1 : 1, button: i ? 'KeyE' : 'KeyQ' }));
    this.gas = 1;
    this.gassing = false;
    this.far = [];
    this.lastMiss = 0;
    // sonda da mira (só no jogador local, probe = true): diz se cada gancho pegaria onde a mira aponta
    this.probe = false;
    this.aim = [0, 1].map(() => ({ ok: false, dist: 0 }));
    this.probeFar = [];
    this._probeT = 0;
    this._probeX = 1e9;
    this._probeZ = 1e9;
  }

  get anyHook() {
    return this.hooks[0].attached || this.hooks[1].attached;
  }

  get active() {
    return this.swing.attached || this.anyHook;
  }

  // mapa finito: nada prende além da cúpula (arena = { x, z, r } ou null)
  _inArena(pt) {
    const a = this.arena;
    return !a || Math.hypot(pt.x - a.x, pt.z - a.z) <= a.r;
  }

  detachAll() {
    this.swing.attached = false;
    for (const h of this.hooks) h.attached = false;
  }

  // ---- uma vez por frame: disparos e solturas ----
  frame(dt, input, cam, player, physics) {
    const p = player.position;
    const v = player.velocity;
    const sw = this.swing;
    if (input.takePress('KeyR') && !sw.attached && !player.state.crawl) {
      physics.gather(p.x, p.z, C.swingRange + 8, this.far);
      if (this._findSwingAnchor(p, v, cam, physics, sw.anchor) && this._inArena(sw.anchor)) {
        if (player.onGround) {
          v.y = Math.max(v.y, P.jump);
          player.onGround = false;
        }
        _o.set(p.x, p.y + SWING_OFF, p.z);
        sw.L = _o.distanceTo(sw.anchor) * 0.94;
        sw.attached = true;
        sw.time = 0;
        player.event = 'balanço';
        player.state.wallRun = false;
      } else {
        player.event = 'sem ponto de balanço';
        this.lastMiss = 0.4;
      }
    }
    if (sw.attached && !input.down('KeyR')) this.releaseSwing(player, true);

    for (const h of this.hooks) {
      if (input.takePress(h.button) && !h.attached) {
        physics.gather(p.x, p.z, C.hookRange + 8, this.far);
        if (this._aimHook(p, cam, physics, h) && this._inArena(h.anchor)) {
          _o.set(p.x, p.y + HOOK_OFF, p.z);
          h.L = _o.distanceTo(h.anchor);
          h.attached = true;
          player.event = 'gancho';
          player.state.wallRun = false;
          player.state.crawl = false;
        } else this.lastMiss = 0.4;
      }
      if (h.attached && !input.down(h.button)) {
        h.attached = false;
        player.state.airJumps = 1;
      }
    }
    if (this.lastMiss > 0) this.lastMiss -= dt;
    if (this.probe) this._probeAim(dt, p, cam, physics);
  }

  // a cada frame: testa o raio de cada gancho (mesma conta do disparo); a lista de colisores é
  // renovada 5x por segundo ou quando o ninja anda 15 m
  _probeAim(dt, p, cam, physics) {
    this._probeT -= dt;
    if (this._probeT <= 0 || Math.hypot(p.x - this._probeX, p.z - this._probeZ) > 15) {
      physics.gather(p.x, p.z, C.hookRange + 8, this.probeFar);
      this._probeT = 0.2;
      this._probeX = p.x;
      this._probeZ = p.z;
    }
    for (let i = 0; i < 2; i++) {
      const h = this.hooks[i];
      const a = this.aim[i];
      const d = this._hookRay(p, cam, physics, h.side, this.probeFar, _probe);
      a.ok = d > 0;
      a.dist = d;
    }
  }

  releaseSwing(player, boost) {
    const sw = this.swing;
    if (!sw.attached) return;
    sw.attached = false;
    const v = player.velocity;
    if (boost && sw.time > 0.25) {
      const sp = v.length();
      if (sp > 1) v.multiplyScalar(Math.min(C.releaseBoost, C.maxSpeed / sp));
      if (v.y > -2) v.y += 3;
      player.event = 'soltou';
      player.state.flip = 0.45;
    }
    player.state.airJumps = 1;
  }

  // ---- forças antes da integração (subpasso) ----
  step(dt, player, input, cam, mx, mz) {
    const p = player.position;
    const v = player.velocity;
    const sw = this.swing;
    this.gassing = false;
    if (sw.attached) {
      sw.time += dt;
      // bombeia o balanço na direção do input, perpendicular à linha
      if (mx || mz) {
        _d.set(sw.anchor.x - p.x, sw.anchor.y - p.y - SWING_OFF, sw.anchor.z - p.z).normalize();
        _dir.set(mx, 0, mz).addScaledVector(_d, -(mx * _d.x + mz * _d.z));
        v.addScaledVector(_dir, C.pump * dt);
      }
      // não deixa o arco raspar o chão: recolhe a linha
      const floor = player._floorBelow ?? -1e9;
      const maxL = sw.anchor.y - floor - SWING_OFF - 0.6;
      if (sw.L > maxL) sw.L = Math.max(3, maxL);
    }
    if (this.anyHook) {
      let n = 0;
      _mid.set(0, 0, 0);
      for (const h of this.hooks) {
        if (!h.attached) continue;
        // o cabo nunca fica frouxo: recolhe a partir da distância real
        _o.set(p.x - h.anchor.x, p.y + HOOK_OFF - h.anchor.y, p.z - h.anchor.z);
        h.L = Math.max(1.2, Math.min(h.L, _o.length()) - C.reel * dt);
        _mid.add(h.anchor);
        n++;
      }
      _mid.divideScalar(n);
      // A/D orbita em volta do ponto
      if (mx || mz) v.addScaledVector(_dir.set(mx, 0, mz), C.strafe * dt);
      if (input.down('Space') && this.gas > 0) {
        cam.lookDir(_look);
        _d.set(_mid.x - p.x, _mid.y - p.y - HOOK_OFF, _mid.z - p.z).normalize();
        _d.multiplyScalar(0.6).addScaledVector(_look, 0.4).normalize();
        v.addScaledVector(_d, C.gasAccel * dt);
        this.gas = Math.max(0, this.gas - C.gasUse * dt);
        this.gassing = true;
      }
    }
    if (!this.gassing) this.gas = Math.min(1, this.gas + C.gasRegen * (player.mods?.gasRegen ?? 1) * dt * (player.onGround ? 2 : 1));
    const sp = v.length();
    if (sp > C.maxSpeed) v.multiplyScalar(C.maxSpeed / sp);
  }

  // ---- restrição de distância depois da integração ----
  constrain(player) {
    const sw = this.swing;
    if (sw.attached) this._rope(player, sw.anchor, sw.L, SWING_OFF, 0);
    for (let it = 0; it < 2; it++) {
      for (const h of this.hooks) if (h.attached) this._rope(player, h.anchor, h.L, HOOK_OFF, C.reel);
    }
  }

  _rope(player, anchor, L, off, reel) {
    const p = player.position;
    const v = player.velocity;
    _d.set(p.x - anchor.x, p.y + off - anchor.y, p.z - anchor.z);
    const dist = _d.length();
    if (dist <= L || dist < 1e-4) return false;
    _d.divideScalar(dist);
    p.addScaledVector(_d, L - dist);
    const vr = v.dot(_d);
    // velocidade radial: nunca para fora; recolhendo, pelo menos a velocidade do carretel
    const target = reel > 0 ? Math.min(vr, -reel) : Math.min(vr, 0);
    v.addScaledVector(_d, target - vr);
    return true;
  }

  // ponto da linha de balanço: alto, à frente, a uma distância confortável
  _findSwingAnchor(p, v, cam, physics, out) {
    const hs = Math.hypot(v.x, v.z);
    if (hs > 3) _fwd.set(v.x / hs, 0, v.z / hs);
    else _fwd.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
    const ox = p.x;
    const oy = p.y + SWING_OFF;
    const oz = p.z;
    let best = -Infinity;
    for (const yawOff of [0, 0.35, -0.35, 0.7, -0.7]) {
      const c = Math.cos(yawOff);
      const s = Math.sin(yawOff);
      const fx = _fwd.x * c - _fwd.z * s;
      const fz = _fwd.x * s + _fwd.z * c;
      for (const el of [0.8, 1.0, 1.2, 0.6]) {
        const ce = Math.cos(el);
        const dx = fx * ce;
        const dy = Math.sin(el);
        const dz = fz * ce;
        const t = physics.raycast(ox, oy, oz, dx, dy, dz, C.swingRange, this.far);
        if (t >= C.swingRange || t < 6) continue;
        const hy = oy + dy * t;
        if (hy < p.y + 5) continue;
        const score = (hy - p.y) * 0.4 + Math.cos(yawOff) * 8 - Math.abs(t - 20) * 0.3;
        if (score > best) {
          best = score;
          out.set(ox + dx * t, hy, oz + dz * t);
        }
      }
    }
    return best > -Infinity;
  }

  // gancho: raio pela mira da câmera (com leve abertura para esquerda/direita)
  _aimHook(p, cam, physics, h) {
    return this._hookRay(p, cam, physics, h.side, this.far, h.anchor) > 0;
  }

  // raio do gancho do lado `side`; acerto válido grava o ponto em out e devolve a distância do
  // ninja até ele, senão devolve 0
  _hookRay(p, cam, physics, side, list, out) {
    cam.lookDir(_look);
    const a = side * C.hookSpread;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const dx = _look.x * c - _look.z * s;
    const dz = _look.x * s + _look.z * c;
    const dy = _look.y;
    _dir.set(dx, dy, dz).normalize();
    const cp = cam.camera ? cam.camera.position : null;
    const ox = cp ? cp.x : p.x;
    const oy = cp ? cp.y : p.y + HOOK_OFF;
    const oz = cp ? cp.z : p.z;
    const t = physics.raycast(ox, oy, oz, _dir.x, _dir.y, _dir.z, C.hookRange, list);
    if (t >= C.hookRange) return 0;
    out.set(ox + _dir.x * t, oy + _dir.y * t, oz + _dir.z * t);
    _o.set(p.x, p.y + HOOK_OFF, p.z);
    const d = _o.distanceTo(out);
    return d > 2 && d < C.hookRange ? d : 0;
  }
}

export { SWING_OFF, HOOK_OFF };
