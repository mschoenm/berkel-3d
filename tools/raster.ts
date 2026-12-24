/** Height rasters: reading AHN GeoTIFFs, masking, filling holes, sampling. */
import { fromArrayBuffer } from 'geotiff';
import { type Point, type Polygon, bounds } from './geometry.ts';

/** Square cells, row 0 in the south, NaN where nothing was measured. */
export interface Raster {
  x0: number;
  y0: number;
  cell: number;
  nx: number;
  ny: number;
  data: Float32Array;
}

export type Mask = Uint8Array;

export async function readAhn(bytes: Uint8Array, centre: [number, number]): Promise<Raster> {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const image = await (await fromArrayBuffer(buffer)).getImage();
  const nx = image.getWidth();
  const ny = image.getHeight();
  const [left, top] = image.getOrigin();
  const [rx, ry] = image.getResolution();
  if (Math.abs(rx + ry) > 1e-9) throw new Error('height raster: cells are not square');
  const band = (await image.readRasters())[0] as unknown as ArrayLike<number>;
  const data = new Float32Array(nx * ny);
  for (let r = 0; r < ny; r++) {
    for (let c = 0; c < nx; c++) {
      const v = band[r * nx + c];
      // No-data is the largest float; nothing in the Netherlands is beyond this.
      data[(ny - 1 - r) * nx + c] = v > -100 && v < 1000 ? v : NaN;
    }
  }
  return { x0: left - centre[0], y0: top - ny * rx - centre[1], cell: rx, nx, ny, data };
}

export const like = (r: Raster, data: Float32Array): Raster => ({ ...r, data });

/** Marks cells whose centre lies in the polygon. */
export function paint(r: Raster, p: Polygon, mask: Mask, value = 1): void {
  const [, minY, , maxY] = bounds(p);
  const j0 = Math.max(0, Math.floor((minY - r.y0) / r.cell - 0.5));
  const j1 = Math.min(r.ny - 1, Math.ceil((maxY - r.y0) / r.cell));
  for (let j = j0; j <= j1; j++) {
    const y = r.y0 + (j + 0.5) * r.cell;
    const xs: number[] = [];
    for (const ring of p) {
      for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
        const [ax, ay] = ring[i];
        const [bx, by] = ring[k];
        if (ay > y !== by > y) xs.push(((bx - ax) * (y - ay)) / (by - ay) + ax);
      }
    }
    xs.sort((a, b) => a - b);
    for (let s = 0; s + 1 < xs.length; s += 2) {
      const i0 = Math.max(0, Math.ceil((xs[s] - r.x0) / r.cell - 0.5));
      const i1 = Math.min(r.nx - 1, Math.ceil((xs[s + 1] - r.x0) / r.cell - 0.5) - 1);
      for (let i = i0; i <= i1; i++) mask[j * r.nx + i] = value;
    }
  }
}

export function maskOf(r: Raster, polygons: Polygon[]): Mask {
  const m = new Uint8Array(r.nx * r.ny);
  for (const p of polygons) paint(r, p, m);
  return m;
}

export function dilate(r: Raster, m: Mask, steps: number): Mask {
  let cur = m;
  for (let s = 0; s < steps; s++) {
    const next = cur.slice();
    for (let j = 0; j < r.ny; j++) {
      for (let i = 0; i < r.nx; i++) {
        const k = j * r.nx + i;
        if (!cur[k]) continue;
        if (i) next[k - 1] = 1;
        if (i < r.nx - 1) next[k + 1] = 1;
        if (j) next[k - r.nx] = 1;
        if (j < r.ny - 1) next[k + r.nx] = 1;
      }
    }
    cur = next;
  }
  return cur;
}

/** Fills NaN cells smoothly from the cells around them. Measured cells stay as they are. */
export function fillHoles(r: Raster): Raster {
  interface Level { nx: number; ny: number; v: Float64Array; w: Float64Array }
  const levels: Level[] = [];
  const v = new Float64Array(r.data.length);
  const w = new Float64Array(r.data.length);
  for (let k = 0; k < v.length; k++) if (!Number.isNaN(r.data[k])) { v[k] = r.data[k]; w[k] = 1; }
  if (!w.some((x) => x)) throw new Error('height raster has no measured cells');
  levels.push({ nx: r.nx, ny: r.ny, v, w });
  for (let l = levels[0]; l.nx > 1 || l.ny > 1; l = levels[levels.length - 1]) {
    const nx = Math.ceil(l.nx / 2);
    const ny = Math.ceil(l.ny / 2);
    const n: Level = { nx, ny, v: new Float64Array(nx * ny), w: new Float64Array(nx * ny) };
    for (let j = 0; j < l.ny; j++) {
      for (let i = 0; i < l.nx; i++) {
        const k = j * l.nx + i;
        const q = (j >> 1) * nx + (i >> 1);
        n.v[q] += l.v[k] * l.w[k];
        n.w[q] += l.w[k];
      }
    }
    for (let q = 0; q < n.v.length; q++) if (n.w[q]) { n.v[q] /= n.w[q]; n.w[q] = Math.min(1, n.w[q]); }
    levels.push(n);
  }
  for (let s = levels.length - 2; s >= 0; s--) {
    const l = levels[s];
    const up = levels[s + 1];
    const holes: number[] = [];
    for (let j = 0; j < l.ny; j++) {
      for (let i = 0; i < l.nx; i++) {
        const k = j * l.nx + i;
        if (l.w[k]) continue;
        l.v[k] = up.v[(j >> 1) * up.nx + (i >> 1)];
        holes.push(k);
      }
    }
    for (let pass = 0; pass < 24; pass++) {
      for (const k of holes) {
        const i = k % l.nx;
        const j = (k - i) / l.nx;
        let sum = 0;
        let n = 0;
        if (i) { sum += l.v[k - 1]; n++; }
        if (i < l.nx - 1) { sum += l.v[k + 1]; n++; }
        if (j) { sum += l.v[k - l.nx]; n++; }
        if (j < l.ny - 1) { sum += l.v[k + l.nx]; n++; }
        l.v[k] = sum / n;
      }
    }
  }
  return like(r, Float32Array.from(levels[0].v));
}

/** Bilinear between cell centres, clamped at the border. */
export function sample(r: Raster, x: number, y: number): number {
  const u = Math.max(0, Math.min(r.nx - 1, (x - r.x0) / r.cell - 0.5));
  const v = Math.max(0, Math.min(r.ny - 1, (y - r.y0) / r.cell - 0.5));
  const i = Math.min(r.nx - 2, Math.floor(u));
  const j = Math.min(r.ny - 2, Math.floor(v));
  const [s, t] = [u - i, v - j];
  const k = j * r.nx + i;
  const d = r.data;
  return (d[k] * (1 - s) + d[k + 1] * s) * (1 - t) + (d[k + r.nx] * (1 - s) + d[k + r.nx + 1] * s) * t;
}

/** Measured values in the masked cells. */
export function valuesIn(r: Raster, m: Mask): number[] {
  const out: number[] = [];
  for (let k = 0; k < m.length; k++) if (m[k] && !Number.isNaN(r.data[k])) out.push(r.data[k]);
  return out;
}

export function quantile(values: number[], q: number): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

export const cellCentre = (r: Raster, k: number): Point => [
  r.x0 + ((k % r.nx) + 0.5) * r.cell,
  r.y0 + (Math.floor(k / r.nx) + 0.5) * r.cell,
];
