// Gerador determinístico de nomes de cidades.
const A = ['Neo', 'Kai', 'Shin', 'Vel', 'Ora', 'Zan', 'Kuro', 'Mira', 'Tetsu', 'Sol', 'Hex', 'Nami', 'Rho', 'Lux', 'Yami', 'Cor', 'Ishi', 'Taka', 'Vox', 'Umbra', 'Aka', 'Ryu', 'Zeta', 'Nova'];
const B = ['', 'ka', 'ro', 'ven', 'mai', 'tor', 'shi', 'len', 'dra', 'zu', 'na', 'gai'];
const C = ['polis', ' City', '-ku', 'grad', 'hama', ' Port', 'ton', ' Zona', ' Prime', '-machi', ' Delta', ' Heights'];

export function cityName(rng) {
  const a = rng.pick(A);
  const b = rng.pick(B);
  const c = rng.pick(C);
  return a + b + c;
}
