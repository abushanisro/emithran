import * as THREE from 'three';

export function freshWorldBoundsOf(
  root: THREE.Object3D,
  isTarget: (object: THREE.Object3D) => boolean,
): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  root.traverse((obj) => {
    if (isTarget(obj)) box.expandByObject(obj);
  });
  return box;
}
