import { BufferAttribute, BufferGeometry, Color, Mesh, MeshStandardMaterial } from 'three';
import { buildingColours } from '../invented/palette.ts';
import type { BuildingInfo, Mesh as MeshData } from '../shared/format.ts';
import { toScene } from '../shared/coordinates.ts';

/** Area of the roof seen from above, in square metres. */
function footprint(scene: Float32Array, indices: Uint32Array, [start, count]: [number, number]): number {
  let sum = 0;
  for (let i = start; i < start + count; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
    sum += Math.abs((scene[b] - scene[a]) * (scene[c + 2] - scene[a + 2]) - (scene[c] - scene[a]) * (scene[b + 2] - scene[a + 2])) / 2;
  }
  return sum;
}

export function createBuildings(data: MeshData, info: BuildingInfo[]): Mesh {
  const shared = toScene(data.positions);
  // Every triangle gets its own corners: edges stay sharp, colours per face.
  const positions = new Float32Array(data.indices.length * 3);
  const colours = new Float32Array(positions.length);
  data.indices.forEach((v, i) => positions.set(shared.subarray(v * 3, v * 3 + 3), i * 3));
  const colour = new Color();
  for (const b of info) {
    const look = buildingColours(b, footprint(shared, data.indices, b.roofs));
    for (const [[start, count], hex] of [[b.walls, look.wall], [b.roofs, look.roof]] as const) {
      colour.set(hex);
      for (let i = start; i < start + count; i++) colour.toArray(colours, i * 3);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('color', new BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, envMapIntensity: 0.7 }));
  mesh.name = 'buildings';
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
