import { Matrix4, MeshBasicMaterial, PlaneGeometry } from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { CONFIG, LAYERS } from '../../config.js';

// Reflexo planar compartilhado. O plano acompanha a altura do chão sob o jogador (o relevo
// é suave e em platôs, então perto do jogador o reflexo é correto); ao se afastar do plano,
// as superfícies diminuem o reflexo (reflFade). Só a camada WORLD é refletida; terreno e água
// (camada REFLECTIVE) leem a textura e nunca são desenhados nela (evita feedback loop).
export function createReflection(renderer, camera) {
  const size = reflectionSize(renderer);
  const reflector = new Reflector(new PlaneGeometry(1, 1), {
    textureWidth: size.w,
    textureHeight: size.h,
    multisample: 0,
    clipBias: 0.003,
  });
  const textureMatrix = reflector.material.uniforms.textureMatrix.value;
  reflector.material.dispose();
  reflector.material = new MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false });
  reflector.rotation.x = -Math.PI / 2;
  reflector.frustumCulled = false;
  reflector.renderOrder = -1000; // desenhado primeiro: atualiza a textura antes do terreno
  reflector.getReflectionCamera(camera).layers.set(LAYERS.WORLD);
  const off = CONFIG.reflectionScale <= 0; // preset do celular: sem segunda renderização da cena
  reflector.visible = !off;

  const inv = new Matrix4();
  const uniforms = {
    tReflection: { value: reflector.getRenderTarget().texture },
    uReflMatrix: { value: new Matrix4() },
    uReflPlaneY: { value: 0 },
  };
  let planeY = null;

  return {
    mesh: reflector,
    uniforms,
    update(px, groundY, pz, dt) {
      planeY = planeY === null ? groundY : planeY + (groundY - planeY) * Math.min(1, dt * 3);
      reflector.position.set(px, planeY, pz);
      uniforms.uReflPlaneY.value = off ? -1e6 : planeY; // longe do plano: reflFade zera o reflexo
    },
    // chamado no onBeforeRender das superfícies (depois do reflector já ter renderizado)
    sync() {
      inv.copy(reflector.matrixWorld).invert();
      uniforms.uReflMatrix.value.multiplyMatrices(textureMatrix, inv);
    },
    resize() {
      const s = reflectionSize(renderer);
      reflector.getRenderTarget().setSize(s.w, s.h);
    },
  };
}

function reflectionSize(renderer) {
  const pr = renderer.getPixelRatio();
  const s = CONFIG.reflectionScale;
  return {
    w: Math.max(256, Math.floor(window.innerWidth * pr * s)),
    h: Math.max(256, Math.floor(window.innerHeight * pr * s)),
  };
}

export const GLSL_REFLECTION = /* glsl */ `
uniform sampler2D tReflection;
uniform mat4 uReflMatrix;
uniform float uReflPlaneY;
vec3 sampleReflection(vec3 wp, vec2 distortion) {
  vec4 uv = uReflMatrix * vec4(wp.x, uReflPlaneY, wp.z, 1.0);
  uv.xy += distortion * uv.w;
  return texture2DProj(tReflection, uv).rgb;
}
float reflFade(float y) { return 1.0 - smoothstep(1.2, 4.5, abs(y - uReflPlaneY)); }
`;
