// Rei da montanha: acha telhados para a colina. Gera os chunks em volta com o mesmo gerador do
// cliente (no Node ou no navegador do anfitrião, ~10 ms por chunk) e escolhe um telhado alto, com
// área livre para a zona e nada mais alto em cima dele.
import { CONFIG } from '../../config.js';
import { generateChunk } from '../../world/chunkGenerator.js';

export const HILL = {
  r: 7.5, // raio da zona (15 m de diâmetro)
  period: 90, // s até a colina mudar de lugar
  warn: 15, // s de aviso antes de mudar (feixe piscando)
  ring: [300, 700], // distância da colina seguinte
  first: [0, 260], // a primeira: perto do centro
  up: 8, // m acima do telhado que ainda contam
  down: 1.5, // m abaixo (pisando na borda)
  minTop: 60, // telhado mais baixo aceito
  cap: 280, // acima disso a altura não vale mais pontos na escolha
  tries: 8, // chunks tentados por escolha
};

// telhados de um chunk: caixas de prédio largas o bastante, sem colisor mais alto por cima
export function roofsIn(chunk, r = HILL.r) {
  const out = [];
  for (const b of chunk.buildings) {
    if (Math.min(b.hx, b.hz) < r + 1.5) continue;
    const top = b.y0 + b.h;
    if (top < HILL.minTop) continue;
    let blocked = false;
    for (const c of chunk.colliders) {
      if (c.y1 <= top + 0.5 || c.y0 > top + HILL.up) continue;
      const reach = r + Math.max(c.hx, c.hz);
      if (Math.hypot(c.x - b.x, c.z - b.z) < reach) {
        blocked = true;
        break;
      }
    }
    if (!blocked) out.push({ x: b.x, y: top, z: b.z });
  }
  return out;
}

// escolhe um telhado a uma distância [d0, d1] de (cx, cz); accept(x, z) filtra (cúpula)
export function pickRoof(seed, rng, cx, cz, [d0, d1], accept = null) {
  const S = CONFIG.chunkSize;
  let best = null;
  let bestScore = -Infinity;
  const seen = new Set();
  for (let k = 0; k < HILL.tries; k++) {
    const a = rng.next() * Math.PI * 2;
    const d = d0 + rng.next() * (d1 - d0);
    const kx = Math.floor((cx + Math.cos(a) * d) / S);
    const kz = Math.floor((cz + Math.sin(a) * d) / S);
    const key = `${kx},${kz}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const p of roofsIn(generateChunk(kx, kz, seed))) {
      const dist = Math.hypot(p.x - cx, p.z - cz);
      if (dist < d0 || dist > d1 + S * 0.5) continue;
      if (accept && !accept(p.x, p.z)) continue;
      const score = Math.min(p.y, HILL.cap) + rng.next() * 60;
      if (score > bestScore) {
        bestScore = score;
        best = { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, z: Math.round(p.z * 10) / 10, r: HILL.r };
      }
    }
    if (best && k >= 2) break; // achou em pelo menos 3 tentativas: basta
  }
  return best;
}

// dentro da zona: no raio e na altura do telhado (de pé ou pulando)
export function onHill(h, x, y, z) {
  return !!h && Math.hypot(x - h.x, z - h.z) <= h.r && y >= h.y - HILL.down && y <= h.y + HILL.up;
}
