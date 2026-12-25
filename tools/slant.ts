/**
 * Looks at walls in the aerial photos.
 *
 * The photos are corrected for the ground only, so whatever stands higher leans
 * away from the point below the camera, and one side of a building shows.
 * Every year was flown differently; together they show most walls. Here the
 * lean is measured per photo and building, by moving the roof edges of the
 * model until they fall on edges in the photo.
 */
import type { BuildingInfo, Mesh } from '../src/shared/format.ts';

/** One photo of the whole area, pixels in rows from the north. */
export interface SlantPhoto {
  name: string;
  /** Pixels per side. */
  size: number;
  half: number;
  /** RGBA. */
  data: Uint8Array;
}

/** Metres that a point moves in the photo for every metre of height: east, north. */
export type Lean = [east: number, north: number];

interface EdgePoint { x: number; y: number; h: number; nx: number; ny: number }

/** Points along the outline and the folds of a roof. */
export function roofEdges(b: BuildingInfo, mesh: Mesh): EdgePoint[] {
  const p = mesh.positions;
  const edges = new Map<string, { a: number; e: number; normals: number[][] }>();
  const name = (v: number) => [0, 1, 2].map((k) => Math.round(p[v + k] * 20)).join(',');
  for (let i = b.roofs[0]; i < b.roofs[0] + b.roofs[1]; i += 3) {
    const t = [0, 1, 2].map((k) => mesh.indices[i + k] * 3);
    const [u, v] = [1, 2].map((k) => [0, 1, 2].map((c) => p[t[k] + c] - p[t[0] + c]));
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) {
      const [a, e] = [t[k], t[(k + 1) % 3]];
      const [na, ne] = [name(a), name(e)];
      const key = na < ne ? `${na}/${ne}` : `${ne}/${na}`;
      const edge = edges.get(key) ?? { a, e, normals: [] };
      edge.normals.push(n.map((c) => c / l));
      edges.set(key, edge);
    }
  }
  const out: EdgePoint[] = [];
  for (const { a, e, normals: [m, n] } of edges.values()) {
    if (n && m[0] * n[0] + m[1] * n[1] + m[2] * n[2] > 0.95) continue;
    const [dx, dy, dz] = [0, 1, 2].map((k) => p[e + k] - p[a + k]);
    const length = Math.hypot(dx, dy);
    if (length < 0.8) continue;
    const count = Math.ceil(length / 0.3);
    for (let s = 0; s < count; s++) {
      const f = (s + 0.5) / count;
      out.push({ x: p[a] + f * dx, y: p[a + 1] + f * dy, h: p[a + 2] + f * dz - b.ground, nx: dy / length, ny: -dx / length });
    }
  }
  return out;
}

const REACH = 0.48;
const STEPS = 33;
const STEP = (2 * REACH) / (STEPS - 1);

/** Brightness on a log scale, softened, and how it changes to the east and north. */
function gradients({ data, size, half }: SlantPhoto): { gx: Float32Array; gy: Float32Array } {
  let v = new Float32Array(size * size);
  for (let i = 0; i < v.length; i++) v[i] = Math.log(10 + 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2]);
  const passes = Math.max(1, Math.round((size / (2 * half)) * 0.16));
  for (let pass = 0; pass < passes; pass++) {
    for (const d of [1, size]) {
      const next = v.slice();
      for (let i = size; i < v.length - size; i++) next[i] = (v[i - d] + 2 * v[i] + v[i + d]) / 4;
      v = next;
    }
  }
  const gx = new Float32Array(v.length);
  const gy = new Float32Array(v.length);
  for (let i = size; i < v.length - size; i++) { gx[i] = v[i + 1] - v[i - 1]; gy[i] = v[i - size] - v[i + size]; }
  return { gx, gy };
}

/** The lean at every building; neighbours decide together, the building itself refines. */
export function measureLean(photo: SlantPhoto, info: BuildingInfo[], edges: EdgePoint[][]): Lean[] {
  const { size, half } = photo;
  const { gx, gy } = gradients(photo);
  const scale = size / (2 * half);
  const cells = STEPS * STEPS;
  const scores = info.map((b, k) => {
    const s = new Float32Array(cells);
    const points = edges[k];
    if (b.top - b.ground < 4.5 || points.length < 20) return s;
    const reach = REACH * (b.top - b.ground);
    if (points.some((q) => Math.max(Math.abs(q.x), Math.abs(q.y)) + reach >= half)) return s;
    for (let i = 0; i < STEPS; i++) {
      for (let j = 0; j < STEPS; j++) {
        const [lx, ly] = [i * STEP - REACH, j * STEP - REACH];
        let sum = 0;
        for (const q of points) {
          const at = Math.floor((half - q.y - ly * q.h) * scale) * size + Math.floor((q.x + lx * q.h + half) * scale);
          sum += Math.min(0.25, Math.abs(gx[at] * q.nx + gy[at] * q.ny));
        }
        s[i * STEPS + j] = sum;
      }
    }
    const middle = Float32Array.from(s).sort()[cells >> 1] || 1;
    return s.map((v) => v / middle - 1);
  });
  const centres = edges.map((e) => [e.reduce((t, q) => t + q.x, 0) / (e.length || 1), e.reduce((t, q) => t + q.y, 0) / (e.length || 1)]);
  const best = (s: Float32Array, allowed: (i: number, j: number) => boolean): [number, number] => {
    let top = -Infinity;
    let at: [number, number] = [STEPS >> 1, STEPS >> 1];
    for (let i = 1; i < STEPS - 1; i++) {
      for (let j = 1; j < STEPS - 1; j++) {
        if (!allowed(i, j)) continue;
        const k = i * STEPS + j;
        const v = s[k] * 4 + 2 * (s[k - 1] + s[k + 1] + s[k - STEPS] + s[k + STEPS]) + s[k - STEPS - 1] + s[k - STEPS + 1] + s[k + STEPS - 1] + s[k + STEPS + 1];
        if (v > top) { top = v; at = [i, j]; }
      }
    }
    return at;
  };
  return info.map((_, k) => {
    const shared = new Float32Array(cells);
    centres.forEach(([x, y], n) => {
      const w = Math.exp(-((x - centres[k][0]) ** 2 + (y - centres[k][1]) ** 2) / (2 * 25 ** 2));
      if (w > 0.01) for (let c = 0; c < cells; c++) shared[c] += w * scores[n][c];
    });
    const [i0, j0] = best(shared, () => true);
    const [m, own] = [Math.max(...shared) || 1, Math.max(...scores[k]) || 1];
    const both = shared.map((v, c) => v / m + (0.6 * scores[k][c]) / own);
    const [i, j] = best(both, (i, j) => Math.hypot(i - i0, j - j0) < 2.5);
    return [i * STEP - REACH, j * STEP - REACH];
  });
}

export function pixelAt(photo: SlantPhoto, x: number, y: number): number {
  const scale = photo.size / (2 * photo.half);
  const c = Math.floor((x + photo.half) * scale);
  const r = Math.floor((photo.half - y) * scale);
  return c < 0 || r < 0 || c >= photo.size || r >= photo.size ? -1 : (r * photo.size + c) * 4;
}
