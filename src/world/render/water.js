import { Mesh, PlaneGeometry, ShaderMaterial, UniformsLib, UniformsUtils } from 'three';
import { CONFIG, LAYERS } from '../../config.js';
import { GLSL_HASH } from '../../core/shaderUtils.js';
import { GLSL_REFLECTION } from './reflection.js';

// Água dos canais: plano no nível do mar que segue o jogador; o relevo escavado define onde aparece.
export function createWater(reflection) {
  const material = new ShaderMaterial({
    uniforms: UniformsUtils.merge([UniformsLib.fog, { uTime: { value: 0 } }]),
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      ${GLSL_HASH}
      ${GLSL_REFLECTION}
      void main() {
        vec2 w = vWorld.xz;
        vec2 d = vec2(vnoise(w * 0.6 + uTime * 0.4), vnoise(w * 0.6 - uTime * 0.3 + 7.0)) - 0.5;
        vec3 r = sampleReflection(vWorld, d * 0.03) * reflFade(vWorld.y);
        vec3 V = normalize(cameraPosition - vWorld);
        float fres = 0.25 + 0.75 * pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
        vec3 col = vec3(0.004, 0.01, 0.016) + r * 0.8 * fres;
        col += vec3(0.01, 0.02, 0.03) * vnoise(w * 2.0 + uTime);
        gl_FragColor = vec4(col, 0.82);
        #include <fog_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    fog: true,
  });
  Object.assign(material.uniforms, reflection.uniforms);
  const mesh = new Mesh(new PlaneGeometry(700, 700), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.layers.set(LAYERS.REFLECTIVE);
  mesh.frustumCulled = false;
  mesh.onBeforeRender = () => reflection.sync();
  return {
    mesh,
    update(px, pz, t) {
      mesh.position.set(Math.round(px / 8) * 8, CONFIG.waterY, Math.round(pz / 8) * 8);
      material.uniforms.uTime.value = t;
    },
  };
}
