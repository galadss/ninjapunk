import { ACESFilmicToneMapping, AgXToneMapping, BackSide, Color, DirectionalLight, FogExp2, HemisphereLight, Mesh, NeutralToneMapping, PerspectiveCamera, Scene, ShaderMaterial, SphereGeometry, WebGLRenderer } from 'three';
import { CONFIG, LAYERS } from '../config.js';

export function createRenderer(container) {
  const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, CONFIG.maxPixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  // AgX/Neutral preservam a cor do neon e não escurecem como o ACES
  const TONE = { agx: AgXToneMapping, neutral: NeutralToneMapping, aces: ACESFilmicToneMapping };
  renderer.toneMapping = TONE[CONFIG.lighting.toneMapping] ?? NeutralToneMapping;
  renderer.toneMappingExposure = CONFIG.lighting.exposure;
  renderer.info.autoReset = false; // zerado manualmente para contar reflexo + bloom
  container.appendChild(renderer.domElement);

  const scene = new Scene();
  scene.background = new Color(CONFIG.fogColor);
  // Neblina densa: esconde o "horizonte de carregamento" dos chunks
  scene.fog = new FogExp2(CONFIG.fogColor, CONFIG.fogDensity);

  // Luzes só para os poucos materiais "standard" (jogador, passarelas)
  scene.add(new HemisphereLight(0x7a5cff, 0x3a2030, 1.5 * CONFIG.lighting.ambient));
  const rim = new DirectionalLight(0xff3fbf, 1.2);
  rim.position.set(-1, 0.6, -0.4);
  scene.add(rim);
  const fill = new DirectionalLight(0x00d5ff, 0.8);
  fill.position.set(1, 0.4, 0.7);
  scene.add(fill);

  // Céu: mais claro que os prédios para recortar a silhueta. No horizonte é igual à neblina
  // (sem emenda), sobe escurecendo e tem um brilho âmbar/magenta de poluição luminosa baixo.
  const sky = new Mesh(
    new SphereGeometry(1, 32, 16),
    new ShaderMaterial({
      uniforms: { uFog: { value: scene.fog.color } }, // mesma Color da neblina (segue a tinta da cidade)
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww; // sempre no fundo
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uFog;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y, -0.2, 1.0);
          vec3 zenith = uFog * 0.45 + vec3(0.004, 0.004, 0.012);
          vec3 col = mix(uFog, zenith, smoothstep(0.0, 0.6, h));
          float glow = exp(-max(h, 0.0) * 9.0);
          col += vec3(0.09, 0.035, 0.06) * glow; // poluição luminosa logo acima do horizonte
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      side: BackSide,
      depthWrite: false,
      fog: false,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  sky.onBeforeRender = (r, s, cam) => {
    sky.position.copy(cam.position);
    sky.scale.setScalar(cam.far * 0.9);
    sky.updateMatrixWorld();
  };
  scene.add(sky);

  const camera = new PerspectiveCamera(CONFIG.camera.fov, window.innerWidth / window.innerHeight, CONFIG.cameraNear, CONFIG.cameraFar);
  camera.layers.enable(LAYERS.RAIN);
  camera.layers.enable(LAYERS.REFLECTIVE);

  return { renderer, scene, camera };
}
