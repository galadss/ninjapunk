import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, LineSegments, ShaderMaterial, Sphere, Vector2, Vector3 } from 'three';
import { CONFIG, LAYERS } from '../config.js';

// Chuva leve: segmentos de linha animados 100% na GPU. As gotas "dão a volta"
// numa caixa centrada na câmera, então nunca precisam ser recriadas.
export function createRain(fogDensity) {
  const { count, area, height, speed, length } = CONFIG.rain;
  const pos = new Float32Array(count * 2 * 3);
  const end = new Float32Array(count * 2);
  const rnd = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = Math.random() * area;
    const y = Math.random() * height;
    const z = Math.random() * area;
    const r = Math.random();
    for (let k = 0; k < 2; k++) {
      const v = i * 2 + k;
      pos.set([x, y, z], v * 3);
      end[v] = k;
      rnd[v] = r;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(pos, 3));
  geometry.setAttribute('aEnd', new BufferAttribute(end, 1));
  geometry.setAttribute('aRand', new BufferAttribute(rnd, 1));
  geometry.boundingSphere = new Sphere(new Vector3(), 1e6);

  const material = new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCam: { value: new Vector3() },
      uArea: { value: area },
      uHeight: { value: height },
      uSpeed: { value: speed },
      uLen: { value: length },
      uWind: { value: new Vector2(0.18, 0.06) },
      uColor: { value: new Color(0.55, 0.68, 0.95) },
      uFogDensity: { value: fogDensity },
    },
    vertexShader: /* glsl */ `
      attribute float aEnd;
      attribute float aRand;
      uniform float uTime, uArea, uHeight, uSpeed, uLen;
      uniform vec3 uCam;
      uniform vec2 uWind;
      varying float vAlpha;
      varying float vDepth;
      void main() {
        float speed = uSpeed * (0.8 + 0.4 * aRand);
        vec3 dir = normalize(vec3(uWind.x, -1.0, uWind.y));
        vec3 raw = position + dir * uTime * speed;
        vec3 w;
        w.x = uCam.x + mod(raw.x - uCam.x, uArea) - uArea * 0.5;
        w.z = uCam.z + mod(raw.z - uCam.z, uArea) - uArea * 0.5;
        w.y = uCam.y + mod(raw.y - uCam.y, uHeight) - uHeight * 0.5;
        w -= dir * uLen * (1.0 + aRand) * (1.0 - aEnd);
        float edge = smoothstep(uArea * 0.5, uArea * 0.3, length(w.xz - uCam.xz));
        vAlpha = aEnd * edge;
        vec4 mv = viewMatrix * vec4(w, 1.0);
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uFogDensity;
      varying float vAlpha;
      varying float vDepth;
      void main() {
        float fog = exp(-uFogDensity * uFogDensity * vDepth * vDepth);
        gl_FragColor = vec4(uColor * vAlpha * 0.45 * fog, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });

  const lines = new LineSegments(geometry, material);
  lines.frustumCulled = false;
  lines.layers.set(LAYERS.RAIN); // não aparece no reflexo da rua
  lines.renderOrder = 10;

  return {
    mesh: lines,
    update(t, camPos) {
      material.uniforms.uTime.value = t;
      material.uniforms.uCam.value.copy(camPos);
    },
  };
}
