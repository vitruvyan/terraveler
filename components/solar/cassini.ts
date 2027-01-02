/**
 * Cassini and the lander it carried, reduced to what makes them recognisable.
 * Both look down local +Z: Cassini with its dish, Huygens with its shield.
 */
import * as THREE from "three";

const lit = (color: number, emissive: number) =>
  new THREE.MeshLambertMaterial({ color, emissive, side: THREE.DoubleSide });

export function buildCassini(): THREE.Group {
  const craft = new THREE.Group();
  const white = lit(0xf4f1ea, 0x6d7480);
  const gold = lit(0xc49a4a, 0x56401a);
  const thin = lit(0xc8d0dc, 0x59616e);

  const bowl = Array.from({ length: 11 }, (_, i) => new THREE.Vector2(Math.max(0.001, i / 10), (i / 10) ** 2 * 0.3));
  const dish = new THREE.Mesh(new THREE.LatheGeometry(bowl, 36), white);
  dish.rotation.x = Math.PI / 2;
  const along = (top: number, bottom: number, length: number, z: number, material: THREE.Material) => {
    const part = new THREE.Mesh(new THREE.CylinderGeometry(top, bottom, length, 12), material);
    part.rotation.x = Math.PI / 2;
    part.position.z = z;
    return part;
  };
  // The tall stack behind the dish, and the two engines at its foot.
  craft.add(dish, along(0.1, 0.16, 0.5, 0.36, thin));
  craft.add(along(0.42, 0.42, 0.5, -0.3, gold), along(0.34, 0.3, 1.2, -1.15, gold), along(0.12, 0.24, 0.35, -1.9, thin));
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 3.4, 6), thin);
  boom.rotation.z = Math.PI / 2;
  boom.position.set(1.9, 0, -0.5);
  craft.add(boom);
  for (const turn of [0.9, 2.9, 4.6]) {
    // The three generators, standing out from the lower stack.
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.9, 8), thin);
    rod.position.set(Math.cos(turn) * 0.7, Math.sin(turn) * 0.7, -1.5);
    rod.rotation.z = turn - Math.PI / 2;
    craft.add(rod);
  }
  return craft;
}

export function buildHuygens(): THREE.Group {
  const lander = new THREE.Group();
  const shield = new THREE.Mesh(new THREE.ConeGeometry(1, 0.5, 32, 1, true), lit(0xc98a3a, 0x5a3812));
  shield.rotation.x = Math.PI / 2;
  const back = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.9, 0.35, 24), lit(0xdedad0, 0x55585e));
  back.rotation.x = -Math.PI / 2;
  back.position.z = -0.4;
  lander.add(shield, back);
  return lander;
}
