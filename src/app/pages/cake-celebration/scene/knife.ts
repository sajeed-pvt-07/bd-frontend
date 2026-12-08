import { CapsuleGeometry, CylinderGeometry, ExtrudeGeometry, Group, Mesh, MeshPhysicalMaterial, Shape } from 'three';

/**
 * A chef's knife. Its local +x runs from the handle to the tip, the edge faces down (y = 0 is
 * the edge), so rotating it around y lines the blade up with a cut line.
 */
export function buildKnife(): { knife: Group; materials: MeshPhysicalMaterial[] } {
  const steel = new MeshPhysicalMaterial({ color: '#f1f3f6', metalness: 0.85, roughness: 0.22, envMapIntensity: 1.6, transparent: true });
  const handleMaterial = new MeshPhysicalMaterial({ color: '#1c1215', roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.2, transparent: true });
  const rivetMaterial = new MeshPhysicalMaterial({ color: '#c9ccd1', metalness: 1, roughness: 0.25, transparent: true });

  const blade = new Shape();
  blade.moveTo(0, 0.02);
  blade.lineTo(1.18, 0);
  blade.quadraticCurveTo(1.42, 0.02, 1.52, 0.17);
  blade.lineTo(0, 0.22);
  blade.closePath();
  const bladeGeometry = new ExtrudeGeometry(blade, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 24 });
  bladeGeometry.translate(0, 0, -0.006);
  const bladeMesh = new Mesh(bladeGeometry, steel);
  bladeMesh.castShadow = true;

  const handle = new Mesh(new CapsuleGeometry(0.075, 0.48, 6, 16), handleMaterial);
  handle.rotation.z = Math.PI / 2;
  handle.scale.set(1.15, 1, 0.55);
  handle.position.set(-0.32, 0.12, 0);
  handle.castShadow = true;

  const bolster = new Mesh(new CylinderGeometry(0.1, 0.1, 0.045, 24), steel);
  bolster.rotation.z = Math.PI / 2;
  bolster.scale.set(1, 1, 0.42);
  bolster.position.set(-0.02, 0.12, 0);

  const knife = new Group();
  knife.add(bladeMesh, handle, bolster);
  for (const x of [-0.18, -0.34, -0.5]) {
    const rivet = new Mesh(new CylinderGeometry(0.014, 0.014, 0.088, 12), rivetMaterial);
    rivet.rotation.x = Math.PI / 2;
    rivet.position.set(x, 0.12, 0);
    knife.add(rivet);
  }
  return { knife, materials: [steel, handleMaterial, rivetMaterial] };
}
