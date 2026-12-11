// PRNG determinístico Mulberry32 + hashes inteiros.
// Toda decisão procedural usa mulberry32(worldSeed + hash(cx, cz) + salt): o mesmo chunk
// gera exatamente o mesmo layout em qualquer cliente ou sessão.

export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function hash2(x, z) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function hash3(a, b, c) {
  return hash2(hash2(a, b), c);
}

// float em [0,1) a partir de inteiros
export function hashFloat(a, b, c = 0) {
  return hash3(a, b, c) / 4294967296;
}

export function mulberry32(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (a, b) => a + (b - a) * next(),
    int: (a, b) => a + Math.floor(next() * (b - a + 1)),
    chance: (p) => next() < p,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    weighted(items, weights) {
      let total = 0;
      for (const w of weights) total += w;
      let r = next() * total;
      for (let i = 0; i < items.length; i++) {
        r -= weights[i];
        if (r <= 0) return items[i];
      }
      return items[items.length - 1];
    },
  };
}

// RNG de um chunk (salt separa fluxos independentes: lotes, neons, aéreo...)
export function chunkRng(worldSeed, cx, cz, salt = 0) {
  return mulberry32((worldSeed + hash3(cx, cz, salt)) >>> 0);
}
