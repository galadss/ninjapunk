import { CONFIG } from '../config.js';

// Trechos GLSL compartilhados.
export const GLSL_HASH = /* glsl */ `
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * vnoise(p); p *= 2.03; a *= 0.5; } return v; }
`;

// Luz ambiente da cidade à noite: céu poluído em cima, rebatimento quente embaixo, um pouco
// mais forte no alto (onde o brilho do céu alcança). Sem custo de luzes reais.
const L = CONFIG.lighting;
const v3 = (a, k) => `vec3(${a.map((x) => (x * k).toFixed(5)).join(', ')})`;
export const GLSL_AMBIENT = /* glsl */ `
vec3 cityAmbient(vec3 nW, float y) {
  float up = clamp(nW.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 a = mix(${v3(L.ambGround, L.ambient)}, ${v3(L.ambSky, L.ambient)}, up);
  return a * (1.0 + 0.5 * smoothstep(0.0, 300.0, y));
}
const float WALL_LIFT = ${L.wallLift.toFixed(3)};
const float GROUND_LIFT = ${L.groundLift.toFixed(3)};
`;
