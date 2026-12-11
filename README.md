# NinjaPunk · mapa infinito de cidades cyberpunk

Three.js + Vite (JavaScript puro). Um mapa infinito dividido em cidades vizinhas distintas, com relevo urbano suave e parkour.

## Rodar

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # gera dist/
npm run check        # (com o dev rodando) Chrome headless anda, pula, teleporta e falha se houver erro no console
npm run check:seed   # determinismo da pipeline, capacidade dos slots e tempo de geração
npm run check:physics # mundo sintético: rampas, wall-run, saltos, slide, rolamento, planar, agarrar, escalada, pêndulo (energia e impulso), ganchos e gás, e a animação (pé no alvo, sem escorregar, juntas no limite)
npm run check:scale  # mundo real gerado: corrida ninja nas avenidas, saltos atravessando ruas, alcance dos cabos, escalada de torre e 300 quedas aleatórias
npm run check:anim   # biomecânica: braço oposto à perna, tórax contra a pelve, cabeça estável, joelho por velocidade, centro de massa, pouso
npm run poses        # (com o dev rodando) folha de poses em screenshots/poses.png
npm run ciclos       # quadros dos ciclos (caminhada, trote, sprint, ninja, pulos) em boneco de palito: screenshots/ciclos-palito.png
```

`?seed=qualquercoisa` na URL gera outro mundo. A mesma seed gera sempre o mesmo mundo.

**Controles:** WASD move · Shift liga/desliga a corrida ninja (bem mais rápida, gasta stamina; vale também na escalada e no wall-run) · Espaço pula (no ar: salto duplo) · Ctrl correndo = slide (mantém o embalo, acelera na descida) · Ctrl + Espaço = bullet jump na direção da câmera · Ctrl no ar = planar (encostado numa parede: agarrar por 1 s) · pular em direção a uma parede segurando W gruda nela e corre sem limite de tempo, com WASD igual ao chão (relativo à câmera; sem input fica parado grudado; no topo sobe para o telhado) · F = escalada livre na parede (WASD relativo à câmera: olhando para a parede W sobe, A/D vão de lado, S desce; agarrado com Ctrl, WASD também solta para andar) · E (segurar) = linha de balanço (soltar no ponto baixo dá impulso) · com o mouse travado, botão esquerdo/direito = ganchos, Espaço com gancho = gás · Espaço salta da parede · queda de alto correndo vira rolamento · scroll = zoom · H esconde o HUD.

## Pipeline determinística em camadas

| Camada | Arquivo | O que faz |
|---|---|---|
| 0. PRNG | `core/prng.js` | Mulberry32 semeado por `worldSeed + hash(cx, cz) + salt`, um fluxo por camada |
| 1. Ruído | `core/noise.js` | Simplex 2D semeado + fBm |
| 2. Atlas | `world/atlas/worldAtlas.js` | Voronoi/Worley com domain warping: cada célula é uma cidade com nome, arquétipo, paleta neon e regras; `borderDist`/`borderFactor` até a vizinha |
| 3. Ruas | `world/roads/roadNetwork.js` | Campos de distância globais por arquétipo (detalhes abaixo) |
| 4. Relevo | `world/terrain/world.js` + `lots/lotPlanner.js` | `getGroundHeight(x, z)`: colinas suaves de fBm (95% do terreno abaixo de ~10° de inclinação), vales rasos com canais. Os patamares viram geometria: cada lote assenta num pódio em degraus absolutos de 3 m (distritos elevados, terraços concêntricos na cidadela) com muro de contenção vertical, filete de neon e escadaria na frente. Canais têm cais verticais |
| 5. Lotes | `world/lots/lotPlanner.js` | Poisson Disk → OBB orientada pela rua (gradiente do campo de distância) com recuo de calçada → subdivisão BSP com becos |
| 6. Prédios | `world/lots/buildingKits.js` | Kits por arquétipo, fundação até o ponto mais baixo do terreno, Poisson nos telhados e praças, saliências escaláveis |
| 7. Aéreo | `world/aerial/wfc.js` | WFC leve: passarela, rampa, outdoor escalável, plataformas intermediárias, tubulação. Restrições de grau por prédio e sem cruzamentos |
| 8. Fronteiras | `world/border/borderStructures.js` | Autoestrada elevada com pilares, canal de energia com pontes ou muralha com portões |

### Arquétipos de cidade

- **Metrópole Comercial:** três famílias de avenidas não ortogonais, curvadas por um campo vetorial suave. Formam quarteirões trapezoidais e triangulares, com torres com recuos e praças.
- **Megafavela Cibernética:** vielas de Voronoi pequeno e ruas sinuosas. Blocos empilhados em balanço e muitas passarelas.
- **Cidadela Radial:** anéis concêntricos e radiais em volta de um núcleo elevado, com torre central e anéis suspensos.
- **Complexo Industrial:** estradas em árvore (cada nó liga ao vizinho de maior potencial, no estilo MST) com ramais. Galpões, chaminés, pátios de contêineres e tubulações aéreas.

### Escala urbana
- `WORLD_SCALE` em `src/config.js` (padrão 5) multiplica o traçado: espaçamento e largura das ruas, quarteirões, lotes, becos, alturas, tamanho das cidades, fronteiras, anéis da cidadela e canais. Ruas ficam com 30 a 75 m e torres da metrópole passam de 500 m, combinando com as velocidades do ninja.
- O que é de escala humana continua em metros: escadas, saliências de escalada, janelas, corrimãos, contêineres e letreiros de loja. Antenas, caixas d'água e faixas neon de telhado crescem só √S para continuarem visíveis.
- Chunks de 256 m com terreno de 48 segmentos, neblina mais rala e plano distante maior: ~800 m de visão com os mesmos 49 chunks.
- A pintura das ruas usa a distância com sinal até o eixo da via (`road.s`, linear através do eixo), então as faixas ficam paralelas à rua e não dependem da malha. Nos cruzamentos (onde o gradiente salta) a pintura some.

### Desempenho
- Toda a geração roda num **Web Worker** (`world/chunkWorker.js`). A thread principal só copia arrays prontos para a GPU, com até 2 chunks por frame.
- **Slots reciclados:** cada um dos 49 chunks ativos tem uma faixa fixa em cada pool: terreno (uma BufferGeometry só), prédios, caixas, cilindros e neons. São 5 draw calls para o mundo inteiro, mais o reflexo.
- O reflexo planar fica na altura do chão sob o jogador e é renderizado em meia resolução, só com a camada do mundo.
- A resolução cai sozinha se o FPS ficar abaixo de 50.

### Colisão
`player/physics.js`: OBBs rotacionadas por chunk (paredes e telhados), rampas inclinadas e o relevo global. Muros de contenção servem de parede para wall-run e escalada.

### Esqueleto e animação
`player/rig.js`: ~20 juntas (pelve, 3 vértebras, pescoço, cabeça, clavículas, ombros, cotovelos, punhos, quadris, joelhos, tornozelos) com segmentos low-poly feitos em código e limites anatômicos por junta (joelho e cotovelo só dobram para um lado, quadril e coluna em faixas reais). `player/gait.js` guarda as curvas de referência do estudo de biomecânica (quadril, joelho, tornozelo e rolagem do pé por fase, para caminhada, trote e sprint; pelve, tórax e braços), misturadas pela velocidade. A forma do movimento é humana; a velocidade é sobre-humana: até ~9 m/s o ciclo segue o humano, depois a cadência sobe até ~6 passos/s e o resto vira passadas mais longas com mais voo. `player/animator.js` empilha camadas:
1. orientação da raiz por modo (chão, parede, escalada, balanço, ganchos) e giros no pivô (mortal, rolamento, saca-rolha do bullet jump);
2. pose por modo com crossfade; no chão e na parede, pelve em três eixos (rotação, queda do lado do balanço, anteversão) e deslocamento lateral, tórax girando contra a pelve, braços em oposição às pernas (no extremo quando o pé oposto pousa), cabeça estável;
3. passada guiada pela distância: o pé de apoio fica cravado no mundo e rola calcanhar -> planta -> dedos (junta dos dedos própria); o pé em balanço segue a trajetória das curvas (calcanhar sobe atrás, joelho lidera, perna "pateia" para trás antes do pouso), corrigida para chegar no ponto previsto de pouso;
4. IK de duas juntas (`player/ik.js`) nos pés e nas mãos (linha, alças dos ganchos, parede, chão no slide);
5. altura da pelve: alta no apoio médio andando, baixa correndo; voo com decolagem em extensão tripla, subida, ápice e queda pela velocidade vertical, pulo correndo com joelho livre alto, pernas que "pedalam" em voos longos e pouso que absorve com a pelve; inclinação por aceleração, curva e ladeira; limites anatômicos aplicados por último;
6. cachecol em verlet, cabos e partículas (gás, faíscas do slide).

### Cabos
`player/cables.js`: linha de balanço com âncora automática (raios para cima e à frente, pontuação por altura, direção e distância), pêndulo por restrição de distância nos subpassos de 120 Hz, bombeio pelo input e impulso ao soltar. Ganchos duplos pela mira da câmera, cabo sempre tenso recolhendo a 9 m/s, órbita com A/D e gás (Espaço) com tanque que recarrega. A câmera abre o FOV e se afasta com a velocidade e inclina de leve no balanço.

### Super-humano
Os valores de `config.js` superam o melhor do reino animal em cada atributo (velocidades humanas só no *jeito* de mover):
| atributo | ninja | recorde animal |
|---|---|---|
| corrida (Shift, modo ninja) | 42 m/s = 151 km/h | guepardo ~120 km/h |
| corrida normal | 16 m/s = 58 km/h | cavalo ~70 km/h só em arrancada |
| pulo parado | ~7.3 m (+4.9 m no salto duplo) | puma ~5.5 m |
| salto correndo | ~60 m | leopardo-das-neves ~15 m |
| escalada | 8 m/s (ninja 19 m/s) | lagartixa ~1 m/s |
| nos cabos | até 70 m/s = 252 km/h | só o falcão-peregrino em mergulho passa disso |
Em alta velocidade a física usa mais subpassos (no máximo 15 cm cada) para não atravessar paredes finas.

### Movimento
`player/player.js`: a inclinação vem da normal do relevo. Subida desacelera, descida acelera um pouco, e acima de 40° o personagem é barrado e escorrega (verificado em cada subpasso de 120 Hz). No wall-run o modelo gira com os pés na parede: o 'cima' do corpo vira a normal da parede. De frente sobe na vertical e faz mantle na borda; em ângulo corre ao longo da parede com gravidade reduzida.

## Online, Vercel e app Windows

- Site: https://ninjapunk2.vercel.app (Vercel publica cada commit na `main`).
- As partidas rodam no PC de quem cria a sala (o mesmo GameServer de `server/room.js`, dentro da página). O Vercel só faz o lobby (`api/lobby.js`): lista as salas, troca a sinalização WebRTC e faz a ponte quando a conexão direta não passa. Se o anfitrião sair, o jogador que está há mais tempo na sala assume e a partida continua com placar e relógio. Código: `src/net/p2p.js`, `server/lobby.js`.
- Com `REDIS_URL` (Upstash, pelo Marketplace do Vercel) as instâncias do lobby conversam entre si; sem ele tudo fica na memória de uma instância.
- URL: `?p2p=relay` força a ponte, `?p2p=direct` nunca usa a ponte, `?lobby=wss://...` escolhe o lobby.
- Servidor local: `npm run server` (porta 8787, serve `dist/`, o lobby em `/api/lobby` e o servidor antigo em `/api/ws`).
- App Windows: `npm run app` abre no Electron; `npm run dist:win` gera o instalador. O GitHub Actions gera o instalador a cada commit na Release `latest`.

## Áudio e onomatopeias

Todo som do jogo é sintetizado na hora com a Web Audio API (nenhum arquivo de áudio): `src/audio/`.

- `bus.js`: barramento de eventos. O jogo avisa (`sfx.emit('fire', …)`, `'step'`, `'land'`, `'hit'`, `'ability'`, `'explode'`…) e quem quiser escuta.
- `engine.js`: contexto, barramentos no modelo IEZA (música, vozes, efeitos → mundo/interface/ambiente), compressor, reverberação por arquétipo, 3D (HRTF nas 8 fontes mais importantes), limite de vozes e ducking.
- `synth.js`: receitas de cada som (passos por corpo e superfície, gancho, wall-run, 20 armas, 8 tipos de arma branca, parry, peça quebrando, 21 tipos de habilidade, interface, vozes de robô sem palavras).
- `ambience.js`: chuva, vento pela velocidade e altura, fundo, sinais e marco sonoro de cada arquétipo.
- `music.js`: trilha adaptativa procedural (132 BPM, Ré menor, motivo "Kage"): explorar, movimento rápido, combate, perigo, morto; um dialeto por arquétipo.
- `gameAudio.js`: liga tudo ao jogo (ouvinte entre câmera e personagem, laços de minigun/laser/chamas/railgun, estados da trilha).
- `src/ui/onomato.js`: onomatopeias estilo mangá (katakana + português) e setas na borda para sons fora de vista.

Opções > Áudio tem volumes, faixa dinâmica e a parte de acessibilidade (onomatopeias, indicador visual de som, mono, agudos suaves, zumbido de explosão). Teste: `npm run check:audio` (com o servidor de dev ligado).
