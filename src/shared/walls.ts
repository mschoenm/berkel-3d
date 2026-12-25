/** Finds the flat walls of a building in its mesh. */
import type { Mesh } from './format.ts';

export interface Wall {
  nx: number;
  ny: number;
  /** Distance of the plane from the origin along its normal. */
  d: number;
  /** Triangles as (along, height) pairs. */
  triangles: number[][];
  u0: number; u1: number; z0: number; z1: number;
}

/** Joins the triangles of a building that lie in one plane. */
export function wallsOf(mesh: Mesh, [start, count]: [number, number]): Wall[] {
  const walls: Wall[] = [];
  const p = mesh.positions;
  for (let i = start; i < start + count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[i + k] * 3);
    const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const [mx, my] = [uy * vz - uz * vy, uz * vx - ux * vz];
    const l = Math.hypot(mx, my);
    if (l < 1e-4) continue;
    const [nx, ny] = [mx / l, my / l];
    const d = p[a] * nx + p[a + 1] * ny;
    let wall = walls.find((w) => w.nx * nx + w.ny * ny > 0.998 && Math.abs(w.d - d) < 0.12);
    if (!wall) walls.push((wall = { nx, ny, d, triangles: [], u0: Infinity, u1: -Infinity, z0: Infinity, z1: -Infinity }));
    const flat = [a, b, c].flatMap((v) => [-p[v] * wall.ny + p[v + 1] * wall.nx, p[v + 2]]);
    wall.triangles.push(flat);
    for (let k = 0; k < 6; k += 2) {
      wall.u0 = Math.min(wall.u0, flat[k]); wall.u1 = Math.max(wall.u1, flat[k]);
      wall.z0 = Math.min(wall.z0, flat[k + 1]); wall.z1 = Math.max(wall.z1, flat[k + 1]);
    }
  }
  return walls;
}
