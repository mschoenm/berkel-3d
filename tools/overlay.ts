/**
 * Takes from the aerial photo what the other sources do not have: painted road
 * markings, and what lies on roofs (solar panels, skylights, stains). The
 * result is one picture per tile. On the ground, grey means nothing, lighter
 * is paint and darker is a kerb. On roofs it is the colour compared with the
 * rest of that roof side, where grey means the same.
 */
import jpeg from 'jpeg-js';
import type { BuildingInfo, Mesh } from '../src/shared/format.ts';
import type { SurfaceKind } from '../src/shared/surfaces.ts';

export const OVERLAY_PIXELS = 1024;

const ROADS = new Set<SurfaceKind>(['asphalt', 'cycleway', 'pavers']);
/** Paving stones hardly ever have paint, but do have sunny specks that look like it. */
const PAINTED = new Set<SurfaceKind>(['asphalt', 'cycleway']);
const BESIDE = new Set<SurfaceKind>(['tiles', 'grass', 'planting', 'shrubs', 'woodland', 'bank', 'yard', 'semiPaved', 'sand', 'soil']);

type Bounds = [x0: number, y0: number, x1: number, y1: number];

/** Fills `out` with the value of the highest triangle at each pixel. */
export function rasterise(mesh: Mesh, ranges: { start: number; count: number; value: number }[], [x0, , x1, y1]: Bounds, n: number, out: Int32Array, top = new Float32Array(n * n).fill(-Infinity)): Float32Array {
  const p = mesh.positions;
  const scale = n / (x1 - x0);
  for (const { start, count, value } of ranges) {
    for (let i = start; i < start + count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[i + k] * 3);
      const [ax, bx, cx] = [a, b, c].map((v) => (p[v] - x0) * scale - 0.5);
      const [ay, by, cy] = [a, b, c].map((v) => (y1 - p[v + 1]) * scale - 0.5);
      const c0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), c1 = Math.min(n - 1, Math.floor(Math.max(ax, bx, cx)));
      const r0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))), r1 = Math.min(n - 1, Math.floor(Math.max(ay, by, cy)));
      if (c0 > c1 || r0 > r1) continue;
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(d) < 1e-6) continue;
      for (let r = r0; r <= r1; r++) {
        for (let q = c0; q <= c1; q++) {
          const u = ((by - cy) * (q - cx) + (cx - bx) * (r - cy)) / d;
          const v = ((cy - ay) * (q - cx) + (ax - cx) * (r - cy)) / d;
          if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue;
          const z = u * p[a + 2] + v * p[b + 2] + (1 - u - v) * p[c + 2];
          const k = r * n + q;
          if (z < top[k]) continue;
          top[k] = z;
          out[k] = value;
        }
      }
    }
  }
  return top;
}

/** Lowest or highest value within `reach` pixels, first along rows, then columns. */
function extreme(from: Float32Array, n: number, reach: number, highest: boolean): Float32Array {
  const sign = highest ? 1 : -1;
  // Places that can still be the extreme, best first, so each is looked at once.
  const queue = new Int32Array(n);
  const pass = (src: Float32Array, step: number, line: number) => {
    const out = new Float32Array(n * n);
    for (let l = 0; l < n; l++) {
      let [head, tail, next] = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        for (; next <= Math.min(n - 1, i + reach); next++) {
          const v = src[l * line + next * step] * sign;
          while (tail > head && src[l * line + queue[tail - 1] * step] * sign <= v) tail--;
          queue[tail++] = next;
        }
        while (queue[head] < i - reach) head++;
        out[l * line + i * step] = src[l * line + queue[head] * step];
      }
    }
    return out;
  };
  return pass(pass(from, 1, n), n, 1);
}

/** Thin bright shapes on a road: 0 for none to 1 for paint. Cars are too wide. */
export function findMarkings(rgb: Uint8Array, road: Uint8Array, n: number, metresPerPixel: number): Float32Array {
  const light = new Float32Array(n * n);
  for (let i = 0; i < light.length; i++) light[i] = 0.3 * rgb[i * 4] + 0.59 * rgb[i * 4 + 1] + 0.11 * rgb[i * 4 + 2];
  const reach = Math.max(1, Math.round(0.55 / metresPerPixel));
  const background = extreme(extreme(light, n, reach, false), n, reach, true);
  const out = new Float32Array(n * n);
  for (let i = 0; i < out.length; i++) {
    if (!road[i]) continue;
    const [r, g, b] = [rgb[i * 4], rgb[i * 4 + 1], rgb[i * 4 + 2]];
    if (light[i] < 135 || Math.max(r, g, b) - Math.min(r, g, b) > 55) continue;
    out[i] = Math.max(0, Math.min(1, (light[i] / (background[i] + 5) - 1.13) / 0.25));
  }
  // Specks are reflections, manhole covers or sun between leaves.
  const smallest = 0.1 / metresPerPixel ** 2;
  const seen = new Uint8Array(n * n);
  for (let s = 0; s < out.length; s++) {
    if (seen[s] || out[s] <= 0.25) continue;
    const blob = [s];
    let sure = 0;
    seen[s] = 1;
    for (let k = 0; k < blob.length; k++) {
      const at = blob[k];
      if (out[at] > 0.8) sure++;
      const c = at % n;
      for (const [q, ok] of [[at - 1, c > 0], [at + 1, c < n - 1], [at - n, at >= n], [at + n, at < n * (n - 1)]] as const) {
        if (ok && !seen[q] && out[q] > 0.25) { seen[q] = 1; blob.push(q); }
      }
    }
    if (blob.length < smallest || sure < blob.length * 0.25) for (const at of blob) out[at] = 0;
  }
  for (let i = 0; i < out.length; i++) if (!seen[i]) out[i] = 0;
  return out;
}

/** Where a road ends at pavement or grass, as a soft line about 15 cm wide. */
export function findKerbs(road: Uint8Array, beside: (i: number) => boolean, n: number): Float32Array {
  const edge = new Float32Array(n * n);
  for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) {
    const i = y * n + x;
    if (road[i] ? [i - 1, i + 1, i - n, i + n].some((q) => !road[q] && beside(q)) : beside(i) && [i - 1, i + 1, i - n, i + n].some((q) => road[q])) edge[i] = 1;
  }
  // Blurring turns the stair steps of slanting edges into a line.
  const out = new Float32Array(n * n);
  const weights = [1, 2, 3, 2, 1];
  for (let y = 2; y < n - 2; y++) for (let x = 2; x < n - 2; x++) {
    let sum = 0;
    for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) sum += edge[(y + j) * n + x + k] * weights[j + 2] * weights[k + 2];
    out[y * n + x] = Math.max(0, Math.min(1, sum / 81 / 0.4));
  }
  return out;
}

export function makeOverlay(photo: Uint8Array, bounds: Bounds, ground: Mesh, buildings: Mesh, info: BuildingInfo[]): Uint8Array {
  const n = OVERLAY_PIXELS;
  const { data, width, height } = jpeg.decode(photo, { useTArray: true });
  if (width !== n || height !== n) throw new Error(`photo is ${width} x ${height}, expected ${n}`);
  const kinds = new Int32Array(n * n).fill(-1);
  const top = rasterise(ground, ground.groups.map((g, value) => ({ start: g.start, count: g.count, value })), bounds, n, kinds);
  const kindAt = (i: number) => (kinds[i] < 0 ? undefined : ground.groups[kinds[i]].kind);

  // One number per roof side: the building and the direction it faces.
  const sides = new Map<string, number>();
  const ranges: { start: number; count: number; value: number }[] = [];
  const p = buildings.positions;
  info.forEach((b, k) => {
    for (let i = b.roofs[0]; i < b.roofs[0] + b.roofs[1]; i += 3) {
      const [q, r, s] = [0, 1, 2].map((c) => buildings.indices[i + c] * 3);
      const u = [0, 1, 2].map((c) => p[r + c] - p[q + c]);
      const v = [0, 1, 2].map((c) => p[s + c] - p[q + c]);
      const m = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...m) || 1;
      const key = `${k}/${Math.round((m[0] / l) * 5)}/${Math.round((m[1] / l) * 5)}`;
      if (!sides.has(key)) sides.set(key, sides.size);
      ranges.push({ start: i, count: 3, value: sides.get(key)! });
    }
  });
  const roof = new Int32Array(n * n).fill(-1);
  rasterise(buildings, ranges, bounds, n, roof, top.slice());

  const levels = Array.from({ length: sides.size }, () => [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]);
  for (let i = 0; i < roof.length; i++) if (roof[i] >= 0) for (let c = 0; c < 3; c++) levels[roof[i]][c][data[i * 4 + c]]++;
  const typical = levels.map((side) => side.map((h) => {
    const half = h.reduce((t, v) => t + v, 0) / 2;
    let [sum, v] = [0, 0];
    while (v < 255 && (sum += h[v]) < half) v++;
    return Math.max(v, 30);
  }));

  const road = new Uint8Array(n * n);
  for (let i = 0; i < road.length; i++) if (roof[i] < 0 && ROADS.has(kindAt(i)!)) road[i] = 1;
  const painted = road.map((v, i) => (v && PAINTED.has(kindAt(i)!) ? 1 : 0));
  const paint = findMarkings(data as Uint8Array, painted, n, (bounds[2] - bounds[0]) / n);

  const kerb = findKerbs(road, (i) => BESIDE.has(kindAt(i)!), n);

  const out = new Uint8Array(n * n * 4).fill(128);
  for (let i = 0; i < roof.length; i++) {
    out[i * 4 + 3] = 255;
    if (roof[i] >= 0) {
      const usual = typical[roof[i]];
      const ratio = [0, 1, 2].map((c) => data[i * 4 + c] / usual[c]);
      const grey = (ratio[0] + ratio[1] + ratio[2]) / 3;
      // Differences on a shaded roof side are mostly noise.
      const trust = Math.max(0.25, Math.min(1, (usual[0] + usual[1] + usual[2] - 120) / 120));
      for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(128 * Math.max(0.3, Math.min(1.6, 1 + (grey + (ratio[c] - grey) * 0.6 - 1) * trust)));
    }
    else if (paint[i] > 0) out.fill(128 + Math.round(paint[i] * 127), i * 4, i * 4 + 3);
    else if (kerb[i] > 0.05) out.fill(Math.round(128 - 118 * Math.min(1, kerb[i])), i * 4, i * 4 + 3);
  }
  return jpeg.encode({ data: out, width: n, height: n }, 82).data;
}
