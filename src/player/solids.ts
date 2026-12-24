import { toScene } from '../shared/coordinates.ts';
import type { Mesh, MeshGroup } from '../shared/format.ts';
import type { Solids } from './player.ts';
import { TriangleIndex } from './triangles.ts';

/** Prepares the drawn meshes for standing on and bumping into. */
export function createSolids(ground: Mesh, buildings: Mesh, obstacles: Float32Array, half: number): Solids {
  const positions = toScene(ground.positions);
  const pick = (use: (g: MeshGroup) => boolean) => {
    const parts = ground.groups.filter(use).map((g) => ground.indices.subarray(g.start, g.start + g.count));
    const out = new Uint32Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  };
  const upward = (up: number) => up > 0.3;
  const solid = pick((g) => g.kind !== 'water' && g.kind !== 'outside');
  return {
    floor: new TriangleIndex(positions, solid, upward),
    ceiling: new TriangleIndex(positions, solid, (up) => up < -0.3),
    water: new TriangleIndex(positions, pick((g) => g.kind === 'water'), upward, 8),
    buildings: new TriangleIndex(toScene(buildings.positions), buildings.indices),
    objects: new TriangleIndex(obstacles, Uint32Array.from({ length: obstacles.length / 3 }, (_, i) => i)),
    half,
  };
}

/** Answers what the facade generator asks about the surroundings of a wall. */
export function surroundings(ground: Mesh, buildings: Mesh): { roofAt: (x: number, y: number) => number; streetAt: (x: number, y: number) => boolean } {
  const roofs = new TriangleIndex(toScene(buildings.positions), buildings.indices, (up) => up > 0.05);
  const street = ground.groups.filter((g) => ['asphalt', 'pavers', 'tiles', 'cycleway'].includes(g.kind)).flatMap((g) => [...ground.indices.subarray(g.start, g.start + g.count)]);
  const streets = new TriangleIndex(toScene(ground.positions), street, (up) => up > 0.3);
  return {
    roofAt: (x, y) => Math.max(...roofs.heightsAt(x, -y)),
    streetAt: (x, y) => streets.heightsAt(x, -y).length > 0,
  };
}
