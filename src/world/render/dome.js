// Cúpula de energia do mapa finito: um cilindro alto de hexágonos neon. Fica quase invisível de
// longe e acende quando o jogador chega perto (ou passa para fora). Sem neblina e sem escrever
// profundidade, para não esconder a cidade do outro lado.
import { AdditiveBlending, CylinderGeometry, DoubleSide, Mesh, ShaderMaterial, Vector3 } from 'three';
import { ARENA } from '../../game/modes/arena.js';

const vert = /* glsl */ `
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const frag = /* glsl */ `
  uniform vec3 uCenter;
  uniform float uR;
  uniform vec3 uPlayer;
  uniform float uTime;
  uniform vec3 uColor;
  varying vec3 vW;

  // distância até a borda da célula hexagonal mais próxima (0 na borda)
  float hexEdge(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec2 a = mod(p, s) - s * 0.5;
    vec2 b = mod(p + s * 0.5, s) - s * 0.5;
    vec2 g = dot(a, a) < dot(b, b) ? a : b;
    vec2 q = abs(g);
    return 0.5 - max(dot(q, normalize(s)), q.x);
  }

  void main() {
    vec2 d = vW.xz - uCenter.xz;
    float ang = atan(d.y, d.x);
    vec2 uv = vec2(ang * uR, vW.y) / 14.0;
    float e = hexEdge(uv);
    float line = smoothstep(0.06, 0.0, e);
    // perto do jogador acende; longe fica um véu fraco
    float near = 1.0 - smoothstep(20.0, 260.0, distance(vW, uPlayer));
    float pulse = 0.5 + 0.5 * sin(uTime * 2.0 - vW.y * 0.05);
    float a = 0.04 + line * (0.14 + 0.45 * near) + near * 0.05 * pulse;
    // some no alto e perto do chão afunda suave
    a *= 1.0 - smoothstep(500.0, 900.0, vW.y);
    gl_FragColor = vec4(uColor * (0.5 + 0.7 * line), a);
  }
`;

export function createDome(scene) {
  const mat = new ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms: {
      uCenter: { value: new Vector3() },
      uR: { value: 1 },
      uPlayer: { value: new Vector3() },
      uTime: { value: 0 },
      uColor: { value: new Vector3(0.25, 0.9, 1.0) },
    },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    fog: false,
  });
  let mesh = null;
  return {
    arena: null,
    set(arena) {
      this.arena = arena;
      if (mesh) {
        scene.remove(mesh);
        mesh.geometry.dispose();
        mesh = null;
      }
      if (!arena) return;
      const geo = new CylinderGeometry(arena.r, arena.r, ARENA.height, 256, 1, true);
      geo.translate(0, ARENA.height / 2 - 80, 0);
      mesh = new Mesh(geo, mat);
      mesh.position.set(arena.x, 0, arena.z);
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      scene.add(mesh);
      mat.uniforms.uCenter.value.set(arena.x, 0, arena.z);
      mat.uniforms.uR.value = arena.r;
    },
    update(dt, playerPos) {
      if (!mesh) return;
      mat.uniforms.uTime.value += dt;
      mat.uniforms.uPlayer.value.copy(playerPos);
    },
  };
}
