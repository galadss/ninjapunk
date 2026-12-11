import { HalfFloatType, Vector2, WebGLRenderTarget } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { CONFIG } from '../config.js';

// RenderPass (MSAA, HDR) -> UnrealBloomPass sutil (só o que passa do threshold: neons) -> OutputPass (tone mapping + sRGB)
export function createPostProcessing(renderer, scene, camera) {
  const size = renderer.getDrawingBufferSize(new Vector2());
  const target = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, samples: CONFIG.msaa });
  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(window.innerWidth, window.innerHeight);

  composer.addPass(new RenderPass(scene, camera));
  const { strength, radius, threshold } = CONFIG.bloom;
  const bloom = new UnrealBloomPass(new Vector2(window.innerWidth, window.innerHeight), strength, radius, threshold);
  if (CONFIG.bloomScale !== 1) {
    // bloom em resolução menor (preset do celular): o composer passa o tamanho cheio
    const setSize = bloom.setSize.bind(bloom);
    bloom.setSize = (w, h) => setSize(Math.max(1, Math.round(w * CONFIG.bloomScale)), Math.max(1, Math.round(h * CONFIG.bloomScale)));
  }
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  return {
    composer,
    bloom,
    render(dt) {
      composer.render(dt);
    },
    resize(w, h) {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(w, h);
    },
  };
}
