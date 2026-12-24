import { describe, expect, it } from 'vitest';
import type { BuildingInfo, Mesh } from '../src/shared/format.ts';
import { distanceToTile, tileAt, tileBounds } from '../src/shared/tiles.ts';
import { Quality } from '../src/quality.ts';
import { findMarkings, rasterise } from '../tools/overlay.ts';
import { splitBuildings, splitGround } from '../tools/tiles.ts';

const grid = { half: 200, size: 100 };
const areaOf = (m: Mesh) => {
  let sum = 0;
  for (let i = 0; i < m.indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => m.indices[i + k] * 3);
    const p = m.positions;
    sum += Math.abs((p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1])) / 2;
  }
  return sum;
};

describe('tiles', () => {
  it('knows which tile a place is in', () => {
    expect(tileAt(grid, -200, -200)).toBe('0_0');
    expect(tileAt(grid, 0, 99.9)).toBe('2_2');
    expect(tileAt(grid, 500, -500)).toBe('3_0');
    expect(tileBounds(grid, '2_1')).toEqual([0, -100, 100, 0]);
    expect(distanceToTile(grid, '0_0', 100, -100)).toBe(200);
    expect(distanceToTile(grid, '2_2', 50, 50)).toBe(0);
  });

  it('cuts buildings at the border without losing roof', () => {
    // A roof of 60 by 60 m around the corner where four tiles meet.
    const mesh: Mesh = { positions: Float32Array.from([-20, -30, 5, 40, -30, 5, 40, 30, 5, -20, 30, 5]), indices: Uint32Array.from([0, 1, 2, 0, 2, 3]), groups: [] };
    const info = [{ id: 'a', walls: [0, 0], roofs: [0, 6] }] as unknown as BuildingInfo[];
    const parts = splitBuildings(mesh, info, grid);
    expect([...parts.keys()].sort()).toEqual(['1_1', '1_2', '2_1', '2_2']);
    expect(areaOf(parts.get('1_1')!.mesh)).toBeCloseTo(600);
    expect(areaOf(parts.get('2_2')!.mesh)).toBeCloseTo(1200);
  });

  it('keeps the bytes that belong to a vertex', () => {
    const mesh: Mesh = {
      positions: Float32Array.from([-9, 1, 0, -1, 1, 0, -1, 9, 0, 1, 1, 0, 9, 1, 0, 9, 9, 0]), indices: Uint32Array.from([0, 1, 2, 3, 4, 5]),
      groups: [{ kind: 'grass', start: 0, count: 6 }], green: Uint8Array.from([1, 2, 3, 4, 5, 6]),
    };
    const parts = splitGround(mesh, grid, () => true);
    expect([...parts.get('2_2')!.green!]).toEqual([4, 5, 6]);
    expect(parts.get('1_2')!.groups).toEqual([{ kind: 'grass', start: 0, count: 3 }]);
  });
});

describe('aerial photo', () => {
  it('finds painted lines but not cars', () => {
    const n = 200;
    const rgb = new Uint8Array(n * n * 4).fill(110);
    const white = (x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgb.fill(225, (y * n + x) * 4, (y * n + x) * 4 + 3); };
    white(20, 50, 80, 52); // 6 m by 20 cm
    white(120, 100, 165, 118); // a white car
    white(30, 150, 31, 151); // a speck
    const found = findMarkings(rgb, new Uint8Array(n * n).fill(1), n, 0.1);
    expect(found[50 * n + 40]).toBe(1);
    expect(found[108 * n + 140]).toBe(0);
    expect(found[150 * n + 30]).toBe(0);
  });

  it('draws the highest surface, north up', () => {
    const quad = (x0: number, y0: number, x1: number, y1: number, z: number) => [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z];
    const mesh: Mesh = { positions: Float32Array.from([...quad(0, 0, 10, 10, 0), ...quad(0, 5, 10, 10, 3)]), indices: Uint32Array.from({ length: 12 }, (_, i) => i), groups: [] };
    const out = new Int32Array(100).fill(-1);
    rasterise(mesh, [{ start: 6, count: 6, value: 2 }, { start: 0, count: 6, value: 1 }], [0, 0, 10, 10], 10, out);
    expect(out[5]).toBe(2);
    expect(out[95]).toBe(1);
  });
});

describe('quality', () => {
  const run = (q: Quality, ms: number, frames: number) => { for (let i = 0; i < frames; i++) q.frame(ms); };
  it('goes down when slow, up when fast, and settles', () => {
    const seen: number[] = [];
    const q = new Quality(2, (r) => seen.push(r));
    expect(q.ratio).toBe(2);
    run(q, 40, 90);
    expect(q.ratio).toBe(1.25);
    for (let i = 0; i < 20; i++) { run(q, 16, 45 * 8); run(q, q.ratio > 1.25 ? 40 : 16, 45); }
    expect(q.ratio).toBe(1.25);
    expect(seen.length).toBeLessThan(12);
  });
  it('ignores a hidden tab', () => {
    const q = new Quality(1, () => { throw new Error('changed'); });
    for (let i = 0; i < 200; i++) q.frame(i % 40 === 0 ? 5000 : 40);
    expect(q.ratio).toBe(1);
  });
});
