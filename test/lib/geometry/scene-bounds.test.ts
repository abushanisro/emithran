import * as THREE from 'three';
import { describe, it, expect } from 'vitest';

import { freshWorldBoundsOf } from '@/lib/geometry/scene-bounds';

function taggedMesh(): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(2, 2, 2);
  const mesh = new THREE.Mesh(geometry);
  mesh.userData.isPrimaryModel = true;
  return mesh;
}

describe('freshWorldBoundsOf', () => {
  it('reads the CURRENT position of content whose ancestor moved after the last matrix update', () => {
    const scene = new THREE.Scene();
    const centerGroup = new THREE.Group();
    const mesh = taggedMesh();
    centerGroup.add(mesh);
    scene.add(centerGroup);
    scene.updateMatrixWorld(true);

    centerGroup.position.set(1000, 2000, 3000);

    const stale = new THREE.Box3().expandByObject(mesh);
    expect(stale.getCenter(new THREE.Vector3())).toEqual(new THREE.Vector3(0, 0, 0));

    const fresh = freshWorldBoundsOf(scene, (obj) => !!obj.userData.isPrimaryModel);
    expect(fresh.getCenter(new THREE.Vector3())).toEqual(
      new THREE.Vector3(1000, 2000, 3000),
    );
  });

  it('measures only tagged objects, never an untagged sibling of any size', () => {
    const scene = new THREE.Scene();
    const real = taggedMesh();
    real.position.set(5, 5, 5);
    const helper = new THREE.Mesh(new THREE.BoxGeometry(200, 200, 200));
    scene.add(real, helper);

    const box = freshWorldBoundsOf(scene, (obj) => !!obj.userData.isPrimaryModel);
    expect(box.min.toArray()).toEqual([4, 4, 4]);
    expect(box.max.toArray()).toEqual([6, 6, 6]);
  });

  it('returns an empty box when nothing is tagged yet, never throws', () => {
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)));
    const box = freshWorldBoundsOf(scene, (obj) => !!obj.userData.isPrimaryModel);
    expect(box.isEmpty()).toBe(true);
  });

  it('fits a part genuinely far from the origin (the real reported case)', () => {
    const scene = new THREE.Scene();
    const centerGroup = new THREE.Group();
    const mesh = taggedMesh();
    mesh.geometry = new THREE.BoxGeometry(97.183, 22, 7.4);
    mesh.geometry.translate(172.365, -6321.92, 36.6);
    centerGroup.add(mesh);
    scene.add(centerGroup);
    scene.updateMatrixWorld(true);

    centerGroup.position.set(-172.365, 6321.92, -36.6);

    const box = freshWorldBoundsOf(scene, (obj) => !!obj.userData.isPrimaryModel);
    const center = box.getCenter(new THREE.Vector3());
    expect(center.x).toBeCloseTo(0, 2);
    expect(center.y).toBeCloseTo(0, 2);
    expect(center.z).toBeCloseTo(0, 2);
  });
});
