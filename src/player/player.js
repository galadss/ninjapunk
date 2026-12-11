import { Vector3 } from 'three';
import { CONFIG } from '../config.js';
import { Animator } from './animator.js';
import { Cables } from './cables.js';
import { Rig } from './rig.js';
import { sfx } from '../audio/bus.js';

// Ninja cyberpunk com esqueleto procedural e parkour: salto duplo, bullet jump (Ctrl + Espaço),
// Shift alterna corrida normal / ninja (gasta stamina), slide (Ctrl correndo), rolamento ao cair de alto, planar (Ctrl no ar), agarrar na parede
// (Ctrl no ar encostado), wall-run (pular em direção a uma parede segurando W), escalada livre
// (T), linha de balanço (R) e ganchos duplos com gás (Q/E + Espaço).
// Colide com OBBs rotacionadas, rampas, telhados e o relevo.
const P = CONFIG.player;

export class Player {
  constructor() {
    this.position = new Vector3(0, 0, 0);
    this.velocity = new Vector3();
    this.heading = 0;
    this.onGround = true;
    this.walkPhase = 0;
    this.surface = 'terrain';
    this.event = '';
    this.state = {
      coyote: 0, airJumps: 1, wallRun: false, wallTime: 0, wallCooldown: 0, noContact: 1,
      wallN: { x: 0, z: 0 }, wallT: { x: 0, z: 0 }, contact: { x: 0, z: 0, top: 0 }, contactFresh: false,
      bullet: 0, flip: 0, wallMode: 'along', wallTop: 0,
      slide: false, slideCooldown: 0, roll: 0, glide: false, glideTime: 0, latch: false, latchTime: 0,
      crawl: false, airTime: 0, impact: 0, landed: 0, ninja: false, stamina: 1,
    };
    this._c = { x: 0, z: 0, top: 0 };
    this._look = new Vector3();
    this._floorBelow = 0;
    this.camYaw = 0;
    this.rig = new Rig();
    this.group = this.rig.root;
    this.cables = new Cables();
    this.animator = new Animator(this.rig, this);
    this.fx = this.animator.fx; // cachecol e cabos (espaço de mundo)
    // multiplicadores vindos dos atributos e itens (ver game/stats.js movementMods)
    this.mods = { speed: 1, jump: 1, staminaDrain: 1, staminaRegen: 1, air: 1, gasRegen: 1, wall: 1, noRoll: false };
  }

  // evento de movimento (pulo, gancho, wall-run...): o HUD mostra e o áudio toca
  get event() {
    return this._ev;
  }
  set event(v) {
    const now = performance.now();
    if (v && (v !== this._ev || now - (this._evT ?? 0) > 250)) {
      this._evT = now;
      sfx.emit('move', { pl: this, ev: v });
    }
    this._ev = v;
  }

  setMods(mods) {
    Object.assign(this.mods, mods);
  }

  // ---------------- física + parkour ----------------
  update(dt, input, cam, physics) {
    // 120 Hz, e mais subpassos em alta velocidade (no máximo 15 cm por subpasso) para não atravessar paredes
    const steps = Math.min(24, Math.max(1, Math.ceil(dt / (1 / 120)), Math.ceil((this.velocity.length() * dt) / 0.15)));
    const h = dt / steps;
    this.camYaw = cam.yaw;
    const jump = input.takePress('Space');
    const crawlPress = input.takePress('KeyT');
    // Shift alterna corrida normal <-> corrida ninja (precisa de stamina para ligar)
    if (input.takePress('ShiftLeft') || input.takePress('ShiftRight')) {
      const s = this.state;
      if (s.ninja) {
        s.ninja = false;
        this.event = 'corrida normal';
      } else if (s.stamina > 0.2) {
        s.ninja = true;
        this.event = 'corrida ninja';
      } else this.event = 'sem stamina';
    }
    this._floorBelow = physics.floorAt(this.position.x, this.position.z, this.position.y + 0.3).y;
    this.cables.frame(dt, input, cam, this, physics);
    for (let i = 0; i < steps; i++) this._step(h, input, cam, physics, i === 0 && jump, i === 0 && crawlPress);
    this.animator.update(dt, physics, cam);
  }

  _step(dt, input, cam, physics, jumpPressed, crawlPressed) {
    const s = this.state;
    const cab = this.cables;
    let f = (input.down('KeyW', 'ArrowUp') ? 1 : 0) - (input.down('KeyS', 'ArrowDown') ? 1 : 0);
    let r = (input.down('KeyD', 'ArrowRight') ? 1 : 0) - (input.down('KeyA', 'ArrowLeft') ? 1 : 0);
    // analógico do controle (game/gamepad.js) soma ao teclado
    if (input.stick && (input.stick.f || input.stick.r)) {
      f = Math.max(-1, Math.min(1, f + input.stick.f));
      r = Math.max(-1, Math.min(1, r + input.stick.r));
    }
    const sin = Math.sin(cam.yaw);
    const cos = Math.cos(cam.yaw);
    let mx = -sin * f + cos * r;
    let mz = -cos * f - sin * r;
    const ml = Math.hypot(mx, mz);
    if (ml > 0) {
      mx /= ml;
      mz /= ml;
    }
    const crouch = input.down('ControlLeft', 'ControlRight'); // C virou esquiva (combate)
    const running = s.ninja;
    const v = this.velocity;
    const p = this.position;
    const hs0 = Math.hypot(v.x, v.z);

    s.coyote = this.onGround ? 0.12 : Math.max(0, s.coyote - dt);
    s.wallCooldown = Math.max(0, s.wallCooldown - dt);
    s.slideCooldown = Math.max(0, s.slideCooldown - dt);
    s.noContact += dt;
    s.airTime = this.onGround ? 0 : s.airTime + dt;
    if (s.roll > 0) s.roll -= dt;
    if (s.landed > 0) s.landed -= dt;

    // ---- escalada livre: F encostado numa parede alta (no chão ou no ar) ----
    if (crawlPressed) {
      if (s.crawl) this._endCrawl(0.35, true);
      else if (s.noContact < 0.15 && s.contact.top > p.y + 1.5 && !cab.active) {
        this._startWall('crawl');
        p.y += 0.05;
        v.set(0, 0, 0);
        this.onGround = false;
        this.event = 'escalando';
      }
    }

    // ---- pulos: normal, bullet jump, salto duplo, salto da parede ----
    if (jumpPressed && !cab.anyHook) {
      if (cab.swing.attached) {
        cab.releaseSwing(this, true);
        v.y = Math.max(v.y, 7);
      } else if (s.wallRun || s.crawl || s.latch) {
        const along = s.wallRun && s.wallMode === 'along' ? 8 : 0;
        v.x = s.wallN.x * P.wallJump + s.wallT.x * along;
        v.z = s.wallN.z * P.wallJump + s.wallT.z * along;
        v.y = P.jump * this.mods.jump;
        s.wallRun = s.crawl = s.latch = false;
        s.wallCooldown = 0.3;
        s.airJumps = 1;
        this.event = 'salto da parede';
      } else if (this.onGround || s.coyote > 0) {
        if (crouch) {
          cam.lookDir(this._look);
          const hl = Math.hypot(this._look.x, this._look.z) || 1;
          const up = 0.55 + 0.45 * Math.max(0, this._look.y + 0.3);
          v.x = (this._look.x / hl) * P.bulletJump * 0.85;
          v.z = (this._look.z / hl) * P.bulletJump * 0.85;
          v.y = P.bulletJump * up;
          s.bullet = 0.6;
          this.event = 'bullet jump';
        } else {
          v.y = P.jump * this.mods.jump;
          this.event = 'pulo';
        }
        s.slide = false;
        this.onGround = false;
        s.coyote = 0;
        s.airJumps = 1;
      } else if (s.airJumps > 0) {
        s.airJumps--;
        v.y = P.doubleJump * this.mods.jump;
        if (ml > 0) {
          const sp = Math.max(Math.hypot(v.x, v.z), P.walk);
          v.x = mx * sp;
          v.z = mz * sp;
        }
        s.flip = 0.45;
        this.event = 'salto duplo';
      }
    }

    // ---- slide: Ctrl correndo no chão ----
    if (!s.slide && this.onGround && crouch && hs0 > P.slideMin && s.slideCooldown <= 0 && !jumpPressed) {
      s.slide = true;
      this.event = 'slide';
    }

    // ---- movimento ----
    s.glide = false;
    if (s.crawl) this._crawlStep(dt, f, r, running, cam);
    else if (s.latch) this._latchStep(dt, crouch, f, r, cam);
    else if (s.wallRun) this._wallRunStep(dt, f, r, running, cam);
    else if (s.slide) this._slideStep(dt, crouch, mx, mz, ml, physics);
    else {
      let speed = (running ? P.ninja : P.walk) * this.mods.speed;
      if (this.onGround && this.surface === 'terrain') {
        // inclinação: mais lento na subida, um pouco mais rápido na descida; escorrega se íngreme
        const g = physics.world.groundGradient(p.x, p.z, 0.6);
        const slope = Math.hypot(g.x, g.z);
        const uphill = mx * g.x + mz * g.z;
        speed *= uphill > 0 ? Math.max(0.4, 1 - uphill * 1.8) : Math.min(1.15, 1 - uphill * 0.4);
        if (slope > TAN_MAX) {
          v.x -= (g.x / slope) * P.gravity * 0.7 * dt;
          v.z -= (g.z / slope) * P.gravity * 0.7 * dt;
          if (uphill > 0) {
            mx -= (g.x / slope) * uphill;
            mz -= (g.z / slope) * uphill;
          }
        }
      }
      const tx = mx * speed;
      const tz = mz * speed;
      if (this.onGround && !cab.active) {
        const a = 1 - Math.exp(-dt * (s.roll > 0 ? 4 : 12));
        v.x += (tx - v.x) * a;
        v.z += (tz - v.z) * a;
      } else if (ml > 0 && !cab.active) {
        const a = 1 - Math.exp(-dt * 2.5 * this.mods.air);
        const hs = Math.hypot(v.x, v.z);
        if (hs < speed || mx * v.x + mz * v.z < 0) {
          v.x += (tx - v.x) * a;
          v.z += (tz - v.z) * a;
        }
      }
      // planar: Ctrl no ar (longe de paredes) segura a queda
      if (!this.onGround && crouch && v.y < 0 && s.glideTime < P.glideTime && s.bullet <= 0 && !cab.active) {
        s.glide = true;
        s.glideTime += dt;
        v.y = Math.max(v.y - P.gravity * 0.12 * dt, -P.glideFall);
        if (ml > 0) {
          const hs = Math.hypot(v.x, v.z);
          const sp = Math.max(hs, P.walk);
          const a = 1 - Math.exp(-dt * 1.5);
          v.x += (mx * sp - v.x) * a;
          v.z += (mz * sp - v.z) * a;
        }
      } else v.y -= P.gravity * dt;
    }
    if (this.onGround) s.glideTime = 0;
    // stamina: o modo ninja gasta enquanto anda/escala/corre na parede; parado ou normal, recarrega
    const moving = Math.hypot(v.x, v.z) > 2 || ((s.crawl || s.wallRun) && v.lengthSq() > 1);
    if (s.ninja && moving) {
      s.stamina = Math.max(0, s.stamina - P.staminaDrain * this.mods.staminaDrain * dt);
      if (s.stamina <= 0) {
        s.ninja = false;
        this.event = 'sem stamina';
      }
    } else s.stamina = Math.min(1, s.stamina + P.staminaRegen * this.mods.staminaRegen * dt);
    if (s.bullet > 0) s.bullet -= dt;
    if (s.flip > 0) s.flip -= dt;
    cab.step(dt, this, input, cam, ml > 0 ? mx : 0, ml > 0 ? mz : 0);

    // ---- integração horizontal com colisão ----
    const ox = p.x;
    const oz = p.z;
    p.x += v.x * dt;
    p.z += v.z * dt;
    s.contactFresh = false;
    const onWall = s.wallRun || s.crawl || s.latch;
    // relevo: bloqueia degraus altos e rampas acima de 40° (testado pela normal)
    const g = physics.terrain(p.x, p.z);
    const steep = g > p.y + 0.02 && this._terrainSlope(physics, p.x, p.z) > TAN_MAX;
    if (g > p.y + P.stepHeight || steep) {
      const gr = physics.world.groundGradient(p.x, p.z, 0.5);
      const gl = Math.hypot(gr.x, gr.z) || 1;
      const nx = -gr.x / gl;
      const nz = -gr.z / gl;
      const mvx = p.x - ox;
      const mvz = p.z - oz;
      const into = mvx * nx + mvz * nz;
      if (into < 0) {
        p.x = ox + mvx - nx * into;
        p.z = oz + mvz - nz * into;
      }
      const g2 = physics.terrain(p.x, p.z);
      if (g2 > p.y + P.stepHeight || (g2 > p.y + 0.02 && this._terrainSlope(physics, p.x, p.z) > TAN_MAX)) {
        p.x = ox;
        p.z = oz;
      }
      const vin = v.x * nx + v.z * nz;
      if (vin < 0 && !onWall) {
        v.x -= nx * vin;
        v.z -= nz * vin;
      }
      this._setContact(nx, nz, g);
    }
    if (physics.pushOut(p, this._c)) {
      this._setContact(this._c.x, this._c.z, this._c.top);
      const vin = v.x * this._c.x + v.z * this._c.z;
      if (vin < 0 && !onWall) {
        v.x -= this._c.x * vin;
        v.z -= this._c.z * vin;
      }
    }

    // ---- início do wall-run / agarrar na parede ----
    if (!this.onGround && !onWall && !cab.active && s.contactFresh && s.wallCooldown <= 0 && s.contact.top > p.y + 1.2) {
      const n = s.contact;
      if (crouch && s.bullet <= 0) {
        this._startWall('latch');
        s.latchTime = 0;
        this.event = 'agarrou';
      } else if (f > 0) {
        const ix = ml > 0 ? mx : v.x;
        const iz = ml > 0 ? mz : v.z;
        const il = Math.hypot(ix, iz) || 1;
        const facing = -(ix * n.x + iz * n.z) / il;
        if (facing > -0.2) {
          s.wallMode = facing > 0.8 ? 'vertical' : 'along';
          this._startWall('run', ix, iz);
          v.y = Math.min(Math.max(v.y, 0), 4);
          this.event = s.wallMode === 'vertical' ? 'corrida vertical' : 'wall-run';
        }
      }
    }
    if ((s.wallRun || s.crawl || s.latch) && s.contactFresh) {
      s.wallTop = Math.max(s.wallTop, s.contact.top);
      if (s.crawl) {
        // acompanha a parede (cantos côncavos, muros inclinados)
        s.wallN.x += (s.contact.x - s.wallN.x) * 0.3;
        s.wallN.z += (s.contact.z - s.wallN.z) * 0.3;
        const l = Math.hypot(s.wallN.x, s.wallN.z) || 1;
        s.wallN.x /= l;
        s.wallN.z /= l;
      }
    }

    // ---- vertical: chão, telhados, rampas ----
    p.y += v.y * dt;
    cab.constrain(this);
    const floor = physics.floorAt(p.x, p.z, p.y + (this.onGround ? P.stepHeight : 0.25));
    const wasOnGround = this.onGround;
    const vyBefore = v.y;
    if (p.y <= floor.y && v.y <= 0.01) {
      p.y = floor.y;
      v.y = 0;
      this.onGround = true;
    } else if (wasOnGround && !s.wallRun && !s.crawl && !cab.active && v.y <= 0 && p.y - floor.y < 0.7) {
      p.y = floor.y; // acompanha ladeiras e degraus ao descer
      v.y = 0;
      this.onGround = true;
    } else if (p.y < floor.y) {
      p.y = floor.y; // subindo pelo cabo através de uma borda
      this.onGround = false;
    } else {
      this.onGround = false;
    }
    if (this.onGround) {
      s.airJumps = 1;
      if (!wasOnGround) {
        s.impact = -vyBefore;
        sfx.emit('land', { pl: this, impact: -vyBefore });
        s.landed = 0.25;
        if (-vyBefore > P.rollImpact && !s.slide && !this.mods.noRoll) {
          s.roll = 0.55;
          this.event = 'rolamento';
          // o rolamento converte parte da queda em velocidade para frente
          const hs = Math.hypot(v.x, v.z);
          const fx = hs > 1 ? v.x / hs : Math.sin(this.heading);
          const fz = hs > 1 ? v.z / hs : Math.cos(this.heading);
          const sp = Math.max(hs, P.walk * 0.9);
          v.x = fx * sp;
          v.z = fz * sp;
        }
      }
      if (s.wallRun) this._endWallRun(0.1);
      if (s.latch) s.latch = false;
      if (s.crawl) this._endCrawl(0.2, false);
      if (cab.swing.attached && cab.swing.time > 0.3) cab.releaseSwing(this, false);
    }
    this.surface = this.onGround
      ? s.slide ? 'slide' : floor.kind
      : cab.swing.attached ? 'balanço' : cab.anyHook ? 'gancho' : s.crawl ? 'escalando' : s.latch ? 'agarrado' : s.wallRun ? 'parede' : s.glide ? 'planando' : 'ar';
  }

  _startWall(kind, ix = 0, iz = 0) {
    const s = this.state;
    const n = s.contact;
    let tx = ix - n.x * (ix * n.x + iz * n.z);
    let tz = iz - n.z * (ix * n.x + iz * n.z);
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-3) {
      tx = -n.z;
      tz = n.x;
    } else {
      tx /= tl;
      tz /= tl;
    }
    s.wallT.x = tx;
    s.wallT.z = tz;
    s.wallN.x = n.x;
    s.wallN.z = n.z;
    s.wallTop = n.top;
    s.wallTime = 0;
    s.airJumps = 1;
    s.slide = false;
    s.wallRun = kind === 'run';
    s.crawl = kind === 'crawl';
    s.latch = kind === 'latch';
  }

  _terrainSlope(physics, x, z) {
    const g = physics.world.groundGradient(x, z, 0.5);
    return Math.hypot(g.x, g.z);
  }

  _slideStep(dt, crouch, mx, mz, ml, physics) {
    const s = this.state;
    const v = this.velocity;
    const p = this.position;
    let hs = Math.hypot(v.x, v.z);
    // atrito cresce com a velocidade; ladeira abaixo acelera
    let dec = 5 + hs * 0.22;
    if (this.surface === 'terrain' || this.surface === 'slide') {
      const g = physics.world.groundGradient(p.x, p.z, 0.6);
      const along = hs > 0.1 ? -(g.x * v.x + g.z * v.z) / hs : 0; // >0 = descendo
      dec -= along * P.gravity * 0.85;
      v.x -= g.x * P.gravity * 0.35 * dt;
      v.z -= g.z * P.gravity * 0.35 * dt;
    }
    hs = Math.hypot(v.x, v.z);
    const ns = Math.min(P.slideMax, Math.max(0, hs - dec * dt));
    if (hs > 1e-3) {
      // esterça devagar na direção do input
      let dx = v.x / hs;
      let dz = v.z / hs;
      if (ml > 0) {
        const k = Math.min(1, 1.6 * dt);
        dx += (mx - dx) * k;
        dz += (mz - dz) * k;
        const l = Math.hypot(dx, dz) || 1;
        dx /= l;
        dz /= l;
      }
      v.x = dx * ns;
      v.z = dz * ns;
    }
    v.y -= P.gravity * dt;
    if (!crouch || ns < 3.5 || (!this.onGround && s.airTime > 0.15)) {
      s.slide = false;
      s.slideCooldown = 0.25;
    }
  }

  // input relativo à câmera projetado no plano da parede: olhando para a parede, W sobe;
  // olhando ao longo dela, W segue na horizontal. Devolve direção unitária (ou zero).
  _wallMove(f, r, cam, out) {
    const n = this.state.wallN;
    out.set(0, 0, 0);
    if (!f && !r) return out;
    const fx = -Math.sin(cam.yaw);
    const fz = -Math.cos(cam.yaw);
    const rx = Math.cos(cam.yaw);
    const rz = -Math.sin(cam.yaw);
    const fn = fx * n.x + fz * n.z;
    const rn = rx * n.x + rz * n.z;
    // frente da câmera no plano da parede (+ subida quando a câmera encara a parede)
    const ax = fx - n.x * fn;
    const az = fz - n.z * fn;
    const ay = Math.max(0, -fn);
    // direita da câmera no plano da parede
    const bx = rx - n.x * rn;
    const bz = rz - n.z * rn;
    out.set(ax * f + bx * r, ay * f, az * f + bz * r);
    const l = out.length();
    return l > 1e-4 ? out.divideScalar(l) : out.set(0, f > 0 ? 1 : f < 0 ? -1 : 0, 0);
  }

  _crawlStep(dt, f, r, running, cam) {
    const s = this.state;
    const v = this.velocity;
    const p = this.position;
    const n = s.wallN;
    s.wallTime += dt;
    const d = this._wallMove(f, r, cam, _wm);
    const sp = P.crawl * (running ? P.ninjaCrawl : 1) * this.mods.wall;
    v.x = d.x * sp - n.x * 2;
    v.z = d.z * sp - n.z * 2;
    v.y = d.y * sp;
    s.wallT.x = n.z;
    s.wallT.z = -n.x;
    if (d.y > 0.3 && p.y > s.wallTop - 0.9) {
      v.y = 7;
      v.x = -n.x * 4;
      v.z = -n.z * 4;
      this._endCrawl(0.4, false);
      this.event = 'subiu';
      return;
    }
    if (s.noContact > 0.15) this._endCrawl(0.3, true);
  }

  _endCrawl(cooldown, pushOff) {
    const s = this.state;
    s.crawl = false;
    s.wallCooldown = cooldown;
    if (pushOff) {
      this.velocity.x = s.wallN.x * 2.5;
      this.velocity.z = s.wallN.z * 2.5;
    }
  }

  _latchStep(dt, crouch, f = 0, r = 0, cam = null) {
    const s = this.state;
    const v = this.velocity;
    const n = s.wallN;
    if ((f || r) && cam && this._wallMove(f, r, cam, _wm).lengthSq() > 0.01) {
      // grudado + WASD: passa a andar livre pela parede
      s.latch = false;
      s.crawl = true;
      this.event = 'escalando';
      return;
    }
    s.latchTime += dt;
    v.x = -n.x * 1.5;
    v.z = -n.z * 1.5;
    v.y = s.latchTime < P.latchTime ? 0 : -2.5; // depois de 1 s escorrega devagar
    if (!crouch || s.latchTime > P.latchTime + 1.2 || s.noContact > 0.2) {
      s.latch = false;
      s.wallCooldown = 0.4;
      v.x = n.x * 2;
      v.z = n.z * 2;
    }
  }

  // corrida na parede sem limite de tempo: o controle é igual ao do chão, só que no plano da
  // parede (relativo à câmera: encarando a parede W sobe, A/D vão de lado, S desce). Sem input
  // fica parado grudado. Sai pulando, chegando ao chão descendo, saindo pela quina, ou no topo.
  _wallRunStep(dt, f, r = 0, running = false, cam = null) {
    const s = this.state;
    const v = this.velocity;
    const p = this.position;
    const n = s.wallN;
    s.wallTime += dt;
    const d = cam ? this._wallMove(f, r, cam, _wm) : _wm.set(0, f, 0);
    const sp = (running ? P.ninja * 0.8 : P.walk) * this.mods.wall;
    const a = 1 - Math.exp(-dt * 12);
    v.x += (d.x * sp - v.x) * a;
    v.y += (d.y * sp - v.y) * a;
    v.z += (d.z * sp - v.z) * a;
    // tira a componente que sai da parede e mantém uma leve pressão contra ela
    const vn = v.x * n.x + v.z * n.z;
    v.x += n.x * (-1.5 - vn);
    v.z += n.z * (-1.5 - vn);
    const hl = Math.hypot(d.x, d.z);
    if (hl > 0.2) {
      s.wallT.x = d.x / hl;
      s.wallT.z = d.z / hl;
    }
    s.wallMode = d.y > 0.7 ? 'vertical' : 'along';
    if (d.y > 0.3 && p.y > s.wallTop - 1.0) {
      v.y = 7.5;
      v.x = -n.x * 4.5;
      v.z = -n.z * 4.5;
      this._endWallRun(0.4);
      this.event = 'subiu';
      return;
    }
    if (s.noContact > 0.2) this._endWallRun(0.3);
  }

  _endWallRun(cooldown) {
    this.state.wallRun = false;
    this.state.wallCooldown = cooldown;
  }

  _setContact(nx, nz, top) {
    const s = this.state;
    s.contact.x = nx;
    s.contact.z = nz;
    s.contact.top = top;
    s.contactFresh = true;
    s.noContact = 0;
  }
}

const _wm = new Vector3();
const TAN_MAX = Math.tan((CONFIG.maxSlopeDeg * Math.PI) / 180);
