import {
  BackSide, BoxGeometry, BufferAttribute, MeshStandardMaterial, CylinderGeometry, ExtrudeGeometry, IcosahedronGeometry, LatheGeometry, Matrix4, Mesh,
  MeshBasicMaterial, Object3D, Shape, TorusGeometry, Vector2, Vector3,
} from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Kit de modelagem low poly "de peças": blocos chanfrados (casco convexo), prismas extrudados com chanfro,
// tornos facetados e filetes de luz. Normais por face (facetado) e contorno escuro por casco invertido.
// As geometrias iguais são reaproveitadas (cache por parâmetros) porque bots montam muitos personagens.

const cache = new Map();
const memo = (key, make) => {
  let g = cache.get(key);
  if (!g) {
    g = make();
    g.userData.shared = true;
    cache.set(key, g);
  }
  return g;
};
const V = (x, y, z) => new Vector3(x, y, z);

export function flat(g) {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== 'position') n.deleteAttribute(k);
  n.computeVertexNormals();
  return n;
}

// anel octogonal (retângulo com cantos chanfrados) no plano XZ
function ring(pts, y, hx, hz, k, ox = 0, oz = 0) {
  const cx = Math.min(k, hx * 0.95), cz = Math.min(k, hz * 0.95);
  pts.push(
    V(ox + hx - cx, y, oz + hz), V(ox + hx, y, oz + hz - cz), V(ox + hx, y, oz - hz + cz), V(ox + hx - cx, y, oz - hz),
    V(ox - hx + cx, y, oz - hz), V(ox - hx, y, oz - hz + cz), V(ox - hx, y, oz + hz - cz), V(ox - hx + cx, y, oz + hz),
  );
}

// bloco chanfrado w x h x d; c = chanfro (m); tx,tz = escala do topo; bx,bz = escala da base; sx,sz = desloca o topo
export function blk(w, h, d, c = 0.015, o = {}) {
  const { tx = 1, tz = 1, sz = 0, sx = 0, bx = 1, bz = 1 } = o;
  return memo(`b${w},${h},${d},${c},${tx},${tz},${sz},${sx},${bx},${bz}`, () => {
    const hx = w / 2, hy = h / 2, hz = d / 2;
    const pts = [];
    const ch = Math.min(c, hy * 0.45);
    // chanfro em 2 degraus (aresta arredondada facetada): mais polígonos, carcaça mais "usinada"
    const a = 0.29, b = 0.71; // pontos de um quarto de círculo aproximado
    ring(pts, -hy, hx * bx - ch, hz * bz - ch, c);
    ring(pts, -hy + ch * a, hx * bx - ch * b * 0.42, hz * bz - ch * b * 0.42, c);
    ring(pts, -hy + ch, hx * bx, hz * bz, c);
    ring(pts, hy - ch, hx * tx, hz * tz, c, sx, sz);
    ring(pts, hy - ch * a, hx * tx - ch * b * 0.42, hz * tz - ch * b * 0.42, c, sx, sz);
    ring(pts, hy, hx * tx - ch, hz * tz - ch, c, sx, sz);
    return flat(new ConvexGeometry(pts));
  });
}

// casco convexo de pontos livres [[x,y,z],...]
export const hull = (arr) => memo('h' + arr.join(';'), () => flat(new ConvexGeometry(arr.map((p) => V(p[0], p[1], p[2])))));

// prisma de um perfil 2D (XY), espessura em Z, com chanfro
export const prism = (shape2d, depth, bevel = 0.006) => memo(`p${shape2d.join(';')},${depth},${bevel}`, () => {
  const s = new Shape(shape2d.map(([x, y]) => new Vector2(x, y)));
  const g = new ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 4 });
  g.translate(0, 0, -depth / 2);
  return flat(g);
});

export const lathe = (profile, seg = 8) => memo(`l${profile.join(';')},${seg}`, () => flat(new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), seg)));
export const cyl = (r0, r1, h, seg = 8) => memo(`c${r0},${r1},${h},${seg}`, () => flat(new CylinderGeometry(r0, r1, h, seg, 1)));
export const ball = (r, d = 1) => memo(`s${r},${d}`, () => flat(new IcosahedronGeometry(r, d)));
export const torus = (r, t, rs = 4, ts = 12, arc = Math.PI * 2) => memo(`t${r},${t},${rs},${ts},${arc}`, () => flat(new TorusGeometry(r, t, rs, ts, arc)));
export const mirror = (shape, s) => (s > 0 ? shape : shape.map(([x, y]) => [-x, y]).reverse());
export const sp = (s, pts) => pts.map(([x, y, z]) => [x * s, y, z]);

export const OUTLINE = new MeshBasicMaterial({ color: 0x05060a, side: BackSide });
const outlineGeo = new Map();
function outlineOf(geo) {
  let og = outlineGeo.get(geo);
  if (!og) {
    geo.computeBoundingSphere();
    const r = geo.boundingSphere.radius;
    const t = 0.0075 / Math.max(r, 0.01);
    const c = geo.boundingSphere.center;
    og = geo.clone().translate(-c.x, -c.y, -c.z).scale(1 + t, 1 + t, 1 + t).translate(c.x, c.y, c.z);
    outlineGeo.set(geo, og);
  }
  return og;
}

// malha + contorno; materiais com userData.glow (luz) não ganham contorno
export function M(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.scale.set(sx, sy, sz);
  parent.add(m);
  if (!mat.userData.glow && !mat.transparent && !mat.wireframe) m.add(new Mesh(outlineOf(geo), OUTLINE));
  return m;
}

export function G(parent, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) {
  const g = new Object3D();
  g.position.set(x, y, z);
  g.rotation.set(rx, ry, rz);
  g.scale.setScalar(s);
  parent.add(g);
  return g;
}

// filete de luz (estilo Tron) seguindo uma polilinha
const _a = new Vector3(), _b = new Vector3(), _up = new Vector3(0, 1, 0);
export function lightLine(parent, mat, pts, w = 0.008, d = 0.006) {
  for (let i = 0; i < pts.length - 1; i++) {
    _a.set(...pts[i]);
    _b.set(...pts[i + 1]);
    const len = _a.distanceTo(_b);
    const g = memo(`L${w},${(len + w).toFixed(4)},${d}`, () => flat(new BoxGeometry(w, len + w, d)));
    const m = new Mesh(g, mat);
    m.position.copy(_a).add(_b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(_up, _b.sub(_a).normalize());
    parent.add(m);
  }
}

// mescla as malhas estáticas de um contêiner em 1 malha por material (menos chamadas de desenho).
// Malhas animadas (userData.spin/spinY/pulse/bob/cloak) e o que estiver abaixo delas ficam separadas.
const ANIM = ['spin', 'spinY', 'pulse', 'bob', 'cloak', 'keep'];
const _inv = new Matrix4(), _m = new Matrix4();
// Materiais de paleta (cor por vértice) compartilhados por todos os personagens: com eles cada contêiner
// vira no máximo 4 malhas (fosco, metálico, luz, contorno) em vez de uma por material.
export const VC = {
  matte: new MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.18 }),
  metal: new MeshStandardMaterial({ vertexColors: true, roughness: 0.26, metalness: 0.82 }),
  glow: new MeshBasicMaterial({ vertexColors: true }),
};
VC.glow.userData.glow = true;
// classe de paleta de um material (null = fica com o próprio material)
function paletteOf(mat) {
  if (mat === OUTLINE) return 'outline';
  if (mat.transparent || mat.wireframe || mat.map) return null;
  if (mat.isMeshBasicMaterial) return 'glow';
  if (mat.isMeshStandardMaterial) return mat.metalness >= 0.55 && mat.roughness <= 0.4 ? 'metal' : 'matte';
  return null;
}

export function mergeContainer(c, palette = true) {
  c.updateMatrixWorld(true);
  _inv.copy(c.matrixWorld).invert();
  const byMat = new Map();
  const remove = [];
  const walk = (o) => {
    for (const ch of [...o.children]) {
      if (ANIM.some((k) => ch.userData[k])) continue;
      if (ch.isMesh) {
        _m.multiplyMatrices(_inv, ch.matrixWorld);
        const g = ch.geometry.clone().applyMatrix4(_m);
        if (_m.determinant() < 0) {
          const p = g.attributes.position.array;
          for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) { const t = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = t; }
          g.computeVertexNormals();
        }
        const cls = palette ? paletteOf(ch.material) : null;
        const key = cls ?? ch.material;
        if (cls && cls !== 'outline') {
          const n = g.attributes.position.count, col = new Float32Array(n * 3), cc = ch.material.color;
          for (let i = 0; i < n; i++) { col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b; }
          g.setAttribute('color', new BufferAttribute(col, 3));
        }
        if (!byMat.has(key)) byMat.set(key, []);
        byMat.get(key).push(g);
        walk(ch);
        remove.push(ch);
      } else if (!ch.isGroup) {
        walk(ch);
        if (ch.children.every((k) => remove.includes(k))) remove.push(ch);
      }
    }
  };
  walk(c);
  for (const o of remove) o.parent?.remove(o);
  for (const [key, gs] of byMat) {
    const g = mergeGeometries(gs, false);
    for (const x of gs) x.dispose();
    if (!g) continue;
    const mat = key === 'outline' ? OUTLINE : typeof key === 'string' ? VC[key] : key;
    const mesh = new Mesh(g, mat);
    mesh.userData.merged = true;
    c.add(mesh);
  }
}

// ---------------- detalhes de carcaça ----------------
// painel em relevo (placa fina chanfrada) com normal +Z local
export function panel(parent, mat, w, h, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, d = 0.008) {
  return M(parent, blk(w, h, d, Math.min(0.006, d * 0.6), { tx: 0.92 }), mat, x, y, z, rx + Math.PI / 2 * 0, ry, rz);
}
// fileira de aletas de ventilação (eixo Y), na face +Z local
export function vents(parent, mat, n, w, x = 0, y = 0, z = 0, step = 0.016, rx = 0, ry = 0, rz = 0) {
  const g = G(parent, x, y, z, rx, ry, rz);
  for (let i = 0; i < n; i++) M(g, blk(w, 0.006, 0.008, 0.002), mat, 0, (i - (n - 1) / 2) * step, 0);
  return g;
}
// parafusos sextavados apontando para +Z local
export function bolts(parent, mat, pts, r = 0.008, ry = 0, rx = Math.PI / 2) {
  for (const [x, y, z] of pts) M(parent, cyl(r, r, 0.006, 6), mat, x, y, z, rx, ry, 0);
}
