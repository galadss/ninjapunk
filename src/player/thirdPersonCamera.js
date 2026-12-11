import { Vector3 } from 'three';
import { CONFIG } from '../config.js';

// Câmera em terceira pessoa por cima do ombro: o ponto de mira fica deslocado para o lado (V troca
// de ombro), segue com atraso suave, aproxima em combate e afasta em velocidade. Com um alvo travado
// (lock-on) ela gira sozinha para enquadrar você e o alvo. Colide com OBBs rotacionadas e o relevo.
const CAM = CONFIG.camera;
const _target = new Vector3();
const _desired = new Vector3();
const _dir = new Vector3();
const _pivot = new Vector3();
const _look = new Vector3();
const _fwd = new Vector3();
const PITCH_MAX = 1.55; // ~89°
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class ThirdPersonCamera {
  constructor(camera) {
    this.camera = camera;
    this.yaw = Math.PI * 0.25;
    this.pitch = 0.22;
    this.distance = CAM.distance;
    this.currentDistance = CAM.distance;
    this.smoothTarget = new Vector3();
    this.initialized = false;
    this.fov = CAM.fov;
    this.roll = 0;
    this.speedDist = 0;
    this.side = 1; // ombro: 1 = direito, -1 = esquerdo
    this.sideK = 1;
    this.shoulderK = 1;
    this.combat = 0; // 0..1: aproxima em combate
    this.ads = 0; // 0..1: mira no ombro (aproxima, desloca para o lado, fecha o FOV)
    this.lockTarget = null; // Vector3 (peito do alvo) ou null
    this.pivot = new Vector3();
  }

  applyInput({ dx, dy, wheel }) {
    // travado: o mouse só ajusta um pouco (a câmera segue o alvo)
    const k = (this.lockTarget ? 0.35 : 1) * (1 - 0.45 * this.ads); // mirando, o mouse fica mais fino
    this.yaw -= dx * 0.0025 * k;
    // sem trava de ângulo: dá para olhar reto para cima e para baixo (para pouco antes dos polos, onde o
    // lookAt perderia o "para cima" e a imagem giraria)
    this.pitch = Math.min(PITCH_MAX, Math.max(-PITCH_MAX, this.pitch + dy * 0.0022 * k));
    if (wheel) this.distance = Math.min(CAM.max, Math.max(CAM.min, this.distance * (1 + wheel * 0.1)));
  }

  // nasceu (ou renasceu) encostado numa parede: vira a câmera para o lado com mais espaço atrás do
  // jogador, para ela não começar colada nele. Mantém o ângulo atual se já houver espaço.
  faceOpen(pos, physics) {
    const list = physics.gather(pos.x, pos.z, CAM.distance + 2, []);
    const ox = pos.x;
    const oy = pos.y + CAM.targetHeight;
    const oz = pos.z;
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const free = (yaw) => {
      // do pivô no ombro (como em update) para trás
      const sh = CAM.shoulder * this.side;
      const px = ox + Math.cos(yaw) * sh;
      const pz = oz - Math.sin(yaw) * sh;
      const side = physics.raycast(ox, oy, oz, Math.cos(yaw) * Math.sign(sh), 0, -Math.sin(yaw) * Math.sign(sh), Math.abs(sh) + 0.3, list);
      const dx = Math.sin(yaw) * cp;
      const dz = Math.cos(yaw) * cp;
      let d = Math.min(physics.raycast(px, oy, pz, dx, sp, dz, CAM.distance, list), physics.raycast(ox, oy, oz, dx, sp, dz, CAM.distance, list));
      if (side < Math.abs(sh) + 0.3) d = Math.min(d, side * 2);
      for (let k = 1; k <= 4; k++) {
        const t = (CAM.distance * k) / 4;
        if (t > d) break;
        if (oy + sp * t < physics.terrain(ox + dx * t, oz + dz * t) + 0.4) d = t;
      }
      return d;
    };
    // e à frente: olhar para uma parede colada também não serve
    const ahead = (yaw) => physics.raycast(ox, oy, oz, -Math.sin(yaw), 0, -Math.cos(yaw), 20, list);
    const score = (yaw) => Math.min(free(yaw), CAM.distance) + 0.4 * Math.min(ahead(yaw), 20);
    if (free(this.yaw) >= CAM.distance - 0.01 && ahead(this.yaw) >= 8) return;
    let best = this.yaw;
    let bd = -1;
    for (let k = 0; k < 16; k++) {
      const yaw = this.yaw + (k * Math.PI) / 8;
      const d = score(yaw) - Math.abs(wrap(yaw - this.yaw)) * 0.05; // empate: o mais perto do ângulo atual
      if (d > bd) {
        bd = d;
        best = yaw;
      }
    }
    this.yaw = wrap(best);
    this.initialized = false;
    this.currentDistance = CAM.distance;
  }

  toggleShoulder() {
    this.side = -this.side;
  }

  // direção para onde a câmera olha (usada no bullet jump)
  lookDir(out) {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, -Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }

  // ponto sob a mira (centro da tela): raio da câmera contra prédios; sem acerto, 80 m à frente
  aimPoint(physics, list, out, maxT = 120) {
    const c = this.camera.position;
    this.camera.getWorldDirection(_fwd);
    let t = physics.raycast(c.x, c.y, c.z, _fwd.x, _fwd.y, _fwd.z, maxT, list);
    if (t >= maxT) t = 80;
    return out.copy(c).addScaledVector(_fwd, t);
  }

  // velocidade abre o FOV e afasta a câmera; no balanço e nos ganchos ela inclina de leve
  _motion(dt, player) {
    const v = player.velocity;
    const sp = v.length();
    const kf = Math.min(1, Math.max(0, (sp - 10) / 22));
    const fovT = (CAM.fov + 14 * kf * (1 - this.ads)) * (1 - 0.4 * (this.zoom ?? 0)) * (1 - 0.28 * this.ads); // zoom: railgun; ADS
    this.fov += (fovT - this.fov) * (1 - Math.exp(-dt * 4));
    if (this.camera.isPerspectiveCamera && Math.abs(this.camera.fov - this.fov) > 0.05) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
    this.speedDist += (3 * Math.min(1, Math.max(0, (sp - 12) / 20)) - this.speedDist) * (1 - Math.exp(-dt * 3));
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const roped = player.cables && player.cables.active;
    const rollT = roped ? Math.max(-1, Math.min(1, -(v.x * rx + v.z * rz) / 30)) * 0.12 : 0;
    this.roll += (rollT - this.roll) * (1 - Math.exp(-dt * 3));
    this.camera.up.set(Math.sin(this.roll) * rx, Math.cos(this.roll), Math.sin(this.roll) * rz);
  }

  update(dt, playerPos, physics, colliders, player) {
    if (player) this._motion(dt, player);
    _target.set(playerPos.x, playerPos.y + CAM.targetHeight, playerPos.z);
    if (!this.initialized) {
      this.smoothTarget.copy(_target);
      this.initialized = true;
    }
    // segue com um pouco de atraso (vertical mais amortecido que o horizontal)
    const kh = 1 - Math.exp(-dt * 11);
    const kv = 1 - Math.exp(-dt * 7);
    const st = this.smoothTarget;
    st.x += (_target.x - st.x) * kh;
    st.z += (_target.z - st.z) * kh;
    st.y += (_target.y - st.y) * kv;
    // não deixa o atraso crescer demais em alta velocidade
    const lag = st.distanceTo(_target);
    if (lag > 2.5) st.lerp(_target, 1 - 2.5 / lag);

    // lock-on: gira para ficar atrás do jogador olhando para o alvo
    const lt = this.lockTarget;
    if (lt) {
      const dx = lt.x - playerPos.x;
      const dz = lt.z - playerPos.z;
      const yawT = Math.atan2(-dx, -dz);
      this.yaw += wrap(yawT - this.yaw) * (1 - Math.exp(-dt * 6));
      const hd = Math.hypot(dx, dz) || 1;
      const pitchT = 0.2 + Math.max(-0.4, Math.min(0.5, (st.y - lt.y) / hd)) * 0.6;
      this.pitch += (pitchT - this.pitch) * (1 - Math.exp(-dt * 4));
    }

    this.sideK += (this.side - this.sideK) * (1 - Math.exp(-dt * 8));
    const cp = Math.cos(this.pitch);
    _dir.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);

    // ombro: desloca o pivô para o lado, encurtando se houver parede ao lado
    const want = (this.distance + this.speedDist) * (1 - 0.18 * this.combat) * (1 - 0.55 * this.ads);
    const sh = CAM.shoulder * this.sideK * Math.min(1, want / 4.5 + this.ads) * (1 + 0.35 * this.ads);
    const sgn = Math.sign(sh) || 1;
    const shMax = physics.raycast(st.x, st.y, st.z, rx * sgn, 0, rz * sgn, Math.abs(sh) + 0.3, colliders) - 0.3;
    const shT = Math.max(0, Math.min(Math.abs(sh), shMax)) / Math.max(1e-3, Math.abs(sh));
    this.shoulderK += (shT - this.shoulderK) * (1 - Math.exp(-dt * (shT < this.shoulderK ? 25 : 5)));
    _pivot.set(st.x + rx * sh * this.shoulderK, st.y, st.z + rz * sh * this.shoulderK);
    this.pivot.copy(_pivot);

    const t = _pivot;
    let maxDist = physics.raycast(t.x, t.y, t.z, _dir.x, _dir.y, _dir.z, want, colliders);
    // relevo: amostra alguns pontos ao longo do raio
    for (let k = 1; k <= 6; k++) {
      const d = (want * k) / 6;
      if (d > maxDist) break;
      const g = physics.terrain(t.x + _dir.x * d, t.z + _dir.z * d);
      if (t.y + _dir.y * d < g + 0.4) {
        maxDist = Math.max(0.8, d - want / 6);
        break;
      }
    }
    if (maxDist < want) maxDist = Math.max(0.8, maxDist - 0.4);
    const k = maxDist < this.currentDistance ? 1 - Math.exp(-dt * 25) : 1 - Math.exp(-dt * 4);
    this.currentDistance += (maxDist - this.currentDistance) * k;

    _desired.copy(t).addScaledVector(_dir, this.currentDistance);
    this.camera.position.copy(_desired);
    if (lt) {
      // enquadra os dois: mira um ponto entre o ombro e o alvo
      _look.copy(t).lerp(lt, 0.3);
      this.camera.lookAt(_look);
    } else this.camera.lookAt(t);
  }
}
