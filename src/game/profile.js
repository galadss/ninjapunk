import { defaultProfile, sanitizeProfile } from './stats.js';

// Personagens salvos no navegador. Cada jogador monta até 20 personagens com as peças do jogo
// (não há personagens prontos). Guardado em ninjapunk.profiles.v1:
//   { v: 1, active: id | null, list: [{ id, created, updated, profile }] }
// O perfil único antigo (ninjapunk.profile.v1) vira o primeiro personagem na primeira leitura.
const OLD_KEY = 'ninjapunk.profile.v1';
const KEY = 'ninjapunk.profiles.v1';
export const MAX_PROFILES = 20;

const read = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k));
  } catch {
    return null;
  }
};
const write = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
    return true;
  } catch {
    return false; // modo privado ou cota cheia: segue sem salvar
  }
};
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export class ProfileStore {
  constructor() {
    this.load();
  }

  load() {
    let data = read(KEY);
    if (!data || !Array.isArray(data.list)) {
      data = { v: 1, active: null, list: [] };
      const old = read(OLD_KEY);
      if (old && typeof old === 'object') {
        const id = newId();
        data.list.push({ id, created: Date.now(), updated: Date.now(), profile: sanitizeProfile(old) });
        data.active = id;
        write(KEY, data);
      }
    }
    this.list = data.list
      .filter((e) => e && typeof e.id === 'string')
      .slice(0, MAX_PROFILES)
      .map((e) => ({ id: e.id, created: e.created || Date.now(), updated: e.updated || Date.now(), profile: sanitizeProfile(e.profile) }));
    this.activeId = this.list.some((e) => e.id === data.active) ? data.active : (this.list[0]?.id ?? null);
    return this;
  }

  save() {
    return write(KEY, { v: 1, active: this.activeId, list: this.list });
  }

  get(id) {
    return this.list.find((e) => e.id === id) ?? null;
  }

  get active() {
    return this.get(this.activeId);
  }

  get full() {
    return this.list.length >= MAX_PROFILES;
  }

  // perfil para jogar: o ativo; sem nenhum personagem (testes, ?play na primeira vez), o padrão
  activeProfile() {
    return this.active?.profile ?? sanitizeProfile(null);
  }

  setActive(id) {
    if (!this.get(id)) return;
    this.activeId = id;
    this.save();
  }

  // grava (cria se o id não existe). Devolve a entrada.
  put(id, profile) {
    const clean = sanitizeProfile(profile);
    let e = id && this.get(id);
    if (e) {
      e.profile = clean;
      e.updated = Date.now();
    } else {
      if (this.full) return null;
      e = { id: newId(), created: Date.now(), updated: Date.now(), profile: clean };
      this.list.push(e);
    }
    this.activeId = e.id;
    this.save();
    // mantém o perfil antigo em dia (servidor de testes e versões antigas leem ele)
    write(OLD_KEY, clean);
    return e;
  }

  duplicate(id) {
    const e = this.get(id);
    if (!e || this.full) return null;
    const p = structuredClone(e.profile);
    p.name = uniqueName(p.name, this.list);
    const keep = this.activeId; // duplicar não troca o personagem em uso
    const copy = this.put(null, p);
    this.activeId = keep;
    this.save();
    return copy;
  }

  remove(id) {
    const i = this.list.findIndex((e) => e.id === id);
    if (i < 0) return;
    this.list.splice(i, 1);
    if (this.activeId === id) this.activeId = this.list[Math.min(i, this.list.length - 1)]?.id ?? null;
    this.save();
  }
}

// base neutra para um personagem novo: corpo médio, peças padrão, cores do jogo, nome livre
export function blankProfile(list = []) {
  const p = defaultProfile();
  p.name = uniqueName('Ninja', list);
  return p;
}

function uniqueName(base, list) {
  const names = new Set(list.map((e) => e.profile.name));
  if (!names.has(base)) return base;
  for (let i = 2; i < 99; i++) if (!names.has(`${base.slice(0, 13)} ${i}`)) return `${base.slice(0, 13)} ${i}`;
  return base;
}

// compatibilidade com quem ainda chama as funções antigas
export function loadProfile() {
  return new ProfileStore().activeProfile();
}

export function saveProfile(p) {
  const s = new ProfileStore();
  return s.put(s.activeId, p)?.profile ?? sanitizeProfile(p);
}
