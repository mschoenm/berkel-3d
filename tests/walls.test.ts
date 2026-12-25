import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BuildingInfo, Mesh, Metadata, TileInfo } from '../src/shared/format.ts';
import { nearestOn } from '../tools/addresses.ts';
import { type SlantPhoto, measureLean, roofEdges } from '../tools/slant.ts';
import { roofDetail } from '../tools/roofDetail.ts';
import { settleColours } from '../tools/walls.ts';

/** A block of 10 by 8 m and 8 m high, turned a little. */
const [c, s] = [Math.cos(0.3), Math.sin(0.3)];
const corners = [[-5, -4], [5, -4], [5, 4], [-5, 4]].map(([x, y]) => [x * c - y * s, x * s + y * c]);
const block: Mesh = { positions: Float32Array.from(corners.flatMap(([x, y]) => [x, y, 8])), indices: Uint32Array.from([0, 1, 2, 0, 2, 3]), groups: [] };
const info: BuildingInfo = { id: 'a', year: 1990, roof: 'flat', storeys: 2, ground: 0, top: 8, footprint: 80, walls: [0, 0], roofs: [0, 6] };

describe('walls in aerial photos', () => {
  it('finds how far a building leans', () => {
    const size = 400;
    const photo: SlantPhoto = { name: 'x', size, half: 20, data: new Uint8Array(size * size * 4).fill(90) };
    const [lx, ly] = [0.12, -0.3];
    for (let r = 0; r < size; r++) {
      for (let k = 0; k < size; k++) {
        const [x, y] = [(k + 0.5) / 10 - 20 - lx * 8, 20 - (r + 0.5) / 10 - ly * 8];
        if (Math.abs(x * c + y * s) < 5 && Math.abs(-x * s + y * c) < 4) photo.data.fill(200, (r * size + k) * 4, (r * size + k) * 4 + 3);
      }
    }
    const [lean] = measureLean(photo, [info], [roofEdges(info, block)]);
    expect(Math.abs(lean[0] - lx)).toBeLessThan(0.04);
    expect(Math.abs(lean[1] - ly)).toBeLessThan(0.04);
  });

  it('gives a row one colour, except a painted house', () => {
    const view = (v: number) => [{ colour: [v, v * 0.8, v * 0.6] as [number, number, number], samples: 200 }];
    const out = settleColours([view(0.2), view(0.22), view(0.24), view(0.7), [], []], ['r', 'r', 'r', 'r', 'r', 'alone']);
    expect(new Set([out[0], out[1], out[2], out[4]]).size).toBe(1);
    expect(out[3]).toBeGreaterThan(out[0]!);
    expect(out[5]).toBeUndefined();
  });
});

describe('registers and roofs', () => {
  it('finds the nearest point of a street', () => {
    expect(nearestOn([[[0, 0], [10, 0]], [[0, 9], [10, 9]]], 4, 3)).toEqual({ x: 4, y: 0, distance: 3 });
    expect(nearestOn([], 0, 0).distance).toBe(Infinity);
  });

  it('finds a dormer and a chimney on a sloping roof', () => {
    const roofAt = (x: number, y: number) => (Math.abs(x) < 5 && Math.abs(y) < 5 ? 5 + (5 - Math.abs(y)) * 0.9 : -Infinity);
    const roof: Mesh = { positions: Float32Array.from([-5, -5, 5, 5, -5, 5, 5, 5, 5, -5, 5, 5]), indices: Uint32Array.from([0, 1, 2, 0, 2, 3]), groups: [] };
    const n = 40;
    const dsm = { x0: -10, y0: -10, cell: 0.5, nx: n, ny: n, data: new Float32Array(n * n) };
    dsm.data.forEach((_, k) => {
      const [x, y] = [-9.75 + (k % n) / 2, -9.75 + Math.floor(k / n) / 2];
      const h = roofAt(x, y);
      dsm.data[k] = h === -Infinity ? 0 : x > -1 && x < 1 && y > -3.6 && y < -1.4 ? Math.max(h, 8) : x === 3.75 && y === 0.25 ? h + 1 : h;
    });
    const photo = { width: 1, height: 1, half: 10, data: Uint8Array.from([120, 90, 80, 255]) };
    const found = roofDetail(dsm, photo, roof, [{ ...info, roof: 'slanted', top: 9.5, roofs: [0, 6] }], roofAt);
    expect(found.chimneys).toHaveLength(1);
    expect(found.dormers).toHaveLength(1);
    const { front } = found.dormers[0];
    expect(front.ny).toBeCloseTo(-1, 5);
    expect(front.width).toBeGreaterThan(1.5);
    expect(front.width).toBeLessThan(2.5);
  });

  it('gives nearly every home in the model a front door', () => {
    const read = (f: string) => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8'));
    const tiles: TileInfo[] = (read('metadata.json') as Metadata).tiles.map((t) => read(`tiles/${t}/info.json`));
    const buildings = new Map(tiles.flatMap((t) => t.buildings).map((b) => [b.id, b]));
    const expected = [...buildings.values()].filter((b) => b.homes && b.homes < 4).reduce((sum, b) => sum + Math.min(2, b.homes!), 0);
    const doors = tiles.flatMap((t) => t.facades.openings).filter((o) => o[7] % 4 === 1).length;
    expect(expected).toBeGreaterThan(100);
    expect(doors).toBeGreaterThan(expected * 0.8);
  });
});
