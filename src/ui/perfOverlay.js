// Painel de medição (?perf ou ?perf=mobile): fica por cima de tudo, inclusive dos menus, para medir o
// jogo no celular antes do modo espectador (fase E0). Guarda o tempo de cada quadro dos últimos 10 s e
// mostra fps, p95/pior quadro, resolução, GPU, draw calls e chunks. "Copiar" leva o texto para colar
// numa mensagem.
const WINDOW = 10000; // ms de histórico

export class PerfOverlay {
  constructor(renderer, { preset = 'padrão', bench = false } = {}) {
    this.renderer = renderer;
    this.preset = preset;
    this.bench = bench;
    this.times = []; // [instante, duração do quadro]
    this.last = performance.now();
    // aba em segundo plano: o navegador para os quadros e o primeiro depois parece durar minutos;
    // ao voltar, a janela de medição recomeça do zero
    document.addEventListener('visibilitychange', () => {
      this.times.length = 0;
      this.last = performance.now();
      this.skip = true;
    });
    this.shown = 0;
    this.worst1s = Infinity; // pior fps de um segundo desde que a cidade carregou
    this.startedAt = 0;
    this.gpu = gpuName(renderer);
    this.text = '';

    const el = (this.el = document.createElement('div'));
    el.id = 'perf';
    el.style.cssText =
      'position:fixed;top:max(62px,env(safe-area-inset-top));right:max(8px,env(safe-area-inset-right));z-index:9999;' +
      'font:11px/1.3 ui-monospace,Consolas,monospace;color:#d8f7ff;background:rgba(6,4,16,.78);' +
      'border:1px solid rgba(0,229,255,.45);border-radius:8px;padding:8px 10px;max-width:min(60vw,330px);' +
      'white-space:pre-wrap;pointer-events:auto;user-select:text;-webkit-user-select:text';
    this.body = document.createElement('div');
    const btn = document.createElement('button');
    btn.textContent = 'copiar';
    btn.style.cssText =
      'margin-top:6px;font:inherit;color:#06040f;background:#00e5ff;border:0;border-radius:6px;padding:6px 12px;min-height:32px';
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(this.report());
        btn.textContent = 'copiado!';
      } catch {
        // sem permissão de área de transferência: seleciona o texto para copiar na mão
        const r = document.createRange();
        r.selectNodeContents(this.body);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
        btn.textContent = 'selecionado';
      }
      setTimeout(() => (btn.textContent = 'copiar'), 1500);
    });
    for (const ev of ['pointerdown', 'mousedown', 'touchstart']) el.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    this.mini = false;
    this.body.addEventListener('click', () => {
      this.mini = !this.mini;
      this.shown = 0; // redesenha no próximo quadro
    });
    el.append(this.body, btn);
    document.body.append(el);
  }

  frame({ chunks, renderer, inGame }) {
    const now = performance.now();
    const ms = now - this.last;
    this.last = now;
    if (this.skip || ms > 5000) {
      // primeiro quadro depois de voltar à aba (ou travada longa fora do jogo): não entra na conta
      this.skip = false;
      return;
    }
    this.times.push(now, ms);
    while (this.times.length && this.times[0] < now - WINDOW) this.times.splice(0, 2);
    if (now - this.shown < 1000) return;
    this.shown = now;

    const durs = [];
    let n1 = 0;
    for (let i = 0; i < this.times.length; i += 2) {
      durs.push(this.times[i + 1]);
      if (this.times[i] >= now - 1000) n1++;
    }
    const loaded = chunks.active.size > 0 && !chunks.pending;
    if (loaded && !this.startedAt) this.startedAt = now;
    if (this.startedAt && now - this.startedAt > 3000) this.worst1s = Math.min(this.worst1s, n1);
    const sorted = [...durs].sort((a, b) => a - b);
    const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    const worst = sorted.at(-1) ?? 0;
    const avg = durs.length ? durs.reduce((a, b) => a + b, 0) / durs.length : 0;
    const info = renderer.info.render;
    const c = renderer.domElement;
    const mem = performance.memory ? ` · heap JS ${(performance.memory.usedJSHeapSize / 1048576).toFixed(0)} MB` : '';
    this.text =
      `preset ${this.preset}${this.bench ? ' · bench' : ''} · ${inGame ? 'jogo' : 'menu'}\n` +
      `fps ${n1} (média 10 s ${avg ? (1000 / avg).toFixed(0) : '-'}, pior 1 s ${Number.isFinite(this.worst1s) ? this.worst1s : '-'})\n` +
      `quadro p95 ${p95.toFixed(1)} ms · pior ${worst.toFixed(0)} ms\n` +
      `resolução ${renderer.getPixelRatio().toFixed(2)}x de ${devicePixelRatio.toFixed(2)} · ${c.width}x${c.height} px\n` +
      `draw calls ${info.calls} · triângulos ${(info.triangles / 1000).toFixed(0)}k\n` +
      `chunks ${chunks.active.size} (pendentes ${chunks.pending}) · worker ${chunks.stats.workerMs.toFixed(0)} ms/chunk\n` +
      `GPU ${this.gpu}${mem}\n` +
      `${navigator.userAgent.replace(/^Mozilla\/5\.0 /, '').slice(0, 120)}`;
    // na tela só o essencial (GPU e navegador vão no texto copiado); um toque minimiza para a linha do fps
    const lines = this.text.split('\n');
    this.body.textContent = this.mini ? lines[1] : lines.slice(0, 6).join('\n');
  }

  report() {
    return `NinjaPunk ${location.host}${location.pathname}${location.search}\n${this.text}`;
  }
}

function gpuName(renderer) {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).slice(0, 80);
  } catch {
    return '?';
  }
}
