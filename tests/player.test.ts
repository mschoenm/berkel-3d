/** Moves through the committed model, using the same code as the site. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeMesh, type BuildingInfo } from '../src/shared/format.ts';
import { Player, EYE } from '../src/player/player.ts';
import { closestPoint } from '../src/player/triangles.ts';
import { createSolids } from '../src/player/solids.ts';

const file = (name: string) => new URL(`../public/data/${name}`, import.meta.url);
const mesh = (name: string) => {
  const b = gunzipSync(readFileSync(file(name)));
  return decodeMesh(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
};
const buildings = mesh('buildings.bin');
const info = JSON.parse(readFileSync(file('buildings.json'), 'utf8')) as BuildingInfo[];
const { area } = JSON.parse(readFileSync(file('metadata.json'), 'utf8'));
const solids = createSolids(mesh('ground.bin'), buildings, new Float32Array(), area.radius);
const still = { right: 0, ahead: 0, up: 0, fast: false };

function walkerAt(east: number, north: number, y = 100): Player {
  const p = new Player(solids);
  p.place(east, y, -north);
  p.setFlying(false);
  return p;
}

/** Walks straight towards a point for a number of seconds, at 60 frames per second. */
function walkTo(p: Player, east: number, north: number, seconds: number): void {
  for (let i = 0; i < seconds * 60; i++) {
    const [dx, dn] = [east - p.x, north + p.z];
    if (Math.hypot(dx, dn) < 0.3) return;
    p.yaw = Math.atan2(-dx, dn);
    p.update({ ...still, ahead: 1 }, 1 / 60);
  }
}
const inside = (p: Player) => solids.buildings.heightsAt(p.x, p.z).some((h) => h > p.y);

describe('walking in the model', () => {
  it('stands on the ground', () => {
    const p = walkerAt(-70, -90);
    expect(p.flying).toBe(false);
    expect(p.y - EYE).toBeGreaterThan(-6);
    expect(p.y - EYE).toBeLessThan(-3);
  });

  it('lands beside water, not in it', () => {
    const p = walkerAt(-110, 60);
    expect(p.flying).toBe(false);
    expect(solids.water.heightsAt(p.x, p.z)).toEqual([]);
  });

  it('does not enter buildings from any side', () => {
    let tried = 0;
    for (const b of info.filter((_, i) => i % 6 === 0)) {
      const v = buildings.indices[b.roofs[0]] * 3;
      const [east, north] = [buildings.positions[v], buildings.positions[v + 1]];
      if (Math.abs(east) > area.radius - 20 || Math.abs(north) > area.radius - 20) continue;
      for (let a = 0; a < 4; a++) {
        const p = walkerAt(east + Math.cos(a * 1.57) * 12, north + Math.sin(a * 1.57) * 12);
        walkTo(p, east, north, 10);
        expect(inside(p), `${b.id} from side ${a}`).toBe(false);
        tried++;
      }
    }
    expect(tried).toBeGreaterThan(100);
  });
});

describe('the underpass and bridges', () => {
  it('can be walked through under the road, from end to end', () => {
    const p = walkerAt(-67, 9);
    walkTo(p, -58, 35, 30);
    expect(p.y - EYE).toBeLessThan(-5.5); // the road above is at about -2
    walkTo(p, -43.5, 71, 40);
    walkTo(p, -30, 98, 40);
    expect(Math.hypot(p.x + 30, -p.z - 98)).toBeLessThan(1);
    expect(p.y - EYE).toBeGreaterThan(-4.5);
  });

  it('crosses the footbridge but not the canal beside it', () => {
    const p = walkerAt(-49.5, 32, 0);
    walkTo(p, -46, 47, 30);
    expect(-p.z).toBeGreaterThan(45);
    const q = walkerAt(-20, 25, 0);
    walkTo(q, -14, 48, 20);
    expect(-q.z).toBeLessThan(40);
    expect(solids.water.heightsAt(q.x, q.z)).toEqual([]);
  });
});

describe('flying', () => {
  it('is stopped by roofs, walls and the ground', () => {
    const p = new Player(solids);
    const v = buildings.indices[info[40].roofs[0]] * 3;
    p.place(buildings.positions[v] + 0.5, info[40].top + 20, -buildings.positions[v + 1]);
    for (let i = 0; i < 600; i++) p.update({ ...still, up: -1, fast: true }, 1 / 60);
    expect(Math.min(...[...solids.floor.heightsAt(p.x, p.z), ...solids.water.heightsAt(p.x, p.z)].map((h) => p.y - h))).toBeGreaterThan(0.25);
    expect(inside(p)).toBe(false);
  });
});

it('does not fly out through a tunnel ceiling', () => {
  const p = new Player(solids);
  p.place(-52, -5.5, -50);
  for (let i = 0; i < 120; i++) p.update({ ...still, up: 1, fast: true }, 1 / 60);
  expect(p.y).toBeLessThan(-3.5);
});

it('finds the closest point on faces, edges and corners', () => {
  const t = [0, 0, 0, 4, 0, 0, 0, 0, 4];
  expect(closestPoint(t, 0, 1, 3, 1)).toEqual([1, 0, 1]);
  expect(closestPoint(t, 0, 2, 0, -5)).toEqual([2, 0, 0]);
  expect(closestPoint(t, 0, -1, 1, -1)).toEqual([0, 0, 0]);
  expect(closestPoint(t, 0, 4, 0, 4)).toEqual([2, 0, 2]);
});
