import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { tileAt, tileBounds } from '../src/shared/tiles.ts';
import { surroundings } from '../src/player/solids.ts';
import { decodeMesh, type Mesh, type Metadata, type TileInfo } from '../src/shared/format.ts';
import { boundaryRuns, dropSatellites, parkingBays, smallestBox } from '../tools/objects.ts';
import { greenAt } from '../tools/photo.ts';
import type { Raster } from '../tools/raster.ts';
import { findPlants } from '../tools/vegetation.ts';

describe('trees from height data', () => {
  const n = 80;
  const crown = (x: number, y: number, cx: number, cy: number, h: number, r: number) => {
    const d = Math.hypot(x - cx, y - cy);
    // Leaves are rough: every other cell looks a bit deeper into the crown.
    return d < r ? h * (1 - 0.5 * (d / r) ** 2) - ((Math.round(x * 2) + Math.round(y * 2)) % 2 ? 0.8 : 0) : 0;
  };
  const r: Raster = { x0: -20, y0: -20, cell: 0.5, nx: n, ny: n, data: new Float32Array(n * n) };
  r.data.forEach((_, k) => {
    const [x, y] = [-20 + ((k % n) + 0.5) / 2, -20 + (Math.floor(k / n) + 0.5) / 2];
    const shed = x > 12 && x < 16 && y > 12 && y < 16 ? 4 : 0;
    const pole = Math.abs(x - 0.25) < 0.1 && Math.abs(y + 14.75) < 0.1 ? 7 : 0;
    r.data[k] = Math.max(crown(x, y, -8, 0, 12, 4), crown(x, y, 6, 3, 6, 2), shed, pole);
  });
  const { plants } = findPlants(r, new Uint8Array(n * n).fill(1), { minHeight: 3.2, maxHeight: 40, reach: (h) => 1.1 + h * 0.2, minRadius: 0.95, maxRadius: 7, roughness: 0.3 });

  it('finds place, height and crown, but no sheds or lamp posts', () => {
    expect(plants).toHaveLength(2);
    const [big, small] = plants;
    expect(Math.hypot(big.x + 8, big.y)).toBeLessThan(0.6);
    expect(big.height).toBeCloseTo(12, 0);
    expect(big.radius).toBeGreaterThan(3);
    expect(Math.hypot(small.x - 6, small.y - 3)).toBeLessThan(0.6);
  });

  it('drops branches of a big tree', () => {
    const big = { x: 0, y: 0, height: 12, radius: 4 };
    expect(dropSatellites([big, { x: 4, y: 0, height: 6, radius: 1 }, { x: 9, y: 0, height: 6, radius: 1 }])).toHaveLength(2);
  });
});

describe('placing', () => {
  it('finds the smallest box around a rotated rectangle', () => {
    const [c, s] = [Math.cos(0.5), Math.sin(0.5)];
    const b = smallestBox([[-6, -1], [6, -1], [6, 1], [-6, 1]].map(([x, y]) => [x * c - y * s + 3, x * s + y * c]));
    expect([b.x, b.y, b.long, b.short].map((v) => Math.round(v * 100) / 100)).toEqual([3, 0, 12, 2]);
    expect(Math.abs(Math.sin(b.angle - 0.5))).toBeLessThan(1e-6);
  });

  it('puts cars side by side in deep bays and end to end along a street', () => {
    expect(parkingBays([[[0, 0], [10, 0], [10, 5], [0, 5]]])).toHaveLength(4);
    const street = parkingBays([[[0, 0], [18, 0], [18, 2], [0, 2]]]);
    expect(street).toHaveLength(3);
    expect(Math.abs(Math.sin(street[0].angle))).toBeLessThan(1e-6);
  });

  it('keeps only the part of a boundary where something stands', () => {
    const runs = boundaryRuns([0, 0], [20, 0], (x) => (x > 5 && x < 12 ? 1.8 : 0));
    expect(runs).toHaveLength(1);
    expect(runs[0].a[0]).toBeCloseTo(5.5);
    expect(runs[0].b[0]).toBeCloseTo(11.5);
    expect(runs[0].height).toBeCloseTo(1.8);
  });

  it('tells grass from paving', () => {
    const photo = (c: number[]) => ({ width: 1, height: 1, half: 1, data: Uint8Array.from([...c, 255]) });
    expect(greenAt(photo([80, 110, 60]), 0, 0)).toBe(1);
    expect(greenAt(photo([20, 28, 15]), 0, 0)).toBe(1); // in the shade
    expect(greenAt(photo([140, 135, 130]), 0, 0)).toBe(0);
  });
});

describe('the committed model', () => {
  const file = (name: string) => readFileSync(new URL(`../public/data/${name}`, import.meta.url));
  const mesh = (name: string): Mesh => {
    const b = gunzipSync(file(name));
    return decodeMesh(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  };
  const { tiles } = JSON.parse(file('metadata.json').toString()) as Metadata;
  const all = tiles.map((t) => ({
    ground: mesh(`tiles/${t}/ground.bin`), buildings: mesh(`tiles/${t}/buildings.bin`), info: JSON.parse(file(`tiles/${t}/info.json`).toString()) as TileInfo,
  }));
  const views = all.map((t) => surroundings(t.ground, t.buildings));
  const roofAt = (x: number, y: number) => Math.max(...views.map((v) => v.roofAt(x, y)));

  it('has no trees or cars inside buildings', () => {
    for (const { info } of all) for (const [x, y] of [...info.objects.trees, ...info.objects.cars]) expect(roofAt(x, y)).toBe(-Infinity);
  });

  it('gives houses doors, and no windows behind a neighbour', () => {
    let doors = 0;
    const houses = new Set(all.flatMap((t) => t.info.buildings).filter((b) => b.top - b.ground > 6).map((b) => b.id)).size;
    for (const { info } of all) {
      for (const [x, y, z, nx, ny, , , kind] of info.facades.openings) {
        if (kind === 1) doors++;
        expect(roofAt(x + nx * 0.5, y + ny * 0.5)).toBeLessThan(z + 0.5);
      }
    }
    expect(doors / houses).toBeGreaterThan(0.85);
  });

  it('keeps everything of a tile in or near that tile', () => {
    const grid = { half: 200, size: 100 };
    tiles.forEach((name, i) => {
      for (const o of [...all[i].info.objects.trees, ...all[i].info.objects.cars]) expect(tileAt(grid, o[0], o[1])).toBe(name);
      const p = all[i].buildings.positions;
      const [x0, y0, x1, y1] = tileBounds(grid, name);
      // Only the outermost tiles hold parts of buildings beyond their border.
      for (let k = 0; k < p.length; k += 3) {
        if (x0 > -200) expect(p[k]).toBeGreaterThan(x0 - 0.02);
        if (x1 < 200) expect(p[k]).toBeLessThan(x1 + 0.02);
        if (y0 > -200) expect(p[k + 1]).toBeGreaterThan(y0 - 0.02);
        if (y1 < 200) expect(p[k + 1]).toBeLessThan(y1 + 0.02);
      }
    });
  });
});
