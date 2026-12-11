// Rei da montanha: a colina no telhado (anel e disco dourados no chão da zona) e um feixe de luz
// que sobe dela e se vê da cidade toda. A próxima colina, anunciada 15 s antes, ganha um feixe que
// pisca. Sem neblina e sem escrever profundidade (o feixe atravessa a cidade sem esconder nada).
import { AdditiveBlending, CircleGeometry, Color, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, RingGeometry, ShaderMaterial } from 'three';

const BEAM_H = 1400;
const GOLD = 0xffc23a;
const NEXT = 0xff2bd6;
const HOLD = 0x00e5ff; // você está sozinho na colina
const FIGHT = 0xff2050; // contestada

function beamMat(color, opacity) {
  return new MeshBasicMaterial({ color, transparent: true, opacity, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false });
}

// feixe: nasce apagado no telhado (não ofusca quem está na colina) e vai sumindo lá no alto
function beamShader(color, opacity) {
  return new ShaderMaterial({
    uniforms: { color: { value: new Color(color) }, opacity: { value: opacity } },
    vertexShader: /* glsl */ `
      varying float vH;
      void main() {
        vH = position.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform float opacity;
      varying float vH;
      void main() {
        float a = opacity * smoothstep(4.0, 40.0, vH) * (1.0 - smoothstep(${(BEAM_H * 0.5).toFixed(1)}, ${BEAM_H.toFixed(1)}, vH));
        gl_FragColor = vec4(color, a);
      }
    `,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
  });
}

function makeMarker(r, color) {
  const g = new Group();
  const beamGeo = new CylinderGeometry(r * 0.45, r * 0.7, BEAM_H, 24, 1, true);
  beamGeo.translate(0, BEAM_H / 2, 0);
  const beam = new Mesh(beamGeo, beamShader(color, 0.35));
  const core = new Mesh(new CylinderGeometry(r * 0.1, r * 0.14, BEAM_H, 8, 1, true).translate(0, BEAM_H / 2, 0), beamShader(color, 0.9));
  const ring = new Mesh(new RingGeometry(r - 0.45, r, 64).rotateX(-Math.PI / 2), beamMat(color, 0.9));
  const disc = new Mesh(new CircleGeometry(r - 0.45, 48).rotateX(-Math.PI / 2), beamMat(color, 0.12));
  // parede baixa da zona (mostra até onde vale)
  const wall = new Mesh(new CylinderGeometry(r, r, 2, 64, 1, true).translate(0, 1, 0), beamMat(color, 0.12));
  for (const m of [beam, core, ring, disc, wall]) {
    m.frustumCulled = false;
    m.renderOrder = 6;
    g.add(m);
  }
  ring.position.y = disc.position.y = 0.08;
  g.userData = { beam, core, ring, disc, wall };
  g.visible = false;
  return g;
}

export function createHillView(scene) {
  const cur = makeMarker(7.5, GOLD);
  const nxt = makeMarker(7.5, NEXT);
  nxt.userData.ring.visible = nxt.userData.disc.visible = nxt.userData.wall.visible = false;
  scene.add(cur, nxt);
  let t = 0;
  const place = (g, h) => {
    g.visible = !!h;
    if (h) g.position.set(h.x, h.y, h.z);
  };
  return {
    // st: estado do modo (net.modeState) ou null; meId: para pintar quando é você na colina
    update(dt, st, meId) {
      t += dt;
      const h = st?.hill ?? null;
      place(cur, h);
      place(nxt, st?.next ?? null);
      if (h) {
        const color = st.contested ? FIGHT : st.holder && st.holder === meId ? HOLD : GOLD;
        for (const m of Object.values(cur.userData)) (m.material.uniforms?.color.value ?? m.material.color).setHex(color);
        const pulse = 0.5 + 0.5 * Math.sin(t * (st.contested ? 10 : 3));
        cur.userData.beam.material.uniforms.opacity.value = 0.25 + 0.15 * pulse;
        cur.userData.disc.material.opacity = 0.04 + 0.05 * pulse;
      }
      if (st?.next) {
        const blink = Math.sin(t * 8) > 0 ? 1 : 0.25;
        nxt.userData.beam.material.uniforms.opacity.value = 0.35 * blink;
        nxt.userData.core.material.uniforms.opacity.value = 0.9 * blink;
      }
    },
  };
}
