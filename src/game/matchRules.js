// Regras de partida, iguais no cliente e no servidor. Por enquanto o servidor roda o mata-mata
// (deathmatch); os outros modos do plano de menus entram aqui depois com as mesmas chaves.
export const MODES = {
  deathmatch: { name: 'Mata-mata', teams: false },
};
export const DURATIONS = [5, 10, 20, 0]; // minutos; 0 = sem fim
export const DEFAULT_RULES = { mode: 'deathmatch', duration: 10, maxPlayers: 16, scoreLimit: 0, autoStart: true, bots: 0 };
export const PHASE = { warmup: 'warmup', countdown: 'countdown', match: 'match', results: 'results' };
export const COUNTDOWN = 8; // s
export const RESULTS = 12; // s

export function sanitizeRules(r = {}) {
  const o = { ...DEFAULT_RULES };
  if (MODES[r.mode]) o.mode = r.mode;
  const d = Number(r.duration);
  if (Number.isFinite(d) && d >= 0 && d <= 120) o.duration = Math.round(d);
  const m = Number(r.maxPlayers);
  if (Number.isFinite(m)) o.maxPlayers = Math.min(16, Math.max(2, Math.round(m)));
  const sl = Number(r.scoreLimit);
  if (Number.isFinite(sl) && sl >= 0 && sl <= 200) o.scoreLimit = Math.round(sl);
  if (r.autoStart != null) o.autoStart = !!r.autoStart;
  return o;
}
