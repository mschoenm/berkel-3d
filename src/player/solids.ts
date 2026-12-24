import { toScene } from '../shared/coordinates.ts';
import type { Mesh, MeshGroup } from '../shared/format.ts';
import type { Solids } from './player.ts';
import { TriangleIndex } from './triangles.ts';

/** Prepares the drawn meshes for standing on and bumping into. */
export function createSolids(ground: Mesh, buildings: Mesh, half: number): Solids {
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
    half,
  };
}
