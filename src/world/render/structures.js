import { BoxGeometry, CylinderGeometry, Euler, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { SlotInstancedMesh } from '../../core/slotInstancedMesh.js';

// Geometrias repetidas com InstancedMesh + cor por instância:
// caixas (passarelas, plataformas, rampas, contêineres, tabuleiros) e cilindros
// (chaminés, pilares, tubulações, antenas).
const _e = new Euler(0, 0, 0, 'YXZ');
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();

function createPool(geometry, slotCount, perSlot, matOpts) {
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.6, ...matOpts });
  const pool = new SlotInstancedMesh(geometry, material, slotCount, perSlot, {}, { instanceColor: true });
  return {
    mesh: pool.mesh,
    fill(slot, items) {
      return pool.fillSlot(slot, items, (it, m, idx, attrs) => {
        _e.set(it.rx || 0, it.ry || 0, 0, 'YXZ');
        _q.setFromEuler(_e);
        m.compose(_p.set(it.x, it.y, it.z), _q, _s.set(it.sx, it.sy, it.sz));
        attrs.instanceColor.array.set(it.color, idx * 3);
      });
    },
    clear(slot) {
      pool.clearSlot(slot);
    },
  };
}

export function createStructures(slotCount, perSlot) {
  return createPool(new BoxGeometry(1, 1, 1), slotCount, perSlot, { roughness: 0.4, metalness: 0.7 });
}

export function createCylinders(slotCount, perSlot) {
  return createPool(new CylinderGeometry(0.5, 0.5, 1, 8, 1), slotCount, perSlot, { roughness: 0.5, metalness: 0.6 });
}
