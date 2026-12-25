/**
 * Small dormers and chimneys: 3DBAG has the large ones in its shapes, the
 * smaller stand out in the height data above the roof of the model.
 */
import type { BuildingInfo, Mesh, Objects } from '../src/shared/format.ts';
import { type Photo, greenAt } from './photo.ts';
import type { Raster } from './raster.ts';

type Block = Objects['blocks'][number];
export interface Dormer { block: Block; /** Middle of the front at the foot, outward direction, size. */ front: { x: number; y: number; z: number; nx: number; ny: number; width: number; height: number } }

/** Lowest height above the roof that counts, metres. */
const STANDS_OUT = 0.35;

export function roofDetail(dsm: Raster, photo: Photo, mesh: Mesh, info: BuildingInfo[], roofAt: (x: number, y: number) => number): { dormers: Dormer[]; chimneys: Block[] } {
  const above = new Map<number, number>();
  const seen = new Set<number>();
  for (const b of info) {
    if (b.roof !== 'slanted' || b.top - b.ground < 5 || b.footprint > 350) continue;
    const [xs, ys]: number[][] = [[], []];
    for (let i = b.roofs[0]; i < b.roofs[0] + b.roofs[1]; i++) { xs.push(mesh.positions[mesh.indices[i] * 3]); ys.push(mesh.positions[mesh.indices[i] * 3 + 1]); }
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += dsm.cell) {
      for (let y = Math.min(...ys); y <= Math.max(...ys); y += dsm.cell) {
        const [i, j] = [Math.floor((x - dsm.x0) / dsm.cell), Math.floor((y - dsm.y0) / dsm.cell)];
        const k = j * dsm.nx + i;
        if (i < 0 || j < 0 || i >= dsm.nx || j >= dsm.ny || seen.has(k)) continue;
        seen.add(k);
        const [cx, cy] = [dsm.x0 + (i + 0.5) * dsm.cell, dsm.y0 + (j + 0.5) * dsm.cell];
        if (roofAt(cx, cy) < b.ground + 4) continue;
        // Beside a higher part of the roof a cell shows a bit of both.
        let roof = roofAt(cx, cy);
        const around = [-0.45, 0, 0.45].flatMap((dx) => [-0.45, 0, 0.45].map((dy) => roofAt(cx + dx, cy + dy)));
        if (around.some((v) => v > roof + 1.1)) roof = Math.max(...around);
        const h = dsm.data[k] - roof;
        if (h > STANDS_OUT && h < 3) above.set(k, h);
      }
    }
  }
  const highest = (x: number, y: number) => Math.max(...[-4, -2, 0, 2, 4].flatMap((dx) => [-4, -2, 0, 2, 4].map((dy) => roofAt(x + dx, y + dy))));
  const dormers: Dormer[] = [];
  const chimneys: Block[] = [];
  while (above.size) {
    const first = above.keys().next().value!;
    const cells: { x: number; y: number; h: number; z: number }[] = [];
    for (const queue = [first]; queue.length; ) {
      const k = queue.pop()!;
      const h = above.get(k);
      if (h === undefined) continue;
      above.delete(k);
      cells.push({ x: dsm.x0 + ((k % dsm.nx) + 0.5) * dsm.cell, y: dsm.y0 + (Math.floor(k / dsm.nx) + 0.5) * dsm.cell, h, z: dsm.data[k] });
      for (const d of [-1, 0, 1]) queue.push(k + d - dsm.nx, k + d, k + d + dsm.nx);
    }
    const mean = (f: (c: (typeof cells)[number]) => number) => cells.reduce((t, c) => t + f(c), 0) / cells.length;
    const [x, y] = [mean((c) => c.x), mean((c) => c.y)];
    // Branches that hang over a roof.
    if (cells.length > 24 || greenAt(photo, x, y, 0.3) > 0.6) continue;
    const slope = [(roofAt(x - 0.3, y) - roofAt(x + 0.3, y)) / 0.6, (roofAt(x, y - 0.3) - roofAt(x, y + 0.3)) / 0.6];
    const steep = Math.hypot(slope[0], slope[1]);
    const top = Math.max(...cells.map((c) => c.z));
    // What rises above the ridge is a chimney, however wide.
    const ridge = highest(x, y);
    if (cells.length <= 3 || top > ridge + 0.2) {
      if (cells.length > 8) continue;
      if (Math.max(...cells.map((c) => c.h)) < 0.5) continue;
      const base = roofAt(x, y);
      // Low on the roof it is the edge of something else, such as a dormer.
      if (base === -Infinity || base < ridge - 1.4) continue;
      const [ux, uy] = steep > 0.2 && steep < 3 ? [slope[0] / steep, slope[1] / steep] : [1, 0];
      const long = cells.length > 1 ? 0.4 : 0.28;
      chimneys.push({ kind: 'chimney', outline: box(x, y, ux, uy, -0.27, 0.27, long), bottom: base - 0.8, top });
      continue;
    }
    if (steep < 0.35 || steep > 3) continue;
    const [nx, ny] = [slope[0] / steep, slope[1] / steep];
    const down = cells.map((c) => (c.x - x) * nx + (c.y - y) * ny);
    const along = cells.map((c) => -(c.x - x) * ny + (c.y - y) * nx);
    const [a0, a1] = [Math.min(...along) - 0.2, Math.max(...along) + 0.2];
    const foot = Math.max(...down) + 0.2;
    const middle = (a0 + a1) / 2;
    const [fx, fy] = [x + foot * nx - middle * ny, y + foot * ny + middle * nx];
    const z = roofAt(fx, fy);
    const height = [...cells].sort((p, q) => p.z - q.z)[cells.length >> 1].z - z;
    if (z === -Infinity || height < 0.6 || height > 2.6 || a1 - a0 < 0.9 || a1 - a0 > 5) continue;
    const depth = Math.min(4, height / steep + 0.1);
    dormers.push({
      block: { kind: 'dormer', outline: box(fx, fy, nx, ny, -depth, 0, (a1 - a0) / 2), bottom: z - 0.05, top: z + height },
      front: { x: fx, y: fy, z, nx, ny, width: a1 - a0, height },
    });
  }
  return { dormers, chimneys };
}

/** A rectangle from `from` to `to` along a direction and `half` to both sides. */
function box(x: number, y: number, ux: number, uy: number, from: number, to: number, half: number): [number, number][] {
  return [[from, -half], [to, -half], [to, half], [from, half]].map(([f, s]) => [x + f * ux - s * uy, y + f * uy + s * ux].map((v) => Math.round(v * 100) / 100) as [number, number]);
}
