/** Finds trees and bushes in the difference between surface and terrain. */
import { type Mask, type Raster, cellCentre, like } from './raster.ts';

export interface Plant { x: number; y: number; height: number; radius: number }

export function smooth(r: Raster): Raster {
  let data = r.data;
  for (const step of [1, r.nx]) {
    const next = new Float32Array(data.length);
    for (let k = 0; k < data.length; k++) {
      const [a, b] = [k - step, k + step];
      next[k] = 0.5 * data[k] + 0.25 * (data[a] ?? data[k]) + 0.25 * (data[b] ?? data[k]);
    }
    data = next;
  }
  return like(r, data);
}

export interface PlantRules {
  minHeight: number;
  maxHeight: number;
  /** Search distance for the highest point, from its height. */
  reach: (height: number) => number;
  minRadius: number;
  maxRadius: number;
  /** Leaves scatter laser light; roofs and cars do not. Mean step between cells, in metres. */
  roughness: number;
}

/**
 * Highest points become plants. Every cell then belongs to the top that it
 * climbs to, and the cells of a top give the size of its crown.
 */
export function findPlants(canopy: Raster, allowed: Mask, rules: PlantRules): { plants: Plant[]; owner: Int32Array } {
  const { nx, ny } = canopy;
  const s = smooth(canopy);
  const owner = new Int32Array(s.data.length).fill(-1);
  const order: number[] = [];
  for (let k = 0; k < s.data.length; k++) if (allowed[k] && s.data[k] > rules.minHeight * 0.4) order.push(k);
  order.sort((a, b) => s.data[b] - s.data[a] || a - b);

  const tops: { k: number; cells: number[] }[] = [];
  for (const k of order) {
    const i = k % nx;
    const j = (k - i) / nx;
    // Climb to the highest neighbour that already has an owner.
    let best = -1;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const [a, b] = [i + di, j + dj];
        if ((!di && !dj) || a < 0 || b < 0 || a >= nx || b >= ny) continue;
        const q = b * nx + a;
        if (owner[q] >= 0 && (best < 0 || s.data[q] > s.data[best])) best = q;
      }
    }
    if (best >= 0) {
      const top = tops[owner[best]];
      const [x, y] = cellCentre(s, k);
      const [tx, ty] = cellCentre(s, top.k);
      if (s.data[k] >= s.data[top.k] * 0.35 && Math.hypot(x - tx, y - ty) <= rules.maxRadius) {
        owner[k] = owner[best];
        top.cells.push(k);
      }
      continue;
    }
    if (s.data[k] < rules.minHeight) continue;
    // Too close to a higher top: part of the same crown.
    const reach = rules.reach(s.data[k]);
    const [x, y] = cellCentre(s, k);
    const near = tops.findIndex((t) => { const [tx, ty] = cellCentre(s, t.k); return Math.hypot(x - tx, y - ty) < reach; });
    if (near >= 0) { owner[k] = near; tops[near].cells.push(k); continue; }
    owner[k] = tops.length;
    tops.push({ k, cells: [k] });
  }

  const kept = new Map<number, number>();
  const plants: Plant[] = [];
  tops.forEach((t, n) => {
    const radius = Math.min(rules.maxRadius, Math.sqrt((t.cells.length * canopy.cell ** 2) / Math.PI));
    let height = 0;
    let rough = 0;
    let steps = 0;
    let [sx, sy, sw] = [0, 0, 0];
    for (const k of t.cells) {
      height = Math.max(height, canopy.data[k]);
      // Only steps within the crown count: a shed is rough at its edges too.
      for (const q of [k + 1, k + nx]) {
        if (owner[q] !== n) continue;
        rough += Math.abs(canopy.data[k] - canopy.data[q]);
        steps++;
      }
      const [x, y] = cellCentre(canopy, k);
      sx += x * s.data[k]; sy += y * s.data[k]; sw += s.data[k];
    }
    if (radius < rules.minRadius || height > rules.maxHeight || rough < rules.roughness * steps) return;
    kept.set(n, plants.length);
    // The stem stands under the middle of the crown, not under its highest twig.
    plants.push({ x: sx / sw, y: sy / sw, height, radius });
  });
  for (let k = 0; k < owner.length; k++) owner[k] = kept.get(owner[k]) ?? -1;
  return { plants, owner };
}
