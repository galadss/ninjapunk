import { TOUCH_DEVICE } from '../config.js';
import { BORDER_NAMES } from '../world/atlas/worldAtlas.js';

// HUD discreto: FPS, chunks e um letreiro com o nome da cidade ao cruzar uma fronteira.
export class Hud {
  constructor() {
    this.root = document.getElementById('hud');
    // celular/tablet: o painel de depuração e a lista de teclas cobrem metade da tela; começa
    // escondido (H num teclado ligado ao celular mostra de novo)
    if (TOUCH_DEVICE) this.root.classList.add('hidden');
    this.el = document.getElementById('stats');
    this.region = document.getElementById('region');
    this.regionName = this.region.querySelector('.name');
    this.regionSub = this.region.querySelector('.sub');
    this.status = document.getElementById('status');
    this.gas = document.getElementById('gas');
    this.gasFill = this.gas ? this.gas.querySelector('.fill') : null;
    this.stamina = document.getElementById('stamina');
    this.staminaFill = this.stamina ? this.stamina.querySelector('.fill') : null;
    this.frames = 0;
    this.last = performance.now();
    this.fps = 60;
    this.frameMsMax = 0;
    this.currentCity = null;
    this.regionTimer = null;
  }

  toggle() {
    this.root.classList.toggle('hidden');
  }

  showRegion(city, atlasSample) {
    if (this.currentCity === city.key) return;
    this.currentCity = city.key;
    const [r, g, b] = city.palette[0];
    const css = `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
    this.regionName.textContent = city.name;
    this.regionName.style.color = css;
    this.regionName.style.textShadow = `0 0 12px ${css}`;
    this.regionSub.textContent = `${city.archetypeName} · fronteira com ${atlasSample.other.name} (${BORDER_NAMES[atlasSample.borderType]})`;
    this.region.classList.add('show');
    clearTimeout(this.regionTimer);
    this.regionTimer = setTimeout(() => this.region.classList.remove('show'), 4000);
  }

  update({ seed, chunks, renderer, player, city }) {
    this.frames++;
    const now = performance.now();
    const elapsed = (now - this.last) / 1000;
    const MODES = { slide: 'SLIDE', 'balanço': 'BALANÇO', gancho: 'GANCHO', escalando: 'ESCALANDO', agarrado: 'AGARRADO', parede: 'WALL-RUN', planando: 'PLANANDO' };
    const st = player.state;
    let txt = MODES[player.surface] ?? (player.onGround ? (st.roll > 0 ? 'ROLAMENTO' : '') : st.airJumps > 0 ? 'NO AR · salto duplo pronto' : 'NO AR');
    if (st.ninja && !txt) txt = 'CORRIDA NINJA';
    else if (st.ninja && player.surface !== 'ar') txt += ' · NINJA';
    if (player.event === 'sem stamina' && st.stamina < 0.2) txt = 'SEM STAMINA';
    if (player.cables.lastMiss > 0) txt = 'SEM PONTO PARA O CABO';
    if (this.stamina) {
      this.stamina.classList.toggle('show', st.ninja || st.stamina < 0.999);
      this.stamina.classList.toggle('low', st.stamina < 0.2);
      this.staminaFill.style.width = `${(st.stamina * 100).toFixed(0)}%`;
    }
    this.status.textContent = txt;
    if (this.gas) {
      const g = player.cables.gas;
      this.gas.classList.toggle('show', g < 0.999 || player.cables.anyHook);
      this.gasFill.style.width = `${(g * 100).toFixed(0)}%`;
    }
    if (elapsed < 0.5) return;
    this.fps = Math.round(this.frames / elapsed);
    this.frames = 0;
    this.last = now;
    const info = renderer.info.render;
    const p = player.position;
    this.el.innerHTML =
      `FPS <b>${this.fps}</b> · resolução ${renderer.getPixelRatio().toFixed(2)}x · seed <b>${seed}</b><br>` +
      `cidade <b>${city.name}</b> · ${city.archetypeName}<br>` +
      `chunks <b>${chunks.active.size}</b> (pendentes ${chunks.pending}) · gerados ${chunks.stats.generated} · reciclados ${chunks.stats.recycled}<br>` +
      `worker ${chunks.stats.workerMs.toFixed(0)} ms/chunk · upload ${chunks.stats.uploadMs.toFixed(1)} ms<br>` +
      `draw calls <b>${info.calls}</b> · triângulos ${(info.triangles / 1000).toFixed(0)}k<br>` +
      `pos ${p.x.toFixed(0)}, ${p.y.toFixed(1)}, ${p.z.toFixed(0)} · ${player.surface}`;
  }
}
