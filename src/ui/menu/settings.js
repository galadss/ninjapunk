// Configurações do jogador (Opções), salvas em ninjapunk.settings.v1. Cada chave tem padrão,
// limites e se precisa recarregar a página para valer. O main.js assina as mudanças e aplica.
const KEY = 'ninjapunk.settings.v1';

export const SETTINGS = {
  // áudio (tudo sintetizado em src/audio/) e acessibilidade auditiva
  'audio.master': { def: 80, min: 0, max: 100, step: 5 },
  'audio.music': { def: 60, min: 0, max: 100, step: 5 },
  'audio.sfx': { def: 80, min: 0, max: 100, step: 5 },
  'audio.voice': { def: 80, min: 0, max: 100, step: 5 },
  'audio.muteUnfocused': { def: true },
  'audio.dynamic': { def: 1, options: [0, 1, 2] }, // faixa dinâmica: compacta, padrão, ampla
  'audio.mono': { def: false },
  'audio.softHighs': { def: false },
  'audio.tinnitus': { def: true }, // zumbido curto depois de explosão perto
  'audio.onomato': { def: 1, options: [0, 1, 2] }, // onomatopeias: desligadas, combate, tudo
  'audio.soundViz': { def: false }, // setas na borda da tela para sons fora de vista
  // gráfico
  'gfx.renderScale': { def: 100, min: 50, max: 100, step: 5 },
  'gfx.maxDpr': { def: 1.5, options: [1, 1.5, 2] },
  'gfx.dynamicRes': { def: true },
  'gfx.bloom': { def: true },
  'gfx.rain': { def: true },
  // tela
  'display.fov': { def: 0, min: -15, max: 20, step: 1 }, // somado ao FOV base da câmera
  'display.brightness': { def: 100, min: 60, max: 160, step: 5 },
  'display.hudScale': { def: 100, min: 75, max: 130, step: 5 },
  'display.showFps': { def: true },
  'display.showHelp': { def: true },
  // controle
  'input.mouseSens': { def: 100, min: 25, max: 300, step: 5 },
  'input.invertY': { def: false },
  'input.padSens': { def: 100, min: 25, max: 300, step: 5 },
  'input.vibration': { def: true },
  // prévia do personagem: gira sozinha ou só na mão
  'preview.autoSpin': { def: true },
};

export class Settings {
  constructor() {
    this.values = {};
    this.subs = new Set();
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(KEY)) ?? {};
    } catch {
      saved = {};
    }
    for (const [k, d] of Object.entries(SETTINGS)) this.values[k] = clean(d, saved[k]);
  }

  get(k) {
    return this.values[k];
  }

  set(k, v) {
    const d = SETTINGS[k];
    if (!d) return;
    const nv = clean(d, v);
    if (nv === this.values[k]) return;
    this.values[k] = nv;
    this._save();
    for (const fn of this.subs) fn(k, nv);
  }

  reset(prefix) {
    for (const [k, d] of Object.entries(SETTINGS)) if (k.startsWith(prefix)) this.set(k, d.def);
  }

  onChange(fn) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  _save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.values));
    } catch {
      /* sem storage */
    }
  }
}

function clean(d, v) {
  if (v === undefined || v === null) return d.def;
  if (typeof d.def === 'boolean') return !!v;
  if (d.options) return d.options.includes(Number(v)) ? Number(v) : d.def;
  const n = Number(v);
  if (!Number.isFinite(n)) return d.def;
  return Math.min(d.max, Math.max(d.min, Math.round(n / d.step) * d.step));
}

export const settings = new Settings();
