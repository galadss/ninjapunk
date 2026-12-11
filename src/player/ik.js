import { Matrix4, Quaternion, Vector3 } from 'three';

// IK analítico de duas juntas (lei dos cossenos) com vetor de polo para o plano de dobra.
// Os ossos pendem em -Y local; o +Z local de cada osso fica no plano de dobra, então a
// rotação relativa entre os dois ossos é só em X (dobradiça), o que respeita joelho/cotovelo.
const _a = new Vector3();
const _d = new Vector3();
const _bend = new Vector3();
const _mid = new Vector3();
const _end = new Vector3();
const _dir = new Vector3();
const _x = new Vector3();
const _y = new Vector3();
const _z = new Vector3();
const _m = new Matrix4();
const _qw = new Quaternion();
const _qp = new Quaternion();
const _zh = new Vector3();

// orienta o osso para que -Y local aponte em `dir` e +Z local siga `zHint` (mundo)
export function aimBone(bone, dir, zHint) {
  _y.copy(dir).multiplyScalar(-1);
  _z.copy(zHint).addScaledVector(_y, -zHint.dot(_y));
  if (_z.lengthSq() < 1e-8) _z.set(0, 0, 1).addScaledVector(_y, -_y.z);
  _z.normalize();
  _x.crossVectors(_y, _z);
  _m.makeBasis(_x, _y, _z);
  _qw.setFromRotationMatrix(_m);
  bone.parent.getWorldQuaternion(_qp);
  bone.quaternion.copy(_qp.invert().multiply(_qw));
  bone.updateMatrixWorld(true);
}

// orienta o osso inteiro por uma rotação de mundo
export function setWorldQuaternion(bone, qWorld) {
  bone.parent.getWorldQuaternion(_qp);
  bone.quaternion.copy(_qp.invert().multiply(qWorld));
  bone.updateMatrixWorld(true);
}

/**
 * Resolve upper/lower para levar a ponta até `target`.
 * pole: direção (mundo) para onde o joelho/cotovelo deve apontar.
 * sign: +1 pernas (+Z do osso = lado do joelho), -1 braços (+Z = oposto ao cotovelo).
 * Devolve o erro residual (m) entre a ponta e o alvo.
 */
export function solveTwoBone(upper, lower, lenA, lenB, target, pole, sign = 1) {
  upper.parent.updateMatrixWorld(true);
  upper.getWorldPosition(_a);
  _d.subVectors(target, _a);
  const raw = _d.length();
  const dist = Math.min(Math.max(raw, Math.abs(lenA - lenB) + 1e-3), (lenA + lenB) * 0.9995);
  if (raw > 1e-6) _d.divideScalar(raw);
  else _d.set(0, -1, 0);
  _bend.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_bend.lengthSq() < 1e-8) {
    _bend.set(0, 0, 1).addScaledVector(_d, -_d.z);
    if (_bend.lengthSq() < 1e-8) _bend.set(1, 0, 0);
  }
  _bend.normalize();
  const cosA = Math.min(1, Math.max(-1, (lenA * lenA + dist * dist - lenB * lenB) / (2 * lenA * dist)));
  const sinA = Math.sqrt(1 - cosA * cosA);
  _mid.copy(_a).addScaledVector(_d, lenA * cosA).addScaledVector(_bend, lenA * sinA);
  _end.copy(_a).addScaledVector(_d, dist);

  const zHint = _zh.copy(_bend).multiplyScalar(sign);
  _dir.subVectors(_mid, _a).normalize();
  aimBone(upper, _dir, zHint);
  _dir.subVectors(_end, _mid).normalize();
  aimBone(lower, _dir, zHint);
  return Math.max(0, raw - dist);
}
