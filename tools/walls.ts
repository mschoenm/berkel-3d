/** Measures the colour of walls in the slanted views of `slant.ts`. */
import { type Wall, wallsOf } from '../src/shared/walls.ts';
import type { BuildingInfo, Mesh } from '../src/shared/format.ts';
import { type Raster, sample } from './raster.ts';
import { type SlantPhoto, measureLean, pixelAt, roofEdges } from './slant.ts';

type Rgb = [number, number, number];

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => (v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const toHex = (c: Rgb) => c.reduce((hex, v) => (hex << 8) | Math.max(0, Math.min(255, Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)))), 0);
const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];

/** How much light white paint gives back. */
const WHITE = 0.78;
/** The same for the grey paving of streets, as the photos show it beside white paint. */
const PAVING = 0.3;

/**
 * Every photo has its own exposure, tint and haze. The brightest things that
 * are not blown out are white cars, frames and markings. The darkest are deep
 * shade, where the photo shows little but blue haze.
 */
export function balance(photo: SlantPhoto): (at: number) => Rgb {
  const { data } = photo;
  const seen: { light: number; at: number }[] = [];
  const step = Math.max(1, Math.floor(data.length / 4 / 400_000)) * 4;
  for (let at = 0; at < data.length; at += step) {
    if (Math.max(data[at], data[at + 1], data[at + 2]) < 250) seen.push({ at, light: 0.2126 * data[at] + 0.7152 * data[at + 1] + 0.0722 * data[at + 2] });
  }
  seen.sort((p, q) => p.light - q.light);
  const mean = (from: number, to: number): Rgb => {
    const part = seen.slice(Math.floor(from * seen.length), Math.floor(to * seen.length) + 1);
    return [0, 1, 2].map((c) => part.reduce((t, { at }) => t + LINEAR[data[at + c]], 0) / part.length) as Rgb;
  };
  const [dark, white] = [mean(0, 0.005), mean(0.99, 0.998)];
  return (at) => [0, 1, 2].map((c) => Math.max(0, ((LINEAR[data[at + c]] - 0.8 * dark[c]) / (white[c] - 0.8 * dark[c])) * WHITE)) as Rgb;
}

/** Points on the walls that stand free, away from edges, eaves and the plants at their foot. */
function wallPoints(walls: Wall[], b: BuildingInfo, surface: Raster) {
  const out: { x: number; y: number; z: number; nx: number; ny: number; wall: number }[] = [];
  for (const [wall, w] of walls.entries()) {
    if (w.u1 - w.u0 < 2) continue;
    for (let u = w.u0 + 0.5; u < w.u1 - 0.4; u += 0.3) {
      const [x, y] = [w.nx * w.d - w.ny * u, w.ny * w.d + w.nx * u];
      if (sample(surface, x + w.nx * 0.9, y + w.ny * 0.9) > b.ground + 2.6) continue;
      const tops = w.triangles.flatMap(([ax, az, bx, bz, cx, cz]) => [[ax, az, bx, bz], [bx, bz, cx, cz], [cx, cz, ax, az]]
        .filter(([p, , q]) => p > u !== q > u).map(([p, pz, q, qz]) => pz + ((qz - pz) * (u - p)) / (q - p)));
      const top = Math.max(...tops);
      // Roofs reach over the wall and gutters hang on it.
      for (let z = b.ground + 1.5; z < top - 0.9; z += 0.3) out.push({ x, y, z, nx: w.nx, ny: w.ny, wall });
    }
  }
  return out;
}

/** One wall in one photo. */
export interface WallView { colour: Rgb; samples: number }

/** The colour of a set of views, going by the sunniest. */
export function colourOf(views: WallView[]): Rgb | null {
  const total = views.reduce((t, v) => t + v.samples, 0);
  if (total < 40) return null;
  const sorted = [...views].sort((a, b) => luminance(b.colour) - luminance(a.colour));
  // Leave out the very brightest: awnings, reflections, white window frames.
  const [from, to] = [total * 0.1, total * 0.55];
  const sum: Rgb = [0, 0, 0];
  let seen = 0;
  for (const v of sorted) {
    const part = Math.max(0, Math.min(seen + v.samples, to) - Math.max(seen, from));
    for (let c = 0; c < 3; c++) sum[c] += (v.colour[c] * part) / (to - from);
    seen += v.samples;
  }
  return sum;
}

/**
 * Houses built together share their brick: `groups` names such a set per
 * building. A house keeps its own colour only where it is clearly lighter or
 * darker than the set, such as one that was painted.
 */
export function settleColours(views: WallView[][], groups: string[]): (number | undefined)[] {
  const shared = new Map<string, Rgb | null>();
  for (const g of new Set(groups)) {
    const own = views.filter((_, k) => groups[k] === g).map(colourOf).filter((c) => c !== null);
    shared.set(g, own.length ? ([0, 1, 2].map((c) => median(own.map((o) => o[c]))) as Rgb) : null);
  }
  return views.map((list, k) => {
    const own = colourOf(list);
    const all = shared.get(groups[k]);
    if (!own) return all ? toHex(all) : undefined;
    const ratio = luminance(own) / luminance(all!);
    const enough = list.reduce((t, v) => t + v.samples, 0) > 150;
    return toHex(enough && (ratio > 1.7 || ratio < 0.5) ? own : all!);
  });
}

/** Reads the walls of every building in every photo. */
export async function measureWalls(
  photos: AsyncIterable<SlantPhoto>, mesh: Mesh, info: BuildingInfo[], surface: Raster,
): Promise<WallView[][]> {
  const edges = info.map((b) => roofEdges(b, mesh));
  const points = info.map((b) => wallPoints(wallsOf(mesh, b.walls), b, surface));
  const views: WallView[][] = info.map(() => []);
  for await (const photo of photos) {
    const colourAt = balance(photo);
    const leans = measureLean(photo, info, edges);
    info.forEach((b, k) => {
      const [lx, ly] = leans[k];
      const lit = new Map<number, Rgb[]>();
      for (const p of points[k]) {
        // The wall faces the camera when it leans away from its own front.
        if (-(lx * p.nx + ly * p.ny) < 0.1) continue;
        const h = p.z - b.ground;
        const i = pixelAt(photo, p.x + lx * h, p.y + ly * h);
        if (i < 0) continue;
        const c = colourAt(i);
        // Shade is dark and blue, and brick is not. Only sunlit places tell the colour.
        const light = luminance(c) / PAVING;
        if (light < 0.18 || c[2] > (light < 0.8 ? 1 : 1.06) * c[0]) continue;
        // Leaves.
        if (c[1] > 1.1 * c[0] && c[1] > 1.1 * c[2]) continue;
        let hidden = false;
        for (let up = 0.5; up < 10 && !hidden; up += 0.5) {
          hidden = sample(surface, p.x + p.nx * 0.8 - lx * up, p.y + p.ny * 0.8 - ly * up) > p.z + up + 0.3;
        }
        if (hidden) continue;
        const list = lit.get(p.wall) ?? [];
        list.push(c);
        lit.set(p.wall, list);
      }
      for (const list of lit.values()) {
        if (list.length >= 10) views[k].push({ colour: [0, 1, 2].map((c) => median(list.map((v) => v[c]))) as Rgb, samples: list.length });
      }
    });
  }
  return views;
}
