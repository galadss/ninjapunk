// Regras de partida, iguais no cliente e no servidor: o menu usa para desabilitar o que não combina
// e o servidor usa para recusar configurações inválidas, então os dois nunca discordam.
// `ready` diz o que já está implementado; o resto aparece no menu como "em breve" e o servidor
// troca pelo padrão (mata-mata, mapa infinito) se alguém mandar mesmo assim.

const ALL_MAPS = ['small', 'medium', 'large', 'infinite'];
const FINITE_MAPS = ['small', 'medium', 'large'];

export const MODES = {
  deathmatch: { name: 'Mata-mata', ready: true, teamSize: 0, maps: ALL_MAPS, defaultMap: 'infinite', minPlayers: 2, scoreLimit: 30, respawn: 3, joinLate: true, infiniteTime: true },
  duos: { name: 'Duplas', ready: false, teamSize: 2, maps: ALL_MAPS, defaultMap: 'infinite', minPlayers: 4, scoreLimit: 40, respawn: 4, joinLate: true, infiniteTime: true },
  koth: { name: 'Rei da montanha', ready: false, teamSize: 0, maps: ALL_MAPS, defaultMap: 'medium', minPlayers: 2, scoreLimit: 120, respawn: 4, joinLate: true, infiniteTime: true },
  ctf: { name: 'Rouba bandeira', ready: false, teams: 2, maps: FINITE_MAPS, defaultMap: 'medium', minPlayers: 4, scoreLimit: 3, respawn: 6, joinLate: true, infiniteTime: 'withLimit' },
  br: { name: 'Battle royale', ready: false, teamSize: 0, maps: FINITE_MAPS, defaultMap: 'medium', minPlayers: 2, scoreLimit: 0, respawn: null, joinLate: false, infiniteTime: false },
};
export const MODE_ORDER = ['deathmatch', 'br', 'duos', 'ctf', 'koth'];

// mapas redondos; diâmetro em metros (0 = sem borda). players = faixa sugerida (acima só avisa)
export const MAPS = {
  small: { name: 'Pequeno', ready: false, diameter: 1500, players: [2, 8] },
  medium: { name: 'Médio', ready: false, diameter: 3000, players: [6, 12] },
  large: { name: 'Grande', ready: false, diameter: 4500, players: [10, 16] },
  infinite: { name: 'Infinito', ready: true, diameter: 0, players: [2, 16] },
};
export const MAP_ORDER = ['small', 'medium', 'large', 'infinite'];

export const DURATIONS = [5, 10, 20, 0]; // minutos; 0 = sem fim
// espectadores: 'off' ninguém assiste · 'link' só quem tem o código · 'public' a sala aparece para assistir
export const WATCH_MODES = ['off', 'link', 'public'];
export const MAX_SPECTATORS = 16;
export const DEFAULT_RULES = { mode: 'deathmatch', map: 'infinite', duration: 10, maxPlayers: 16, scoreLimit: 30, autoStart: true, bots: 0, spectators: 'link', maxSpectators: 8 };
export const PHASE = { warmup: 'warmup', countdown: 'countdown', match: 'match', results: 'results' };
export const COUNTDOWN = 8; // s
export const RESULTS = 12; // s

export const modeAllowsMap = (mode, map) => !!MODES[mode]?.maps.includes(map);

// Ajusta a combinação para uma que faz sentido e diz o que mudou (para o aviso do menu).
// Não mexe no que já combina.
export function fixCombo(rules) {
  const o = { ...rules };
  const notes = [];
  const m = MODES[o.mode] ?? MODES.deathmatch;
  if (!m.maps.includes(o.map)) {
    o.map = m.defaultMap;
    notes.push(`Mapa mudou para ${MAPS[o.map].name}: ${m.name.toLowerCase()} precisa de borda`);
  }
  if (o.duration === 0 && m.infiniteTime === false) {
    o.duration = 10;
    notes.push(`Duração mudou para 10 min: ${m.name.toLowerCase()} precisa de relógio`);
  }
  if (o.duration === 0 && m.infiniteTime === 'withLimit' && !(o.scoreLimit > 0)) {
    o.scoreLimit = m.scoreLimit;
    notes.push(`Sem relógio, ${m.name.toLowerCase()} termina em ${m.scoreLimit}`);
  }
  return { rules: o, notes };
}

// aviso (não bloqueia) quando as vagas passam do sugerido para o mapa
export function mapWarning(rules) {
  const mp = MAPS[rules.map];
  if (!mp || !mp.diameter) return '';
  const [lo, hi] = mp.players;
  if (rules.maxPlayers > hi) return `Mapa ${mp.name.toLowerCase()} é sugerido para até ${hi} jogadores`;
  if (rules.maxPlayers < lo) return `Mapa ${mp.name.toLowerCase()} fica vazio com menos de ${lo} jogadores`;
  return '';
}

// prev = regras atuais da sala (o anfitrião mandou só o que mudou). Trocar de modo volta o limite
// de pontos para o padrão do modo novo, a menos que a mudança traga um.
export function sanitizeRules(r = {}, prev = null) {
  const o = { ...DEFAULT_RULES, ...(prev ?? {}) };
  const mode = MODES[r.mode]?.ready ? r.mode : prev ? o.mode : DEFAULT_RULES.mode;
  const modeChanged = mode !== o.mode;
  o.mode = mode;
  const m = MODES[mode];
  if (MAPS[r.map]?.ready) o.map = r.map;
  else if (!prev && !MAPS[o.map]?.ready) o.map = DEFAULT_RULES.map;
  const d = Number(r.duration);
  if (r.duration != null && Number.isFinite(d) && d >= 0 && d <= 120) o.duration = Math.round(d);
  const mx = Number(r.maxPlayers);
  if (r.maxPlayers != null && Number.isFinite(mx)) o.maxPlayers = Math.min(16, Math.max(2, Math.round(mx)));
  const sl = Number(r.scoreLimit);
  if (r.scoreLimit != null && Number.isFinite(sl) && sl >= 0 && sl <= 500) o.scoreLimit = Math.round(sl);
  else if (modeChanged || (!prev && r.scoreLimit == null)) o.scoreLimit = m.scoreLimit;
  if (r.autoStart != null) o.autoStart = !!r.autoStart;
  o.bots = 0;
  if (WATCH_MODES.includes(r.spectators)) o.spectators = r.spectators;
  const ms = Number(r.maxSpectators);
  if (r.maxSpectators != null && Number.isFinite(ms)) o.maxSpectators = Math.min(MAX_SPECTATORS, Math.max(0, Math.round(ms)));
  const fixed = fixCombo(o).rules;
  if (!MAPS[fixed.map]?.ready) fixed.map = 'infinite'; // mapa padrão do modo ainda não pronto
  return fixed;
}
