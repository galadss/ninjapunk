import { DoubleSide, Euler, PlaneGeometry, Quaternion, ShaderMaterial, UniformsLib, UniformsUtils, Vector3 } from 'three';
import { CONFIG } from '../../config.js';
import { SlotInstancedMesh } from '../../core/slotInstancedMesh.js';
import { GLSL_HASH } from '../../core/shaderUtils.js';

// Letreiros neon (ciano / magenta / âmbar) em HDR: cor > 1.0 para alimentar o bloom.
// kind 0 = tubo, 1 = painel com glifos procedurais, 2 = farol piscante.

const vertexShader = /* glsl */ `
attribute vec3 aColor;
attribute vec4 aParams; // kind, fase, flicker, seed do glifo
varying vec2 vUv;
varying vec2 vSize;
varying vec3 vColor;
varying vec4 vParams;
#include <fog_pars_vertex>
void main() {
  vSize = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
  vUv = uv;
  vColor = aColor;
  vParams = aParams;
  vec4 mvPosition = viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const fragmentShader = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
varying vec2 vUv;
varying vec2 vSize;
varying vec3 vColor;
varying vec4 vParams;
#include <fog_pars_fragment>
${GLSL_HASH}
void main() {
  float kind = vParams.x;
  float phase = vParams.y;
  float flick = vParams.z;
  float t = uTime;

  float flicker = 0.93 + 0.07 * sin(t * 3.0 + phase * 6.283);
  if (hash11(floor(t * 10.0 + phase * 91.0)) < flick * 0.22) flicker *= 0.1 + 0.3 * hash11(floor(t * 37.0) + phase);

  vec3 c = vColor * uIntensity;
  vec3 col;
  if (kind < 0.5) {
    float across = vSize.x < vSize.y ? vUv.x : vUv.y;
    float core = 1.0 - abs(across - 0.5) * 2.0;
    col = c * (0.6 + 0.5 * core) + vec3(core * core * 0.5);
  } else if (kind < 1.5) {
    vec2 p = vUv * vSize;
    float b = 0.12;
    float edge = clamp(step(p.x, b) + step(vSize.x - b, p.x) + step(p.y, b) + step(vSize.y - b, p.y), 0.0, 1.0);
    bool vertical = vSize.y > vSize.x;
    float shortS = vertical ? vSize.x : vSize.y;
    float longS = vertical ? vSize.y : vSize.x;
    float along = vertical ? (vSize.y - p.y) : p.x;
    float across = vertical ? p.x : p.y;
    float cell = shortS * 0.8;
    float margin = (shortS - cell) * 0.5;
    float nCells = max(1.0, floor((longS - 2.0 * margin) / cell));
    float startA = (longS - nCells * cell) * 0.5;
    float ca = (along - startA) / cell;
    float ci = floor(ca);
    vec2 q = (vec2(fract(ca), (across - margin) / cell) - 0.12) / 0.76;
    float glyph = 0.0;
    if (ci >= 0.0 && ci < nCells && q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
      vec2 px = floor(q * 5.0);
      // espelha metade do glifo: parece mais com um caractere
      vec2 pm = vec2(min(px.x, 4.0 - px.x), px.y);
      glyph = step(0.5, hash12(pm + vec2(ci * 7.0, vParams.w * 131.0)));
    }
    // texto "rolando" em alguns letreiros
    float scan = 0.85 + 0.15 * sin(along * 2.0 - t * 4.0 + phase * 10.0);
    col = vColor * 0.05 + vec3(0.008);
    col = mix(col, c * 0.8, edge);
    col = mix(col, (c + 0.3) * scan, glyph);
  } else {
    float blink = step(0.55, fract(t * 0.7 + phase));
    col = c * (0.1 + 1.8 * blink);
  }
  gl_FragColor = vec4(col * flicker, 1.0);
  #include <fog_fragment>
}
`;

const _e = new Euler(0, 0, 0, 'YXZ');
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();

export function createNeonSigns(slotCount, perSlot) {
  const geometry = new PlaneGeometry(1, 1);
  const material = new ShaderMaterial({
    uniforms: UniformsUtils.merge([UniformsLib.fog, { uTime: { value: 0 }, uIntensity: { value: CONFIG.neonIntensity } }]),
    vertexShader,
    fragmentShader,
    side: DoubleSide,
    fog: true,
  });
  const pool = new SlotInstancedMesh(geometry, material, slotCount, perSlot, { aColor: 3, aParams: 4 });

  return {
    mesh: pool.mesh,
    material,
    fill(slot, items) {
      return pool.fillSlot(slot, items, (s, m, idx, attrs) => {
        _e.set(s.rotX || 0, s.rotY || 0, 0, 'YXZ');
        _q.setFromEuler(_e);
        m.compose(_p.set(s.x, s.y, s.z), _q, _s.set(s.w, s.h, 1));
        attrs.aColor.array.set(s.color, idx * 3);
        const pa = attrs.aParams.array;
        pa[idx * 4] = s.kind;
        pa[idx * 4 + 1] = s.phase;
        pa[idx * 4 + 2] = s.flicker;
        pa[idx * 4 + 3] = s.glyph;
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
