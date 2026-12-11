import { DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4 } from 'three';

// InstancedMesh dividido em "slots" de tamanho fixo, um por chunk ativo.
// Quando um chunk sai do raio de visão o slot é zerado e reaproveitado
// pelo próximo chunk: nenhuma geometria ou material é criado/destruído em runtime.
const _m = new Matrix4();

export class SlotInstancedMesh {
  constructor(geometry, material, slotCount, perSlot, attribs = {}, { instanceColor = false } = {}) {
    this.perSlot = perSlot;
    const total = slotCount * perSlot;
    this.mesh = new InstancedMesh(geometry, material, total);
    this.mesh.frustumCulled = false; // instâncias espalhadas por toda a área visível
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.instanceMatrix.array.fill(0); // matriz zero = instância invisível

    this.attribs = {};
    for (const [name, size] of Object.entries(attribs)) {
      const a = new InstancedBufferAttribute(new Float32Array(total * size), size);
      a.setUsage(DynamicDrawUsage);
      geometry.setAttribute(name, a);
      this.attribs[name] = a;
    }
    if (instanceColor) {
      const a = new InstancedBufferAttribute(new Float32Array(total * 3), 3);
      a.setUsage(DynamicDrawUsage);
      this.mesh.instanceColor = a;
      this.attribs.instanceColor = a;
    }
  }

  // writer(item, matrix, instanceIndex, attribs) preenche matriz e atributos.
  fillSlot(slot, items, writer) {
    const start = slot * this.perSlot;
    const n = Math.min(items.length, this.perSlot);
    const arr = this.mesh.instanceMatrix.array;
    for (let i = 0; i < n; i++) {
      writer(items[i], _m, start + i, this.attribs);
      _m.toArray(arr, (start + i) * 16);
    }
    arr.fill(0, (start + n) * 16, (start + this.perSlot) * 16);
    this._markDirty(start);
    return n;
  }

  clearSlot(slot) {
    const start = slot * this.perSlot;
    this.mesh.instanceMatrix.array.fill(0, start * 16, (start + this.perSlot) * 16);
    this._markDirty(start);
  }

  _markDirty(start) {
    const im = this.mesh.instanceMatrix;
    im.addUpdateRange(start * 16, this.perSlot * 16);
    im.needsUpdate = true;
    for (const a of Object.values(this.attribs)) {
      a.addUpdateRange(start * a.itemSize, this.perSlot * a.itemSize);
      a.needsUpdate = true;
    }
  }
}
