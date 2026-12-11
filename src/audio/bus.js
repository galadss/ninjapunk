// Barramento de eventos sonoros. O jogo avisa o que aconteceu (tiro, golpe, passo, pouso...) e quem
// quiser escuta: o áudio (src/audio/gameAudio.js) e as onomatopeias (src/ui/onomato.js).
// Sem ouvintes (servidor, testes em Node) emitir não custa nada.
const subs = new Set();

export const sfx = {
  on(fn) {
    subs.add(fn);
    return () => subs.delete(fn);
  },
  emit(type, data) {
    if (subs.size === 0) return;
    for (const fn of subs) {
      try {
        fn(type, data);
      } catch (err) {
        console.warn('[sfx]', type, err);
      }
    }
  },
};
