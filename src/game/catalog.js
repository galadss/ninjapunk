// Catálogo do personagem: 3 corpos, 10 cabeças (com tronco), 10 braços esquerdos, 10 direitos, 10 pernas, 10 armas corpo a
// corpo, 10 armas de fogo pequenas, 10 grandes e 10 acessórios.
// Cada peça tem modificadores de atributo (mods) e efeitos (fx). Armas e alguns acessórios têm
// uma habilidade ativa (Z: a da arma em mãos, X: a do acessório) e/ou uma passiva.
// Este arquivo é puro (sem Three.js) para ser usado também pelo servidor.

// atributos: vit (vida), str (força), agi (agilidade), end (vigor), foc (foco), def (defesa)
export const ATTRS = [
  { key: 'vit', name: 'Vida', desc: '+12 de vida máxima por ponto' },
  { key: 'str', name: 'Força', desc: '+6% de dano por ponto' },
  { key: 'agi', name: 'Agilidade', desc: 'velocidade de ataque, movimento e crítico' },
  { key: 'end', name: 'Vigor', desc: 'stamina dura mais e recarrega mais rápido' },
  { key: 'foc', name: 'Foco', desc: 'habilidades recarregam mais rápido' },
  { key: 'def', name: 'Defesa', desc: 'reduz o dano recebido' },
];

// Tipos de corpo: mesmo esqueleto (as animações não mudam), muda o volume da blindagem e os stats.
export const BODIES = [
  { id: 'light', name: 'Leve', desc: 'Pequeno e ágil, porém frágil.', bulk: 0.78, hp: 0.8, speed: 1.08, damage: 0.92, armor: -4, mods: { agi: 2, vit: -1 } },
  { id: 'medium', name: 'Médio', desc: 'Equilibrado.', bulk: 1, hp: 1, speed: 1, damage: 1, armor: 0, mods: {} },
  { id: 'heavy', name: 'Pesado', desc: 'Grande e lento, porém parrudo.', bulk: 1.38, hp: 1.35, speed: 0.9, damage: 1.1, armor: 8, mods: { vit: 1, def: 1, agi: -2 } },
];

// Peças no estilo robô de batalha: Cabeça (com tronco), Braço esquerdo, Braço direito e Pernas.
// Cada peça tem uma habilidade (Cabeça = 1, Braço esq. = 2, Braço dir. = 3, Pernas = 4).
// ability.fx descreve o efeito (o combate interpreta por tipo).
export const HEADS = [
  { id: 'kage', torso: 'kage', name: 'Kage Visor', mods: { foc: 1 }, desc: 'Capacete liso com visor de luz.',
    ability: { name: 'Varredura', desc: 'Mostra todos os inimigos através das paredes por 6 s.', cd: 14, fx: { type: 'scan', dur: 6 } } },
  { id: 'oni', torso: 'ronin', name: 'Oni Rex', mods: { str: 1 }, desc: 'Máscara de demônio com chifres.',
    ability: { name: 'Rugido', desc: 'Atordoa e empurra todos em 6 m.', cd: 12, fx: { type: 'nova', radius: 6, dmg: 10, stun: 1, knock: 14 } } },
  { id: 'kabuto', torso: 'do', name: 'Kabuto Guardião', mods: { def: 1 }, desc: 'Elmo samurai com crista luminosa.',
    ability: { name: 'Bastião', desc: 'Barreira que absorve 80 de dano por 5 s.', cd: 16, fx: { type: 'barrier', absorb: 80, dur: 5 } } },
  { id: 'hood', torso: 'gi', name: 'Sombra', mods: { agi: 1 }, desc: 'Capuz fundo, só os olhos brilham.',
    ability: { name: 'Sumir', desc: 'Invisível por 5 s; o primeiro golpe dá +50%.', cd: 18, fx: { type: 'stealth', dur: 5 } } },
  { id: 'chrome', torso: 'chrome', name: 'Cromo Overdrive', mods: { vit: 1 }, desc: 'Crânio cromado de olhos vermelhos.',
    ability: { name: 'Overdrive', desc: '+30% de dano e +15% de velocidade por 6 s.', cd: 18, fx: { type: 'buff', damage: 1.3, speed: 1.15, dur: 6 } } },
  { id: 'mempo', torso: 'vest', name: 'Mempo Médico', mods: { end: 1 }, desc: 'Meia-máscara com filtros de ar.',
    ability: { name: 'Respiro', desc: 'Recupera 30% da vida das peças em 4 s e enche a stamina.', cd: 50, fx: { type: 'heal', pct: 0.3, dur: 4, stamina: 1 } } },
  { id: 'holo', torso: 'haori', name: 'Holo Fantasma', mods: { foc: 1 }, desc: 'Projeção em grade no lugar do rosto.',
    ability: { name: 'Holograma', desc: 'Cria uma cópia sua que atrai os inimigos por 6 s.', cd: 16, fx: { type: 'decoy', dur: 6 } } },
  { id: 'kitsune', torso: 'coat', name: 'Kitsune', mods: { agi: 1 }, desc: 'Máscara de raposa com orelhas.',
    ability: { name: 'Fogo-fátuo', desc: '3 orbes que perseguem inimigos.', cd: 10, fx: { type: 'shot', count: 3, dmg: 14, speed: 22, homing: 1, spread: 0.5 } } },
  { id: 'tactical', torso: 'exo', name: 'Tático', mods: { def: 1 }, desc: 'Lente tripla e antena.',
    ability: { name: 'Torreta', desc: 'Torreta que atira nos inimigos por 10 s.', cd: 20, fx: { type: 'turret', dur: 10, dmg: 6, rate: 4, range: 30 } } },
  { id: 'mohawk', torso: 'reactor', name: 'Punk Reator', mods: { str: 1 }, desc: 'Óculos espelhados e moicano neon.',
    ability: { name: 'Recarga de Escudo', desc: 'Enche o escudo e bloqueios não gastam nada por 3 s.', cd: 18, fx: { type: 'shieldUp', dur: 3 } } },
];

// braços: esquerdo (defesa e utilidade, habilidade 2) e direito (ataque, habilidade 3)
export const ARMS_L = [
  { id: 'tower', name: 'Escudo Torre', mods: { def: 2 }, desc: 'Braço com escudo grande.',
    ability: { name: 'Muralha', desc: 'Absorve 50 de dano por 4 s.', cd: 12, fx: { type: 'barrier', absorb: 50, dur: 4 } } },
  { id: 'magnet', name: 'Garra Magnética', mods: { agi: 1 }, desc: 'Garra com ímã.',
    ability: { name: 'Puxão', desc: 'Puxa o alvo travado (ou na mira) até você.', cd: 9, fx: { type: 'grab', range: 25, dmg: 8, stun: 0.6 } } },
  { id: 'whip', name: 'Chicote Elétrico', mods: { agi: 1, foc: 1 }, desc: 'Cabo elétrico enrolado no braço.',
    ability: { name: 'Chicotada', desc: 'Atordoa todos à sua frente em 7 m.', cd: 9, fx: { type: 'nova', radius: 7, dmg: 14, stun: 1.1, cone: 1.2 } } },
  { id: 'medic', name: 'Injetor Médico', mods: { vit: 1 }, desc: 'Braço com seringas e cápsulas.',
    ability: { name: 'Injeção', desc: 'Recupera 25% da vida das peças na hora.', cd: 40, fx: { type: 'heal', pct: 0.25 } } },
  { id: 'mines', name: 'Lança-minas', mods: { end: 1 }, desc: 'Tambor de minas no antebraço.',
    ability: { name: 'Minas', desc: 'Espalha 3 minas de proximidade (30 de dano).', cd: 12, fx: { type: 'mine', count: 3, dmg: 30, radius: 3 } } },
  { id: 'grapple', name: 'Gancho de Arraste', mods: { agi: 1 }, desc: 'Arpão com guincho no antebraço.',
    ability: { name: 'Arrastar', desc: 'Puxa você até o ponto da mira (40 m).', cd: 7, fx: { type: 'zip', range: 40 } } },
  { id: 'cryo', name: 'Pulso Criogênico', mods: { def: 1 }, desc: 'Tanques de gelo no braço.',
    ability: { name: 'Congelar', desc: 'Deixa todos em 6 m 50% mais lentos por 3 s.', cd: 11, fx: { type: 'nova', radius: 6, dmg: 8, slow: 0.5, slowDur: 3 } } },
  { id: 'smoke', name: 'Lança-fumaça', mods: { agi: 1 }, desc: 'Cartuchos de fumaça no pulso.',
    ability: { name: 'Cortina', desc: 'Nuvem de 6 m por 5 s; dentro dela você fica invisível.', cd: 14, fx: { type: 'smoke', radius: 6, dur: 5 } } },
  { id: 'deflector', name: 'Defletor', mods: { def: 1, foc: 1 }, desc: 'Anel de campo de força.',
    ability: { name: 'Refletir', desc: 'Devolve os projéteis que te acertarem por 3 s.', cd: 12, fx: { type: 'reflect', dur: 3 } } },
  { id: 'drone', name: 'Drone de Suporte', mods: { foc: 1 }, desc: 'Drone acoplado ao ombro.',
    ability: { name: 'Drone', desc: 'O drone voa ao seu lado por 12 s curando 4 de vida/s.', cd: 50, fx: { type: 'drone', dur: 12, heal: 4 } } },
];

export const ARMS_R = [
  { id: 'buster', name: 'Canhão de Braço', mods: { foc: 1 }, desc: 'Canhão no antebraço.',
    ability: { name: 'Tiro Carregado', desc: 'Esfera de energia grande (45 de dano).', cd: 6, fx: { type: 'shot', dmg: 45, speed: 60, size: 0.5, pierce: 1 } } },
  { id: 'saber', name: 'Lâmina de Plasma', mods: { str: 1 }, desc: 'Emissor de lâmina no pulso.',
    ability: { name: 'Corte Giratório', desc: 'Gira cortando tudo em 3,5 m.', cd: 7, fx: { type: 'nova', radius: 3.5, dmg: 30, spin: 1 } } },
  { id: 'drill', name: 'Broca', mods: { str: 1, def: 1 }, desc: 'Broca no lugar do antebraço.',
    ability: { name: 'Perfurar', desc: 'Avança 8 m perfurando (25 de dano, empurra).', cd: 8, fx: { type: 'dash', dist: 8, dmg: 25, knock: 10 } } },
  { id: 'missile', name: 'Casulo de Mísseis', mods: { foc: 1 }, desc: 'Lançador de mísseis no braço.',
    ability: { name: 'Salva', desc: '4 mísseis teleguiados (12 de dano cada, área).', cd: 10, fx: { type: 'shot', count: 4, dmg: 12, speed: 30, homing: 1, aoe: 2, spread: 0.6 } } },
  { id: 'rocketfist', name: 'Punho Foguete', mods: { str: 2 }, desc: 'O punho se solta e voa.',
    ability: { name: 'Soco Foguete', desc: 'Lança o punho: 35 de dano e derruba.', cd: 8, fx: { type: 'shot', dmg: 35, speed: 45, knock: 16, stun: 0.5, size: 0.35 } } },
  { id: 'gatling', name: 'Metralhadora de Braço', mods: { agi: 1 }, desc: 'Canos rotativos no antebraço.',
    ability: { name: 'Rajada', desc: '20 tiros em 2 s na direção da mira.', cd: 8, fx: { type: 'stream', dur: 2, rate: 10, dmg: 6, speed: 120, spread: 0.04 } } },
  { id: 'chainsaw', name: 'Serra Elétrica', mods: { str: 1 }, desc: 'Serra de corrente no antebraço.',
    ability: { name: 'Serrar', desc: 'Avança 5 m serrando (40 de dano em vários cortes).', cd: 8, fx: { type: 'dash', dist: 5, dmg: 40, knock: 4 } } },
  { id: 'hammerfist', name: 'Punho Sísmico', mods: { str: 1, def: 1 }, desc: 'Manopla gigante de impacto.',
    ability: { name: 'Soco no Chão', desc: 'Pula e soca o chão: 35 de dano e atordoa em 4 m.', cd: 9, fx: { type: 'leap', up: 10, fwd: 4, radius: 4, dmg: 35, stun: 0.8 } } },
  { id: 'claw', name: 'Garra Rasgadora', mods: { agi: 1, str: 1 }, desc: 'Três lâminas curvas.',
    ability: { name: 'Rasgar', desc: 'Golpe em cone de 3,5 m que faz sangrar.', cd: 6, fx: { type: 'nova', radius: 3.5, dmg: 22, cone: 1.4, bleed: 1 } } },
  { id: 'railarm', name: 'Lança de Plasma', mods: { foc: 1 }, desc: 'Trilho eletromagnético no braço.',
    ability: { name: 'Feixe Perfurante', desc: 'Disparo instantâneo que atravessa até 5 alvos (50 de dano).', cd: 10, fx: { type: 'shot', dmg: 50, speed: 260, pierce: 5, size: 0.2 } } },
];

export const ARMS = [...ARMS_L, ...ARMS_R];

export const LEGS = [
  { id: 'dash', name: 'Botas de Arranque', mods: { agi: 1 }, desc: 'Botas com propulsores laterais.', move: {},
    ability: { name: 'Teleporte Curto', desc: 'Aparece 10 m à frente.', cd: 5, fx: { type: 'blink', dist: 10 } } },
  { id: 'spring', name: 'Pernas Mola', mods: { agi: 1 }, desc: 'Molas nas canelas.', move: { jump: 1.08 },
    ability: { name: 'Salto Mola', desc: 'Salto altíssimo que cai com impacto (5 m).', cd: 9, fx: { type: 'leap', up: 26, fwd: 6, radius: 5, dmg: 28 } } },
  { id: 'hover', name: 'Hover', mods: { foc: 1 }, desc: 'Turbinas no lugar dos pés.', move: { air: 1.2 },
    ability: { name: 'Flutuar', desc: 'Flutua e anda 25% mais rápido por 4 s.', cd: 12, fx: { type: 'buff', speed: 1.25, hover: 1, dur: 4 } } },
  { id: 'tank', name: 'Pernas Blindadas', mods: { def: 2, agi: -1 }, desc: 'Grevas pesadas.', move: { speed: 0.95 },
    ability: { name: 'Pisão', desc: 'Pisada que derruba todos em 6 m.', cd: 10, fx: { type: 'nova', radius: 6, dmg: 20, stun: 0.9, lift: 8 } } },
  { id: 'raptor', name: 'Digitígradas', mods: { agi: 2 }, desc: 'Pernas de pássaro predador.', move: { speed: 1.04 },
    ability: { name: 'Disparada', desc: '+40% de velocidade por 5 s.', cd: 14, fx: { type: 'buff', speed: 1.4, dur: 5 } } },
  { id: 'magboots', name: 'Grevas Magnéticas', mods: { end: 1 }, desc: 'Placas magnéticas nas solas.', move: { wall: 1.2 },
    ability: { name: 'Aderir', desc: 'Parede e escalada 60% mais rápidas por 6 s.', cd: 12, fx: { type: 'buff', wall: 1.6, dur: 6 } } },
  { id: 'roller', name: 'Patins', mods: { agi: 1 }, desc: 'Rodas nos calcanhares.', move: {},
    ability: { name: 'Atropelar', desc: 'Avança 15 m derrubando quem estiver no caminho.', cd: 8, fx: { type: 'dash', dist: 15, dmg: 15, knock: 12 } } },
  { id: 'silent', name: 'Passos Silenciosos', mods: { agi: 1, foc: 1 }, desc: 'Solas macias de ninja.', move: {},
    ability: { name: 'Passo Fantasma', desc: 'Invisível por 3 s e 20% mais rápido.', cd: 14, fx: { type: 'stealth', dur: 3, speed: 1.2 } } },
  { id: 'anchor', name: 'Âncora', mods: { vit: 1, def: 1 }, desc: 'Garras que fixam no chão.', move: {},
    ability: { name: 'Fincar', desc: 'Reduz o dano recebido pela metade por 6 s.', cd: 16, fx: { type: 'buff', reduction: 0.5, dur: 6 } } },
  { id: 'jet', name: 'Pernas Foguete', mods: { str: 1 }, desc: 'Foguetes nas panturrilhas.', move: {},
    ability: { name: 'Míssil Humano', desc: 'Voa 25 m para a frente.', cd: 10, fx: { type: 'leap', up: 12, fwd: 30 } } },
];

// Stats próprios de cada peça: [vida, armadura, peso]. A vida é a do corpo Médio com Vida 5 (Vida e
// tipo de corpo multiplicam); a armadura soma com Defesa e corpo só naquela peça; o peso total muda a
// velocidade (12 = neutro). A cabeça leva o tronco junto: é o núcleo, e se ela cair o robô cai.
// Uma peça destruída (fora a cabeça) vira só a armação: perde habilidade, bônus e (pernas) mobilidade.
export const PART_KEYS = ['head', 'armL', 'armR', 'legs'];
export const PART_NAMES = { head: 'Cabeça', armL: 'Braço esq.', armR: 'Braço dir.', legs: 'Pernas' };
const PART_STATS = {
  head: { kage: [110, 4, 3], oni: [120, 6, 4], kabuto: [135, 10, 5], hood: [95, 2, 2], chrome: [125, 6, 4], mempo: [105, 4, 3], holo: [95, 2, 2], kitsune: [100, 3, 2], tactical: [120, 8, 4], mohawk: [115, 5, 3] },
  armL: { tower: [100, 12, 5], magnet: [75, 4, 3], whip: [65, 2, 2], medic: [70, 3, 3], mines: [75, 5, 3], grapple: [65, 3, 2], cryo: [80, 6, 3], smoke: [65, 2, 2], deflector: [80, 8, 3], drone: [70, 3, 3] },
  armR: { buster: [75, 4, 3], saber: [65, 3, 2], drill: [85, 8, 4], missile: [70, 4, 3], rocketfist: [75, 5, 3], gatling: [75, 5, 4], chainsaw: [80, 6, 4], hammerfist: [95, 10, 5], claw: [60, 2, 2], railarm: [65, 3, 3] },
  legs: { dash: [85, 4, 3], spring: [80, 3, 3], hover: [75, 3, 2], tank: [125, 12, 6], raptor: [70, 2, 2], magboots: [90, 6, 3], roller: [80, 3, 2], silent: [70, 2, 2], anchor: [110, 10, 5], jet: [85, 5, 4] },
};
for (const [slot, list] of [['head', HEADS], ['armL', ARMS_L], ['armR', ARMS_R], ['legs', LEGS]]) {
  for (const part of list) {
    const [hp, armor, wt] = PART_STATS[slot][part.id] ?? [80, 4, 3];
    Object.assign(part, { hp, armor, wt });
  }
}

// Corpo a corpo. kind: perfil de ataque usado pelo combate. range: alcance do golpe leve (m). speed: golpes/s base.
export const MELEE = [
  {
    id: 'katana', name: 'Katana Neon', kind: 'blade', range: 2.4, speed: 1.0, damage: 18, mods: { str: 2 },
    fx: { crit: 0.1 },
    passive: { name: 'Corte Limpo', desc: '+10% de chance de crítico.' },
    active: { name: 'Iaido', desc: 'Investida de 10 m que corta tudo no caminho.', cd: 7 },
  },
  {
    id: 'wakizashi', name: 'Wakizashi Gêmeas', kind: 'dual', range: 2.0, speed: 1.45, damage: 11, mods: { agi: 2 },
    fx: { frenzy: 1 },
    passive: { name: 'Fúria', desc: 'Cada acerto seguido: +6% de velocidade de ataque (até 5).' },
    active: { name: 'Tempestade de Lâminas', desc: 'Giro de 360° que acerta todos em volta.', cd: 8 },
  },
  {
    id: 'nodachi', name: 'Nodachi', kind: 'great', range: 3.2, speed: 0.7, damage: 30, mods: { str: 3, agi: -1 },
    fx: {},
    passive: { name: 'Alcance', desc: 'Golpes alcançam mais longe que qualquer espada.' },
    active: { name: 'Corte Lunar', desc: 'Onda de energia que viaja 25 m à frente.', cd: 9 },
  },
  {
    id: 'bo', name: 'Bastão Bo', kind: 'staff', range: 2.8, speed: 1.1, damage: 14, mods: { str: 1, def: 1 },
    fx: { stun: 0.6 },
    passive: { name: 'Atordoar', desc: 'Golpes pesados atordoam por 0,6 s.' },
    active: { name: 'Salto em Vara', desc: 'Lança você para o alto e cai com impacto em área.', cd: 8 },
  },
  {
    id: 'kusarigama', name: 'Kusarigama', kind: 'chain', range: 4.2, speed: 0.95, damage: 13, mods: { agi: 1, foc: 1 },
    fx: {},
    passive: { name: 'Corrente', desc: 'Golpe leve alcança 4 m.' },
    active: { name: 'Puxão', desc: 'Puxa o alvo travado até você.', cd: 9 },
  },
  {
    id: 'tonfa', name: 'Tonfas de Choque', kind: 'dual', range: 1.9, speed: 1.35, damage: 10, mods: { def: 1, agi: 1 },
    fx: { parryShock: 1 },
    passive: { name: 'Contra-choque', desc: 'Parry perfeito dá choque e atordoa o atacante.' },
    active: { name: 'Descarga', desc: 'Pulso elétrico que atordoa todos em 6 m.', cd: 10 },
  },
  {
    id: 'claws', name: 'Garras Tigre', kind: 'claw', range: 1.7, speed: 1.6, damage: 9, mods: { agi: 2 },
    fx: { bleed: 1 },
    passive: { name: 'Sangramento', desc: 'Acertos causam dano extra ao longo de 3 s.' },
    active: { name: 'Frenesi', desc: 'Ataques 50% mais rápidos por 5 s.', cd: 12 },
  },
  {
    id: 'yari', name: 'Lança Yari', kind: 'spear', range: 3.5, speed: 0.9, damage: 17, mods: { str: 1, foc: 1 },
    fx: {},
    passive: { name: 'Estocada', desc: 'Pesado é uma estocada longa que atravessa.' },
    active: { name: 'Arremesso', desc: 'Joga a lança (30 m); ela volta para a mão.', cd: 8 },
  },
  {
    id: 'hammer', name: 'Martelo Trovão', kind: 'great', range: 2.6, speed: 0.6, damage: 34, mods: { str: 3, agi: -1 },
    fx: { guardBreak: 1 },
    passive: { name: 'Quebra-guarda', desc: 'Golpes pesados atravessam o bloqueio.' },
    active: { name: 'Terremoto', desc: 'Pancada no chão que derruba todos em 8 m.', cd: 11 },
  },
  {
    id: 'tessen', name: 'Tessen de Aço', kind: 'fan', range: 2.2, speed: 1.25, damage: 12, mods: { agi: 1, foc: 1 },
    fx: {},
    passive: { name: 'Leque', desc: 'Golpes leves desviam projéteis no último instante.' },
    active: { name: 'Lâminas de Vento', desc: 'Três lâminas de ar cortam até 20 m.', cd: 7 },
  },
];

// Armas de fogo (soltam projéteis). Recarga híbrida (escolha do Gio):
// - munição física (ammo): pente de mag tiros, reserva extra, recarga [tática, vazia] em s; per = por
//   unidade (escopeta, lança-granadas). Segurar G recarrega; esvaziou, recarrega sozinha.
// - energia (energy): esquenta (heat por tiro, cool por s); superaquecida, troca a célula (vent s).
//   Segurar G ventila antes. As armas de munição física também esquentam um pouco (cadência). rate: tiros/s. speed: m/s do projétil. pellets/spread: escopeta.
export const SIDEARMS = [
  {
    id: 'pulse', name: 'Pistola de Pulso', size: 'small', mech: 'semi', damage: 11, rate: 4, auto: false, speed: 140, range: 60, spread: 0.012, heat: 0.09, cool: 0.6,
    energy: { vent: 1.3 },
    mods: { foc: 1 },
    passive: { name: 'Precisão', desc: 'Sem dispersão nos primeiros 3 tiros.' },
    active: { name: 'Rajada Carregada', desc: 'Tiro perfurante de alto dano.', cd: 7 },
  },
  {
    id: 'revolver', name: 'Revólver Ronin', size: 'small', mech: 'semi', damage: 26, rate: 1.6, auto: false, speed: 180, range: 70, spread: 0.008, heat: 0.18, cool: 0.5,
    ammo: { mag: 6, reserve: 36, reload: [1.6, 2.0] },
    mods: { str: 1 }, fx: { crit: 0.05 },
    passive: { name: 'Calibre', desc: 'Críticos dão 2,2× em vez de 1,75×.' },
    active: { name: 'Leque do Cão', desc: 'Esvazia o tambor: 6 tiros em 0,6 s.', cd: 9 },
  },
  {
    id: 'vespa', name: 'Submetralhadora Vespa', size: 'small', mech: 'auto', damage: 6, rate: 12, auto: true, speed: 120, range: 45, spread: 0.035, heat: 0.035, cool: 0.55,
    ammo: { mag: 30, reserve: 150, reload: [1.4, 1.8] },
    mods: { agi: 1 },
    passive: { name: 'Cadência', desc: 'Atira enquanto corre sem perder precisão.' },
    active: { name: 'Overclock', desc: 'Não esquenta por 4 s.', cd: 14 },
  },
  {
    id: 'crossbow', name: 'Besta de Pulso', size: 'small', mech: 'pierce', damage: 20, rate: 1.4, auto: false, speed: 90, range: 70, spread: 0.004, heat: 0.15, cool: 0.5, pierce: 1,
    ammo: { mag: 5, reserve: 30, reload: [1.2, 1.6] },
    mods: { agi: 1 },
    passive: { name: 'Atravessa', desc: 'O virote atravessa o primeiro alvo.' },
    active: { name: 'Virote Explosivo', desc: 'Explode em área de 4 m.', cd: 8 },
  },
  {
    id: 'needler', name: 'Lança-agulhas Toxina', size: 'small', mech: 'poison', damage: 4, rate: 8, auto: true, speed: 80, range: 40, spread: 0.03, heat: 0.04, cool: 0.6,
    ammo: { mag: 24, reserve: 120, reload: [1.1, 1.4] },
    mods: { foc: 1 }, fx: { poison: 1 },
    passive: { name: 'Toxina', desc: 'Cada agulha envenena (dano ao longo de 4 s, acumula).' },
    active: { name: 'Nuvem Tóxica', desc: 'Nuvem de 5 m que envenena por 5 s.', cd: 12 },
  },
  {
    id: 'ricochet', name: 'Pistola Ricochete', size: 'small', mech: 'bounce', damage: 13, rate: 3, auto: false, speed: 100, range: 60, spread: 0.01, heat: 0.1, cool: 0.6, bounces: 3,
    ammo: { mag: 12, reserve: 60, reload: [1.0, 1.3] },
    mods: { agi: 1 },
    passive: { name: 'Ricochete', desc: 'Balas quicam em paredes até 3 vezes (+20% de dano a cada quique).' },
    active: { name: 'Bola de Fliperama', desc: 'Uma esfera que quica 10 vezes buscando inimigos.', cd: 10 },
  },
  {
    id: 'flare', name: 'Pistola Sinalizadora', size: 'small', mech: 'burn', damage: 8, rate: 1.5, auto: false, speed: 60, range: 50, spread: 0.01, heat: 0.2, cool: 0.5, gravity: 6,
    ammo: { mag: 1, reserve: 12, reload: [0.9, 0.9] },
    mods: { str: 1 },
    passive: { name: 'Incendiária', desc: 'O sinalizador deixa uma poça de fogo de 2,5 m por 4 s.' },
    active: { name: 'Chuva de Fogo', desc: 'Dispara 5 sinalizadores para o alto que caem em volta da mira.', cd: 12 },
  },
  {
    id: 'taser', name: 'Taser de Dardo', size: 'small', mech: 'stun', damage: 6, rate: 1, auto: false, speed: 70, range: 25, spread: 0.0, heat: 0.3, cool: 0.45,
    ammo: { mag: 1, reserve: 10, reload: [0.9, 0.9] },
    mods: { def: 1 },
    passive: { name: 'Choque', desc: 'Acerto atordoa por 0,8 s (1,5 s se o alvo estiver no ar).' },
    active: { name: 'Fio Condutor', desc: 'Prende o alvo com um cabo por 3 s: ele não consegue fugir de você.', cd: 11 },
  },
  {
    id: 'disc', name: 'Lançador de Disco', size: 'small', mech: 'return', damage: 18, rate: 1.1, auto: false, speed: 38, range: 28, spread: 0.0, heat: 0.22, cool: 0.5,
    energy: { vent: 0.8 },
    mods: { agi: 1 },
    passive: { name: 'Bumerangue', desc: 'O disco vai, volta e acerta de novo no caminho de volta.' },
    active: { name: 'Disco Serra', desc: 'Disco que gira parado na mira por 3 s cortando tudo em volta.', cd: 10 },
  },
  {
    id: 'seeker', name: 'Pistola Teleguiada', size: 'small', mech: 'homing', damage: 9, rate: 2.5, auto: false, speed: 32, range: 60, spread: 0.06, heat: 0.12, cool: 0.55,
    energy: { vent: 1.2 },
    mods: { foc: 1 },
    passive: { name: 'Teleguiada', desc: 'Balas lentas que curvam até o alvo mais próximo da mira.' },
    active: { name: 'Enxame', desc: '8 microdrones perseguem os inimigos em 30 m.', cd: 14 },
  },
];

export const LONGGUNS = [
  {
    id: 'railgun', name: 'Railgun Kage', size: 'large', mech: 'charge', damage: 70, rate: 0.7, auto: false, speed: 400, range: 200, spread: 0.0, heat: 0.4, cool: 0.35, pierce: 3,
    energy: { vent: 1.9 },
    mods: { foc: 1 }, zoom: true,
    passive: { name: 'Precisão Total', desc: 'Atravessa até 3 alvos; mira com zoom.' },
    active: { name: 'Sobrecarga', desc: 'Próximo tiro causa 2× e atravessa paredes finas.', cd: 12 },
  },
  {
    id: 'shotgun', name: 'Escopeta Oni', size: 'large', mech: 'pellets', damage: 9, pellets: 8, rate: 1.2, auto: false, speed: 110, range: 25, spread: 0.09, heat: 0.2, cool: 0.5,
    ammo: { mag: 8, reserve: 32, per: 0.4, reload: [0.4, 0.8] },
    mods: { str: 1 },
    passive: { name: 'Chumbo', desc: '8 projéteis; de perto, devastadora.' },
    active: { name: 'Tiro de Impacto', desc: 'Empurra e derruba quem estiver na frente.', cd: 9 },
  },
  {
    id: 'plasma', name: 'Fuzil de Plasma', size: 'large', mech: 'auto', damage: 12, rate: 8, auto: true, speed: 110, range: 80, spread: 0.018, heat: 0.04, cool: 0.5,
    energy: { vent: 1.5 },
    mods: { end: 1 },
    passive: { name: 'Plasma', desc: 'Tiros derretem escudos: +50% de gasto no escudo do alvo.' },
    active: { name: 'Granada de Plasma', desc: 'Granada que explode em 5 m.', cd: 10 },
  },
  {
    id: 'rocket', name: 'Lança-foguetes Tengu', size: 'large', mech: 'rocket', damage: 55, rate: 0.6, auto: false, speed: 45, range: 120, spread: 0.0, heat: 0.45, cool: 0.35, aoe: 5,
    ammo: { mag: 1, reserve: 8, reload: [2.2, 2.2] },
    mods: { def: 1 },
    passive: { name: 'Explosivo', desc: 'Foguetes explodem em área de 5 m (cuidado com você mesmo).' },
    active: { name: 'Salva Teleguiada', desc: 'Três mísseis que perseguem o alvo travado.', cd: 14 },
  },
  {
    id: 'arc', name: 'Canhão de Arco', size: 'large', mech: 'chain', damage: 16, rate: 3, auto: true, speed: 200, range: 35, spread: 0.01, heat: 0.08, cool: 0.5, chain: 2,
    energy: { vent: 2.0 },
    mods: { foc: 1 },
    passive: { name: 'Corrente Elétrica', desc: 'O raio salta para mais 2 alvos próximos.' },
    active: { name: 'Tempestade', desc: 'Raios atingem todos em 10 m por 3 s.', cd: 15 },
  },
  {
    id: 'minigun', name: 'Metralhadora Rotativa', size: 'large', mech: 'spin', damage: 7, rate: 20, auto: true, speed: 150, range: 60, spread: 0.045, heat: 0.018, cool: 0.4, spinUp: 0.8,
    ammo: { mag: 150, reserve: 300, reload: [3.0, 3.0] },
    mods: { str: 1, agi: -1 },
    passive: { name: 'Giro', desc: 'Leva 0,8 s para girar; depois cospe 20 tiros/s. Você anda devagar atirando.' },
    active: { name: 'Muralha de Chumbo', desc: 'Plante a arma: não esquenta e não espalha por 4 s, mas você não anda.', cd: 15 },
  },
  {
    id: 'grenade', name: 'Lança-granadas Tanuki', size: 'large', mech: 'grenade', damage: 40, rate: 1, auto: false, speed: 26, range: 60, spread: 0.0, heat: 0.25, cool: 0.45, aoe: 4, gravity: 18, fuse: 1.2,
    ammo: { mag: 6, reserve: 18, per: 0.5, reload: [0.5, 0.5] },
    mods: { end: 1 },
    passive: { name: 'Quicante', desc: 'Granadas em arco que quicam e explodem em 1,2 s ou ao tocar alguém.' },
    active: { name: 'Bomba de Fragmentação', desc: 'Granada que se divide em 6 menores.', cd: 11 },
  },
  {
    id: 'laser', name: 'Feixe Laser Contínuo', size: 'large', mech: 'beam', damage: 40, rate: 30, auto: true, speed: 0, range: 50, spread: 0, heat: 0.012, cool: 0.45,
    energy: { vent: 1.6 },
    mods: { foc: 1 },
    passive: { name: 'Feixe', desc: 'Raio instantâneo e contínuo; o dano por segundo sobe quanto mais tempo no mesmo alvo.' },
    active: { name: 'Prisma', desc: 'O feixe se divide em 3 por 4 s.', cd: 14 },
  },
  {
    id: 'flamer', name: 'Lança-chamas Kitsune', size: 'large', mech: 'flame', damage: 5, rate: 15, auto: true, speed: 22, range: 9, spread: 0.18, heat: 0.03, cool: 0.5,
    ammo: { mag: 100, reserve: 200, reload: [2.0, 2.0] },
    mods: { vit: 1 },
    passive: { name: 'Chamas', desc: 'Cone de fogo curto que incendeia (dano ao longo de 3 s) e atravessa escudos pela metade.' },
    active: { name: 'Anel de Fogo', desc: 'Explosão de chamas em volta de você (6 m).', cd: 12 },
  },
  {
    id: 'gravity', name: 'Canhão Gravitacional', size: 'large', mech: 'gravity', damage: 25, rate: 0.8, auto: false, speed: 30, range: 60, spread: 0, heat: 0.4, cool: 0.4, aoe: 6,
    energy: { vent: 1.8 },
    mods: { foc: 1, def: 1 },
    passive: { name: 'Singularidade', desc: 'A esfera puxa todos em 6 m para o centro antes de implodir.' },
    active: { name: 'Antigravidade', desc: 'Lança todos em 10 m para o alto por 2 s (indefesos no ar).', cd: 16 },
  },
];

export const WEAPONS = [...MELEE, ...SIDEARMS, ...LONGGUNS];

export const ACCESSORIES = [
  {
    id: 'scarf', name: 'Lenço Kage', mods: { agi: 1 }, fx: { air: 1.4 },
    passive: { name: 'Controle Aéreo', desc: '+40% de controle no ar.' },
  },
  {
    id: 'pack', name: 'Mochila de Gancho', mods: { end: 1 }, fx: { gasRegen: 1.6 },
    passive: { name: 'Tanque Extra', desc: 'Gás dos ganchos recarrega 60% mais rápido.' },
  },
  {
    id: 'pauldron', name: 'Ombreira Oni', mods: { def: 2 }, fx: {},
    active: { name: 'Escudo de Energia', desc: 'Absorve até 60 de dano por 4 s.', cd: 16 },
  },
  {
    id: 'eye', name: 'Ciber-olho', mods: { foc: 1 }, fx: { crit: 0.08 },
    passive: { name: 'Mira', desc: '+8% de crítico.' },
    active: { name: 'Visão Térmica', desc: 'Mostra todos os jogadores através das paredes por 6 s.', cd: 20 },
  },
  {
    id: 'filter', name: 'Máscara de Filtro', mods: { vit: 1 }, fx: { regen: 2 },
    passive: { name: 'Regeneração', desc: 'Recupera 2 de vida/s fora de combate.' },
  },
  {
    id: 'boots', name: 'Solas Magnéticas', mods: { agi: 1 }, fx: { wall: 1.3 },
    passive: { name: 'Aderência', desc: 'Parede e escalada 30% mais rápidas.' },
  },
  {
    id: 'shuriken', name: 'Cinto de Shuriken', mods: { str: 1 }, fx: {},
    active: { name: 'Leque de Shuriken', desc: 'Atira 5 shuriken em leque.', cd: 6 },
  },
  {
    id: 'cloak', name: 'Capa Óptica', mods: { agi: 1 }, fx: {},
    active: { name: 'Invisibilidade', desc: 'Some por 5 s; o primeiro golpe dá +50% de dano.', cd: 18 },
  },
  {
    id: 'spine', name: 'Implante de Coluna', mods: { end: 1, def: 1 }, fx: { noRoll: 1 },
    passive: { name: 'Amortecedor', desc: 'Quedas altas não forçam rolamento.' },
    active: { name: 'Dash de Choque', desc: 'Avanço de 12 m, invulnerável durante o dash.', cd: 5 },
  },
  {
    id: 'amulet', name: 'Amuleto Kitsune', mods: { vit: 1, foc: 1 }, fx: {},
    active: { name: 'Cura', desc: 'Recupera 35% da vida das peças.', cd: 50 },
  },
];

// Efeito das habilidades ativas das armas (Z) e dos acessórios (X), no mesmo formato de ability.fx
// das peças. dmg é o dano base (multiplicado por força, corpo e buffs no combate).
const ACTIVE_FX = {
  // corpo a corpo
  katana: { type: 'dash', dist: 10, dmg: 32 },
  wakizashi: { type: 'nova', radius: 3.4, dmg: 24, spin: 1 },
  nodachi: { type: 'shot', dmg: 40, speed: 34, size: 0.9, pierce: 9, range: 25, wave: 1 },
  bo: { type: 'leap', up: 15, fwd: 4, radius: 4, dmg: 22, stun: 0.7 },
  kusarigama: { type: 'grab', range: 18, dmg: 8, stun: 0.5 },
  tonfa: { type: 'nova', radius: 6, dmg: 12, stun: 1.1 },
  claws: { type: 'buff', attackSpeed: 1.5, dur: 5 },
  yari: { type: 'shot', dmg: 34, speed: 55, size: 0.3, pierce: 2, range: 30 },
  hammer: { type: 'nova', radius: 8, dmg: 30, stun: 1, lift: 7 },
  tessen: { type: 'shot', count: 3, dmg: 14, speed: 45, spread: 0.32, size: 0.45, range: 20, pierce: 2 },
  // pistolas
  pulse: { type: 'shot', dmg: 42, speed: 220, size: 0.22, pierce: 3 },
  revolver: { type: 'stream', dur: 0.6, rate: 10, dmg: 24, speed: 180, spread: 0.035 },
  vespa: { type: 'buff', noHeat: 1, dur: 4 },
  crossbow: { type: 'shot', dmg: 30, speed: 90, size: 0.18, aoe: 4 },
  needler: { type: 'zone', radius: 5, dur: 5, dps: 6, poison: 1, at: 'aim' },
  ricochet: { type: 'shot', dmg: 16, speed: 40, size: 0.35, bounces: 10, homing: 0.4, range: 120 },
  flare: { type: 'zone', radius: 5, dur: 4, dps: 10, burn: 1, at: 'aim' },
  taser: { type: 'shot', dmg: 6, speed: 90, size: 0.15, slow: 0.6, slowDur: 3, stun: 0.4 },
  disc: { type: 'zone', radius: 2.5, dur: 3, dps: 30, at: 'aim', saw: 1 },
  seeker: { type: 'shot', count: 8, dmg: 7, speed: 24, homing: 1, spread: 1.2, size: 0.18, range: 60 },
  // armas grandes
  railgun: { type: 'buff', nextShot: 2, dur: 12 },
  shotgun: { type: 'nova', radius: 9, dmg: 20, cone: 0.7, knock: 20, stun: 0.6 },
  plasma: { type: 'shot', dmg: 35, speed: 26, size: 0.3, aoe: 5, gravity: 14, fuse: 1.6 },
  rocket: { type: 'shot', count: 3, dmg: 30, speed: 30, homing: 1, aoe: 3, spread: 0.5, size: 0.25, range: 100 },
  arc: { type: 'zone', radius: 10, dur: 3, dps: 18, at: 'self', follow: 1, arc: 1 },
  minigun: { type: 'buff', noHeat: 1, root: 1, accuracy: 1, dur: 4 },
  grenade: { type: 'shot', count: 6, dmg: 18, speed: 20, aoe: 3, gravity: 18, fuse: 1.4, spread: 0.9, size: 0.2 },
  laser: { type: 'buff', prism: 1, dur: 4 },
  flamer: { type: 'nova', radius: 6, dmg: 26, burn: 1 },
  gravity: { type: 'nova', radius: 10, dmg: 10, lift: 18, stun: 2 },
  // acessórios
  pauldron: { type: 'barrier', absorb: 60, dur: 4 },
  eye: { type: 'scan', dur: 6 },
  shuriken: { type: 'shot', count: 5, dmg: 10, speed: 60, spread: 0.5, size: 0.15, range: 40 },
  cloak: { type: 'stealth', dur: 5 },
  spine: { type: 'dash', dist: 12, dmg: 0, invuln: 1 },
  amulet: { type: 'heal', pct: 0.35 },
};
for (const it of [...MELEE, ...SIDEARMS, ...LONGGUNS, ...ACCESSORIES]) if (it.active) it.active.fx = ACTIVE_FX[it.id];

export const CATALOG = { head: HEADS, armL: ARMS_L, armR: ARMS_R, legs: LEGS, melee: MELEE, sidearm: SIDEARMS, longgun: LONGGUNS, accessory: ACCESSORIES };

export function byId(list, id) {
  return list.find((x) => x.id === id) ?? list[0];
}
