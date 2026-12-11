import { BoxGeometry, Quaternion, ShaderMaterial, UniformsLib, UniformsUtils, Vector3 } from 'three';
import { SlotInstancedMesh } from '../../core/slotInstancedMesh.js';
import { GLSL_AMBIENT, GLSL_HASH } from '../../core/shaderUtils.js';

// Todos os blocos de prédios (bases, recuos, empilhados da favela, fundações) são instâncias
// de uma única caixa rotacionável -> 1 draw call. Janelas procedurais alinhadas às bordas
// de cada bloco, calculadas no espaço local da instância.

const vertexShader = /* glsl */ `
attribute vec4 aInfo; // seed, temJanelas, fração acesa, estilo
attribute vec3 aTint; // cor base da parede
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vNormalL;
varying vec3 vNormalW;
varying vec3 vSize;
varying vec4 vInfo;
varying vec3 vTint;
#include <fog_pars_vertex>
void main() {
  vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  vSize = size;
  vLocal = position * size;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormalL = normal;
  vNormalW = normalize(mat3(instanceMatrix) * normal);
  vInfo = aInfo;
  vTint = aTint;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const fragmentShader = /* glsl */ `
uniform float uTime;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vNormalL;
varying vec3 vNormalW;
varying vec3 vSize;
varying vec4 vInfo;
varying vec3 vTint;
#include <fog_pars_fragment>
${GLSL_HASH}
${GLSL_AMBIENT}
void main() {
  vec3 n = vNormalL;
  float seed = vInfo.x * 97.0;
  float lit = vInfo.z;
  float style = vInfo.w;
  vec3 amb = cityAmbient(vNormalW, vWorld.y);
  vec3 wall = vTint * WALL_LIFT + amb;
  vec3 spill = mix(vec3(1.0, 0.1, 0.75), vec3(0.0, 0.8, 1.0), step(0.5, fract(seed * 1.37)));
  float yLocal = vLocal.y;
  // luz dos letreiros da rua subindo pela fachada
  vec3 col = wall + spill * 0.06 * exp(-max(yLocal, 0.0) * 0.06);

  if (abs(n.y) > 0.5) {
    col = wall * 0.7 + vec3(0.004, 0.004, 0.008);
    // borda do telhado levemente mais clara (leitura de plataforma)
    vec2 e = vSize.xz * 0.5 - abs(vLocal.xz);
    col += vec3(0.02) * (1.0 - smoothstep(0.0, 0.35, min(e.x, e.y)));
  } else if (vInfo.y > 0.5) {
    bool sideX = abs(n.x) > 0.5;
    float faceW = sideX ? vSize.z : vSize.x;
    float u = (sideX ? vLocal.z : vLocal.x) + faceW * 0.5;
    float cols = max(1.0, floor(faceW / mix(1.6, 3.2, style)));
    float cw = faceW / cols;
    float ch = mix(2.9, 3.8, fract(style * 7.0));
    vec2 g = vec2(u / cw, vWorld.y / ch);
    vec2 cell = floor(g);
    vec2 f = fract(g);
    float faceId = n.x * 3.0 + n.z * 7.0;
    float r = hash12(cell + vec2(seed, faceId * 13.1));
    float isWin = step(0.15, f.x) * step(f.x, 0.85) * step(0.24, f.y) * step(f.y, 0.78);
    float on = step(r, lit);
    float tint = hash12(cell.yx + seed * 3.1 + faceId);
    vec3 warm = vec3(1.0, 0.68, 0.38);
    vec3 cool = vec3(0.5, 0.72, 1.0);
    vec3 neonish = mix(vec3(0.1, 0.9, 1.0), vec3(1.0, 0.25, 0.85), step(0.5, fract(tint * 9.0)));
    vec3 lc = tint < 0.55 ? warm : (tint < 0.9 ? cool : neonish);
    float inten = 0.16 + 0.4 * hash12(cell * 1.7 + seed);
    inten *= 1.0 - 0.5 * step(0.985, hash12(cell + 7.7)) * step(0.5, fract(uTime * 3.0 + r * 10.0));
    vec3 glass = vec3(0.01, 0.014, 0.026) + spill * 0.015 * f.y;
    vec3 winCol = mix(glass, lc * inten * (0.75 + 0.25 * f.y), on);
    vec3 detailed = mix(col, winCol, isWin);
    detailed *= 0.82 + 0.18 * step(0.07, f.y);
    float aa = clamp(length(fwidth(g)) * 1.5 - 0.35, 0.0, 1.0);
    vec3 avg = mix(col, lc * inten, lit * 0.45);
    col = mix(detailed, avg, aa);
  } else {
    // concreto/metal sem janelas: painéis e sujeira
    vec2 pg = vec2((abs(n.x) > 0.5 ? vLocal.z : vLocal.x), vWorld.y);
    float seam = step(0.04, fract(pg.x / 3.0)) * step(0.04, fract(pg.y / 2.0));
    col *= 0.8 + 0.2 * seam;
    col *= 0.85 + 0.3 * vnoise(pg * 0.7 + seed);
  }
  vec3 nw = vNormalW;
  col *= 0.8 + 0.2 * (nw.x * 0.5 + 0.5) - 0.08 * abs(nw.z);

  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}
`;

const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _up = new Vector3(0, 1, 0);

export function createBuildings(slotCount, perSlot) {
  const geometry = new BoxGeometry(1, 1, 1);
  geometry.translate(0, 0.5, 0);
  const material = new ShaderMaterial({
    uniforms: UniformsUtils.merge([UniformsLib.fog, { uTime: { value: 0 } }]),
    vertexShader,
    fragmentShader,
    fog: true,
  });
  const pool = new SlotInstancedMesh(geometry, material, slotCount, perSlot, { aInfo: 4, aTint: 3 });
  return {
    mesh: pool.mesh,
    material,
    fill(slot, items) {
      return pool.fillSlot(slot, items, (b, m, idx, attrs) => {
        _q.setFromAxisAngle(_up, b.ang);
        m.compose(_p.set(b.x, b.y0, b.z), _q, _s.set(b.hx * 2, b.h, b.hz * 2));
        attrs.aInfo.array.set(b.info, idx * 4);
        attrs.aTint.array.set(b.tint, idx * 3);
      });
    },
    clear(slot) {
      pool.clearSlot(slot);
    },
    update(t) {
      material.uniforms.uTime.value = t;
    },
  };
}
