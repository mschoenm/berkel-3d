/** Reads colours from the aerial photo. The photo itself is not published. */
import jpeg from 'jpeg-js';
import type { BuildingInfo, Mesh } from '../src/shared/format.ts';

export interface Photo {
  width: number;
  height: number;
  /** RGBA, row 0 in the north. */
  data: Uint8Array;
  half: number;
}

export function readPhoto(bytes: Uint8Array, half: number): Photo {
  const { width, height, data } = jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 1024 });
  return { width, height, data, half };
}

export function colourAt(p: Photo, x: number, y: number): [number, number, number] {
  const c = Math.max(0, Math.min(p.width - 1, Math.floor(((x + p.half) / (2 * p.half)) * p.width)));
  const r = Math.max(0, Math.min(p.height - 1, Math.floor(((p.half - y) / (2 * p.half)) * p.height)));
  const k = (r * p.width + c) * 4;
  return [p.data[k], p.data[k + 1], p.data[k + 2]];
}

/** 0 for paving, 1 for grass and leaves. Uses the hue, so it also works in shade. */
export function greenAt(p: Photo, x: number, y: number, reach = 0.5): number {
  let [r, g, b] = [0, 0, 0];
  for (const dx of [-reach, 0, reach]) {
    for (const dy of [-reach, 0, reach]) {
      const c = colourAt(p, x + dx, y + dy);
      r += c[0]; g += c[1]; b += c[2];
    }
  }
  const excess = (2 * g - r - b) / Math.max(1, r + g + b);
  return Math.max(0, Math.min(1, (excess - 0.015) / 0.075));
}

export function greenness(p: Photo, positions: Float32Array): Uint8Array {
  const out = new Uint8Array(positions.length / 3);
  // Steps of 16 keep the file small; the viewer blends between vertices.
  for (let i = 0; i < out.length; i++) out[i] = Math.min(255, Math.round(greenAt(p, positions[i * 3], positions[i * 3 + 1]) * 16) * 16);
  return out;
}

/** The typical colour of each roof, leaving out shaded parts and bright spots. */
export function roofColours(p: Photo, mesh: Mesh, info: BuildingInfo[]): void {
  for (const b of info) {
    const seen: [number, number, number][] = [];
    for (let i = b.roofs[0]; i < b.roofs[0] + b.roofs[1]; i += 3) {
      const [a, c, d] = [0, 1, 2].map((k) => mesh.indices[i + k] * 3).map((v) => [mesh.positions[v], mesh.positions[v + 1]]);
      const area = Math.abs((c[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (c[1] - a[1])) / 2;
      const n = Math.min(400, Math.ceil(area * 2));
      for (let s = 0; s < n; s++) {
        // An even spread over the triangle.
        let u = (s * 0.754877666) % 1;
        let v = (s * 0.569840291) % 1;
        if (u + v > 1) { u = 1 - u; v = 1 - v; }
        const [x, y] = [a[0] + u * (c[0] - a[0]) + v * (d[0] - a[0]), a[1] + u * (c[1] - a[1]) + v * (d[1] - a[1])];
        if (Math.abs(x) < p.half && Math.abs(y) < p.half) seen.push(colourAt(p, x, y));
      }
    }
    if (seen.length < 12) continue;
    seen.sort((q, r) => q[0] + q[1] + q[2] - (r[0] + r[1] + r[2]));
    const part = seen.slice(Math.floor(seen.length * 0.5), Math.ceil(seen.length * 0.8));
    const mean = [0, 1, 2].map((k) => Math.round(part.reduce((t, c) => t + c[k], 0) / part.length));
    b.roofColour = (mean[0] << 16) | (mean[1] << 8) | mean[2];
  }
}
