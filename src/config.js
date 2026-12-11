// Escala urbana: multiplica ruas, quarteirões, lotes, alturas, cidades, fronteiras e canais.
// O que é de escala humana (escadas, saliências, janelas, corrimãos, contêineres) fica em metros.
// Para experimentar sem mexer no código: ?scale=25 (e ?gap=1.5 para afastar os prédios) na URL.
// O worker recebe os mesmos valores (globalThis.__NP_SCALE/__NP_GAP) antes de carregar a geração.
function param(name, envName, globalName, fallback, min, max) {
  let v = globalThis[globalName];
  if (!v && typeof location !== 'undefined' && location.search) v = Number(new URLSearchParams(location.search).get(name));
  if (!v && typeof process !== 'undefined' && process.env) v = Number(process.env[envName]);
  v = Number(v);
  return Number.isFinite(v) && v > 0 ? Math.min(max, Math.max(min, v)) : fallback;
}
export const WORLD_SCALE = param('scale', 'NP_SCALE', '__NP_SCALE', 4, 1, 60); // padrão escolhido pelo Gio: prédios 4x
// multiplicador extra dos becos/vãos entre prédios (espaço para manobrar com os ganchos)
export const GAP_SCALE = param('gap', 'NP_GAP', '__NP_GAP', 1, 0.5, 4);
// largura das ruas (e calçadas) com escala própria: ?scale=8&street=4 = prédios 8x, ruas 4x
export const STREET_SCALE = param('street', 'NP_STREET', '__NP_STREET', 1, 1, 60); // ruas em tamanho real (1x)
const S = WORLD_SCALE;
const K = S / 5; // 1 na escala padrão
// Preset de desempenho. ?perf=mobile = celular (estudo do modo espectador, fase E0): 25 chunks em vez de
// 49 com neblina um pouco mais densa, sem reflexo no chão nem MSAA, bloom em meia resolução, chuva rala e
// resolução começando em 1x, caindo até 0,5x se não segurar 30 fps. Qualquer ?perf (até vazio) mostra o
// painel de medição (src/ui/perfOverlay.js); ?bench faz a câmera dos menus atravessar a cidade.
export const PERF = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('perf') : null;
// Tela de toque sem mouse (celular, tablet): o preset leve liga sozinho (E3). ?perf=desktop força o padrão.
export const TOUCH_DEVICE = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
export const MOBILE_PRESET = PERF === 'mobile' || (TOUCH_DEVICE && PERF !== 'desktop');
const M = MOBILE_PRESET;

// Parâmetros globais. Ajuste aqui para trocar desempenho por densidade visual.
export const CONFIG = {
  worldScale: S,
  gapScale: GAP_SCALE,
  streetScale: STREET_SCALE,
  chunkSize: Math.max(64, Math.round((51.2 * S) / 64) * 64), // cabe o maior lote (256 m em 5x)
  // segmentos por lado do chunk: células de ~2,5 m com ruas 1x (vielas de 2 m precisam de malha fina
  // para a borda da rua não serrilhar), mais grossas quando as ruas são largas
  terrainRes: Math.min(80, Math.max(32, Math.round(Math.max(64, Math.round((51.2 * S) / 64) * 64) / (2.5 * Math.sqrt(STREET_SCALE))))),
  viewRadius: M ? 2 : 3, // 7x7 = 49 chunks ativos (~3 chunks de visão); celular 5x5 = 25
  maxInflight: 2, // chunks sendo gerados no worker ao mesmo tempo
  uploadsPerFrame: 2, // chunks prontos enviados à GPU por frame

  // capacidade de instâncias reservada por slot de chunk (slots são reciclados)
  perSlot: { buildings: 280, structures: 520, cylinders: 160, neons: 500 },

  // relevo
  waterY: 0,
  plateauStep: 3, // degraus dos embasamentos (cidade alta)
  maxSlopeDeg: 40, // inclinação máxima caminhável
  // atlas de cidades
  citySize: 720 * S, // tamanho médio de cada cidade (m)
  borderWidth: 14 * S, // meia largura da faixa de fronteira sem prédios

  // Iluminação (fase 0 do estudo): tone mapping Neutral (mantém a cor do neon), neblina roxa, céu mais claro que os
  // prédios, paredes fora do preto e luz ambiente céu/chão nos shaders. ?tone=agx|neutral|aces,
  // ?exposure=1.5 e ?ambient=1 na URL para comparar.
  fogColor: 0x150c28,
  lighting: {
    toneMapping: (typeof location !== 'undefined' && new URLSearchParams(location.search).get('tone')) || 'neutral',
    exposure: param('exposure', 'NP_EXPOSURE', '__NP_EXPOSURE', 1.3, 0.2, 5),
    ambient: param('ambient', 'NP_AMBIENT', '__NP_AMBIENT', 0.7, 0.05, 4), // força da luz ambiente
    wallLift: 2.2, // multiplicador da cor base das paredes (eram ~0,02–0,05 linear)
    groundLift: 1.35, // idem para asfalto e calçadas
    ambSky: [0.03, 0.026, 0.07], // luz que vem do céu poluído (linear)
    ambGround: [0.045, 0.022, 0.03], // rebatimento quente da rua e dos letreiros
  },
  fogDensity: (0.015 / S) * (M ? 1.25 : 1), // neblina proporcional à escala (0,003 em 5x); celular esconde a borda mais perto
  cameraFar: 700 * S * 0.75,
  cameraNear: Math.min(0.6, 0.1 * Math.max(1, S / 5)), // precisão de profundidade em escalas grandes
  maxPixelRatio: M ? 1 : 1.5,
  dprCap: M ? 1 : Infinity, // teto que as Opções não passam (o padrão delas é 1,5x)
  minPixelRatio: M ? 0.5 : 0.75, // piso da resolução dinâmica
  targetFps: M ? 30 : 50, // abaixo disso a resolução dinâmica abaixa
  reflectionScale: M ? 0 : 0.5, // 0 = sem reflexo no chão
  msaa: M ? 0 : 4, // amostras do alvo HDR do pós-processamento
  bloomScale: M ? 0.5 : 1, // resolução do bloom em relação à tela

  neonIntensity: 3.0,
  bloom: { strength: 0.75, radius: 0.5, threshold: 1.0 }, // threshold 1: só o que é HDR (neon) brilha
  rain: { count: M ? 1500 : 7000, area: 70, height: 50, speed: 36, length: 0.9 },

  player: {
    // Super-humano: cada atributo supera o recorde do reino animal (ver README)
    walk: 16, // corrida normal: 58 km/h (mais que um cavalo de corrida a galope sustentado)
    run: 17, // referência da animação (corrida rápida)
    ninja: 42, // corrida ninja: 151 km/h (guepardo ~120 km/h); Shift alterna, gasta stamina
    staminaDrain: 0.16, // por segundo correndo no modo ninja (~6 s)
    staminaRegen: 0.22,
    ninjaCrawl: 2.4, // escalada no modo ninja (multiplicador)
    jump: 19.5, // ~7.3 m de altura parado (puma ~5.5 m)
    doubleJump: 16, // +4.9 m no ar
    bulletJump: 46, // ~60 m de distância (leopardo-das-neves ~15 m)
    gravity: 26,
    radius: 0.45,
    height: 1.8,
    stepHeight: 0.65,
    wallRunTime: 1.6,
    wallClimbTime: 1.0, // corrida vertical (~6 m)
    crawl: 8, // escalada livre (F): 8 m/s, ninja 19 m/s (lagartixa ~1 m/s)
    latchTime: 1.0, // agarrado na parede
    glideFall: 3.2, // queda máxima planando (m/s)
    glideTime: 2.2,
    slideMin: 10, // velocidade mínima para entrar no slide
    slideMax: 55,
    wallJump: 14, // empurrão horizontal do salto da parede
    rollImpact: 30, // queda acima disso (~17 m) vira rolamento
  },
  cables: {
    // alcance acompanha a escala acima de 5x (nunca menor que o original): mesma cobertura de prédios na rua
    swingRange: 80 * Math.max(1, K),
    // ganchos: 1,8x o alcance antigo (Gio pediu mais distância); limitado ao tamanho do chunk porque só
    // os colisores do chunk atual e dos vizinhos são consultados
    hookRange: Math.max(100 * Math.max(1, K), Math.min(180 * Math.max(1, K), Math.max(64, Math.round((51.2 * S) / 64) * 64))),
    hookSpread: 0.07,
    pump: 12,
    reel: 18,
    strafe: 14,
    gasAccel: 45,
    gasUse: 0.33,
    gasRegen: 0.22,
    releaseBoost: 1.15,
    maxSpeed: 70, // 252 km/h nos cabos (falcão-peregrino em mergulho ~390 km/h é o único mais rápido, no ar)
  },
  // por cima do ombro: mais perto e deslocada para o lado; em combate aproxima mais (fase 1 do multiplayer)
  camera: { distance: 5.2, min: 2.5, max: 28, targetHeight: 1.7, shoulder: 0.7, fov: 64 },
};

// Camadas de render: 0 = mundo refletido, 1 = chuva, 2 = superfícies que leem o reflexo
export const LAYERS = { WORLD: 0, RAIN: 1, REFLECTIVE: 2 };
