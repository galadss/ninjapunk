import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Mesh, ShaderMaterial, Sphere, UniformsLib, UniformsUtils, Vector3 } from 'three';
import { CONFIG, LAYERS } from '../../config.js';
import { GLSL_AMBIENT, GLSL_HASH } from '../../core/shaderUtils.js';
import { GLSL_REFLECTION } from './reflection.js';

// Relevo de todos os chunks numa única BufferGeometry dividida em slots reciclados
// (1 draw call). O worker entrega posições, normais e atributos de superfície prontos.
const N = CONFIG.terrainRes + 1;
const V = N * N;

const vertexShader = /* glsl */ `
attribute vec4 aSurf; // folga até a rua, meia largura, canal, energia
attribute float aRoadS; // distância com sinal ao eixo da via (linear através do eixo)
varying vec3 vWorld;
varying vec3 vNormal;
varying vec4 vSurf;
varying float vRoadS;
#include <fog_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normal;
  vSurf = aSurf;
  vRoadS = aRoadS;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const fragmentShader = /* glsl */ `
uniform float uTime;
uniform vec3 uEnergyColor;
uniform float uScale;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec4 vSurf;
varying float vRoadS;

// linha anti-serrilhada: 1 dentro de |x - c| < w/2, com borda de 1 pixel
float lineAA(float x, float c, float w) {
  float aa = max(fwidth(x), 1e-4);
  return 1.0 - smoothstep(w * 0.5 - aa, w * 0.5 + aa, abs(x - c));
}
#include <fog_pars_fragment>
${GLSL_HASH}
${GLSL_AMBIENT}
${GLSL_REFLECTION}
void main() {
  vec2 w = vWorld.xz;
  float C = vSurf.x;
  float hw = vSurf.y;
  float ny = normalize(vNormal).y;
  float grain = vnoise(w * 3.0) * 0.5 + vnoise(w * 11.0) * 0.5;
  vec3 base;
  float wet = 0.5;
  float paint = 0.0;
  bool road = C < 0.0;
  bool isFlat = ny > 0.95;

  if (ny < 0.62) {
    // barranco (margens de canal, escondidas atrás do cais)
    vec2 pg = vec2(w.x + w.y, vWorld.y);
    float seam = step(0.05, fract(pg.x / 2.5)) * step(0.05, fract(pg.y / 1.5));
    base = vec3(0.05, 0.046, 0.056) * (0.7 + 0.3 * seam) * (0.7 + 0.5 * grain);
    base *= 0.75 + 0.25 * vnoise(vec2(pg.x * 3.0, pg.y * 0.25));
    wet = 0.08;
  } else if (road) {
    // Asfalto + sinalização paralela ao eixo da via. A distância com sinal (vRoadS) é linear
    // dentro de cada trecho, então as faixas ficam retas e contínuas; nos cruzamentos (onde dois
    // trechos se encontram e o gradiente salta) a pintura some, como num cruzamento real.
    float sd = vRoadS;
    float ad = abs(sd);
    vec2 dw = vec2(length(dFdx(w)), length(dFdy(w)));
    float grad = length(vec2(dFdx(sd), dFdy(sd))) / max(length(dw), 1e-4);
    float clean = 1.0 - smoothstep(1.25, 1.6, grad);
    clean *= 1.0 - smoothstep(hw - 0.3, hw + 0.3, ad); // nada fora da via
    base = vec3(0.014, 0.014, 0.02) * (0.7 + 0.6 * grain);
    // remendos e trilhas de pneu (escala de metros, paralelas à via)
    float lane = 3.6;
    float inLane = fract(ad / lane);
    base *= 0.85 + 0.25 * smoothstep(0.15, 0.35, abs(inLane - 0.5)) * clean;
    base *= 0.8 + 0.4 * vnoise(w * 0.35);
    float white = 0.0;
    float yellow = 0.0;
    // borda (sempre, inclusive vielas)
    white = max(white, lineAA(-C, 0.7, 0.18) * 0.8);
    if (hw > 7.0) {
      // faixa dupla amarela no eixo
      yellow = max(lineAA(ad, 0.28, 0.16), 0.0) * clean;
      // divisórias de faixa a cada 3,6 m a partir do eixo, até perto da borda
      if (hw > 11.0) {
        float k = floor(ad / lane + 0.5);
        float lines = lineAA(ad, k * lane, 0.13) * step(0.5, k) * step(ad, hw - 2.0);
        white = max(white, lines * 0.55 * clean);
      }
    }
    if (hw > 18.0) {
      // canteiro central das avenidas largas, com borda neon fraca
      float med = 1.0 - smoothstep(1.4, 1.6, ad);
      base = mix(base, vec3(0.04, 0.038, 0.045) * (0.8 + 0.4 * grain), med * clean);
      yellow = max(yellow * (1.0 - med), lineAA(ad, 1.7, 0.16) * clean);
    }
    paint = max(white, yellow);
    base = mix(base, vec3(0.1), white * (0.6 + 0.4 * grain));
    base = mix(base, vec3(0.22, 0.14, 0.03), yellow * (0.6 + 0.4 * grain));
    wet = 1.0;
  } else if (C < 2.2 * sqrt(uScale)) {
    vec2 tg = fract(w / 1.4);
    float seam = step(0.05, tg.x) * step(0.05, tg.y);
    base = vec3(0.032, 0.03, 0.038) * (0.65 + 0.35 * seam) * (0.8 + 0.4 * grain);
    if (C < 0.25) base = vec3(0.075, 0.07, 0.085);
    wet = 0.55;
  } else {
    vec2 tg = fract(w / 2.4);
    float seam = step(0.03, tg.x) * step(0.03, tg.y);
    base = vec3(0.024, 0.022, 0.03) * (0.75 + 0.25 * seam) * (0.8 + 0.4 * grain);
    wet = 0.45;
  }

  base = base * GROUND_LIFT + cityAmbient(normalize(vNormal), vWorld.y) * 0.6;

  // leito de canal / canal de energia
  float carve = max(vSurf.z, vSurf.w);
  if (carve > 0.3) {
    base = mix(base, vec3(0.01, 0.012, 0.016), smoothstep(0.3, 0.7, carve));
    if (vSurf.w > 0.3) {
      float flow = 0.6 + 0.4 * sin(w.x * 0.4 + w.y * 0.3 - uTime * 3.0);
      base += uEnergyColor * smoothstep(0.3, 0.9, vSurf.w) * 2.2 * flow * (0.7 + 0.3 * grain);
    }
  }

  float puddle = smoothstep(0.46, 0.62, fbm(w * 0.07 + 3.0));
  float refl = wet * mix(0.35, 0.9, puddle) * (1.0 - 0.4 * paint) * reflFade(vWorld.y);
  vec2 dn = vec2(vnoise(w * 1.7), vnoise(w * 1.7 + 19.1)) - 0.5;
  vec2 distortion = dn * mix(0.02, 0.004, puddle);
  float ring = 0.0;
  if (isFlat) {
    vec2 rc = w * 0.9;
    vec2 cell = floor(rc);
    vec2 fc = fract(rc) - 0.5 - (vec2(hash12(cell + 1.7), hash12(cell + 3.1)) - 0.5) * 0.4;
    float rnd = hash12(cell);
    float age = fract(uTime * (0.8 + rnd) + rnd * 7.0);
    float dist = length(fc);
    ring = exp(-pow((dist - age * 0.4) * 28.0, 2.0)) * (1.0 - age);
    distortion += (fc / max(dist, 0.001)) * ring * 0.008 * (0.3 + puddle);
  }
  vec3 r = refl > 0.001 ? sampleReflection(vWorld, distortion) : vec3(0.0);
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = 0.35 + 0.65 * pow(1.0 - clamp(V.y, 0.0, 1.0), 3.0);
  vec3 col = base + r * vec3(0.55, 0.58, 0.7) * refl * fres + ring * 0.01 * puddle;

  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}
`;

export function createTerrainPool(slotCount, reflection) {
  const geometry = new BufferGeometry();
  const pos = new BufferAttribute(new Float32Array(slotCount * V * 3), 3).setUsage(DynamicDrawUsage);
  const nor = new BufferAttribute(new Float32Array(slotCount * V * 3), 3).setUsage(DynamicDrawUsage);
  const surf = new BufferAttribute(new Float32Array(slotCount * V * 4), 4).setUsage(DynamicDrawUsage);
  const roadS = new BufferAttribute(new Float32Array(slotCount * V), 1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('position', pos);
  geometry.setAttribute('normal', nor);
  geometry.setAttribute('aSurf', surf);
  geometry.setAttribute('aRoadS', roadS);
  const R = N - 1;
  const idx = new Uint32Array(slotCount * R * R * 6);
  let k = 0;
  for (let s = 0; s < slotCount; s++) {
    const o = s * V;
    for (let j = 0; j < R; j++) {
      for (let i = 0; i < R; i++) {
        const a = o + j * N + i;
        const b = a + 1;
        const c = a + N;
        const d = c + 1;
        idx[k++] = a; idx[k++] = c; idx[k++] = b;
        idx[k++] = b; idx[k++] = c; idx[k++] = d;
      }
    }
  }
  geometry.setIndex(new BufferAttribute(idx, 1));
  geometry.boundingSphere = new Sphere(new Vector3(), 1e7);

  const material = new ShaderMaterial({
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      { uTime: { value: 0 }, uEnergyColor: { value: new Color(0.0, 0.85, 1.0) }, uScale: { value: CONFIG.streetScale } },
    ]),
    vertexShader,
    fragmentShader,
    fog: true,
  });
  // texturas/matrizes do reflexo compartilhadas por referência
  Object.assign(material.uniforms, reflection.uniforms);

  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.layers.set(LAYERS.REFLECTIVE);
  mesh.onBeforeRender = () => reflection.sync();

  const mark = (attr, slot, size) => {
    attr.addUpdateRange(slot * V * size, V * size);
    attr.needsUpdate = true;
  };
  return {
    mesh,
    material,
    fill(slot, t) {
      pos.array.set(t.positions, slot * V * 3);
      nor.array.set(t.normals, slot * V * 3);
      surf.array.set(t.surf, slot * V * 4);
      roadS.array.set(t.road, slot * V);
      mark(pos, slot, 3);
      mark(nor, slot, 3);
      mark(surf, slot, 4);
      mark(roadS, slot, 1);
    },
    clear(slot) {
      pos.array.fill(0, slot * V * 3, (slot + 1) * V * 3);
      mark(pos, slot, 3);
    },
    update(t) {
      material.uniforms.uTime.value = t;
    },
  };
}
