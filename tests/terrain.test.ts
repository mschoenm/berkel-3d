import { describe, expect, it } from 'vitest';
import type { BgtSurface } from '../tools/bgt.ts';
import { type Polygon, contains, cutByGrid, ringArea } from '../tools/geometry.ts';
import { buildGround } from '../tools/ground.ts';
import { buildHeights, fitPlane, flattest } from '../tools/heights.ts';
import { type Raster, fillHoles, maskOf, sample } from '../tools/raster.ts';

const raster = (half: number, f: (x: number, y: number) => number): Raster => {
  const n = half * 4;
  const data = Float32Array.from({ length: n * n }, (_, k) => f(-half + ((k % n) + 0.5) / 2, -half + (Math.floor(k / n) + 0.5) / 2));
  return { x0: -half, y0: -half, cell: 0.5, nx: n, ny: n, data };
};
const box = (x0: number, y0: number, x1: number, y1: number): Polygon => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]];
const surface = (collection: BgtSurface['collection'], kind: BgtSurface['kind'], polygon: Polygon, level = 0): BgtSurface => ({ id: `${collection}${polygon}`, collection, kind, polygon, level, role: '' });
const area = (rings: ArrayLike<ArrayLike<number>>[]) => rings.reduce((t, r) => t + ringArea(r), 0);

describe('cutting surfaces', () => {
  it('keeps the area of a shape with a hole', () => {
    const p: Polygon = [[[-3.3, -2.2], [4.7, -3.1], [3.9, 4.4], [0.2, 1.3], [-2.8, 3.6]], [[0.1, -1], [0.3, 0.4], [1.7, 0.2]]];
    const pieces = cutByGrid(p, 10, 1);
    expect(area(pieces)).toBeCloseTo(ringArea(p[0]) - Math.abs(ringArea(p[1])), 5);
    expect(pieces.every((r) => ringArea(r) > 0)).toBe(true);
    expect(contains(p, 0.7, -0.1)).toBe(false);
  });

  it('stops at the border of the area', () => expect(area(cutByGrid(box(-20, -1, 20, 1), 5, 1))).toBeCloseTo(20, 6));
});

describe('height rasters', () => {
  it('fills holes without touching measurements', () => {
    const r = raster(8, (x, y) => (Math.hypot(x, y) < 3 ? NaN : x * 0.1));
    const f = fillHoles(r);
    r.data.forEach((v, k) => { if (!Number.isNaN(v)) expect(f.data[k]).toBe(v); });
    expect(sample(f, 0, 0)).toBeCloseTo(0, 1);
    expect(sample(f, 2, 0)).toBeCloseTo(0.2, 1);
  });

  it('paints cells by their centre', () => {
    const m = maskOf(raster(4, () => 0), [box(-1, -1, 1, 2)]);
    expect(m.reduce((a, b) => a + b, 0)).toBe(4 * 6);
  });

  it('finds a flat water level between stray values', () => {
    const f = flattest([-2.21, -2.2, -2.19, -2.2, -2.18, -1.2, -0.4, -2.7]);
    expect(f.level).toBeCloseTo(-2.2, 2);
    expect(f.share).toBeCloseTo(5 / 8);
  });

  it('fits a deck through railings', () => {
    const points: [number, number, number][] = [];
    for (let x = 0; x < 10; x++) for (let y = 0; y < 5; y++) points.push([x, y, 1 + 0.05 * x + (y === 0 ? 1.1 : 0)]);
    expect(fitPlane(points)(5, 2)).toBeCloseTo(1.25, 2);
  });
});

/** Ground at 0, a canal along y, a bridge over it, and a road that dives under y = 0. */
describe('ground', () => {
  const half = 24;
  const canal = box(10, -30, 16, 30);
  const deck = box(9.5, 5, 16.5, 8);
  const slope = (y: number) => (y < -3 ? -4 + (-3 - y) * 0.2 : y > 3 ? -4 + (y - 3) * 0.2 : 0);
  const dtm = raster(half + 10, (x, y) => (x > 10 && x < 16 ? NaN : x > -12 && x < -8 && Math.abs(y) < 23 ? Math.min(0, slope(y)) : 0));
  const dsm = raster(half + 10, (x, y) => (x > 9.5 && x < 16.5 && y > 5 && y < 8 ? 0.3 : 0));
  const surfaces = [
    surface('waterdeel', 'water', canal),
    surface('begroeidterreindeel', 'grass', box(-8, -30, 10, 30)),
    surface('begroeidterreindeel', 'grass', box(16, -30, 30, 30)),
    surface('wegdeel', 'asphalt', box(-12, 3, -8, 30)),
    surface('wegdeel', 'asphalt', box(-12, -30, -8, -3)),
    surface('wegdeel', 'pavers', box(-12, -3, -8, 3)),
    surface('begroeidterreindeel', 'grass', box(-30, -30, -12, 30)),
    surface('tunneldeel', 'concrete', box(-12, -3, -8, 3), -1),
    surface('wegdeel', 'asphalt', box(-12, -3, -8, 3), -1),
    surface('overbruggingsdeel', 'concrete', deck, 1),
  ];
  const heights = buildHeights(dtm, dsm, surfaces, half, 1);

  it('lets ramps dive and keeps the road above the tunnel', () => {
    expect(heights.ramps.size).toBe(2);
    expect(heights.ground(-10, 0)).toBeCloseTo(0, 1);
    expect(heights.sunken(-10, 0)).toBeCloseTo(-4, 0);
    expect(heights.sunken(-10, 13)).toBeCloseTo(-2, 1);
    // Beside the ramp the ground stays up.
    expect(heights.ground(-7, 5)).toBeCloseTo(0, 1);
  });

  it('puts the bridge at its measured height, meeting the road at the ends', () => {
    expect(heights.decks[0].at(13, 6.5)).toBeCloseTo(0.3, 1);
    expect(heights.decks[0].at(9.5, 6.5)).toBeCloseTo(0, 1);
  });

  it('covers the whole square once, seen from above', () => {
    const mesh = buildGround(surfaces, [], heights, half, 1).build();
    let sum = 0;
    for (const g of mesh.groups) {
      if (!['grass', 'asphalt', 'pavers', 'water'].includes(g.kind)) continue;
      for (let i = g.start; i < g.start + g.count; i += 3) {
        const t = [0, 1, 2].map((k) => { const v = mesh.indices[i + k] * 3; return [mesh.positions[v], mesh.positions[v + 1]]; });
        sum += ringArea(t);
      }
    }
    expect(sum).toBeCloseTo((2 * half) ** 2 + 4 * 6, 1); // plus the tunnel floor
  });

  it('lays two rails per track', () => {
    const rails = buildGround([], [{ id: 't', level: 0, role: '', line: [[-10, 0], [10, 0]] }], heights, half, 1);
    expect(rails.count('rail')).toBe(5 * 2 * 3 * 2); // 5 pieces, 2 rails, 3 faces, 2 triangles
  });
});

it('keeps a viaduct level over low land', () => {
  // A bank on both sides, 5 m above the land between them.
  const low = (x: number) => Math.abs(x) < 10;
  const dtm = raster(30, (x) => (low(x) ? -5 : 0));
  const dsm = raster(30, (x, y) => (low(x) && Math.abs(y) > 1 ? -5 : 0));
  const h = buildHeights(dtm, dsm, [
    surface('begroeidterreindeel', 'grass', box(-30, -30, 30, 30)),
    surface('overbruggingsdeel', 'concrete', box(-10.5, -1, 10.5, 1), 1),
  ], 20, 1);
  for (const [x, y] of [[0, 0], [0, 0.9], [-6, -0.9], [9, 0.9]]) expect(h.decks[0].at(x, y)).toBeCloseTo(0, 1);
});
