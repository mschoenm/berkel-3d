/** Converts 3DBAG LoD 2.2 solids to a triangle mesh plus facts per building. */
import earcut from 'earcut';
import type { BuildingInfo, Mesh } from '../src/shared/format.ts';
import { type Area, rdToLocal } from '../src/shared/coordinates.ts';
import type { Point3 } from './mesh.ts';
import type { CityFeature, Sources } from './sources.ts';

/** Triangles of a planar face with holes, keeping its winding. */
export function triangulateFace(rings: Point3[][]): Point3[] {
  // Newell's method gives a stable normal for any planar ring.
  let [nx, ny, nz] = [0, 0, 0];
  const r = rings[0];
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const [ax, ay, az] = [Math.abs(nx), Math.abs(ny), Math.abs(nz)];
  if (ax + ay + az < 1e-9) return [];
  // Drop the dominant axis, in an order that keeps the winding.
  const flat: (p: Point3) => [number, number] =
    az >= ax && az >= ay ? (p) => (nz > 0 ? [p[0], p[1]] : [p[1], p[0]])
    : ax >= ay ? (p) => (nx > 0 ? [p[1], p[2]] : [p[2], p[1]])
    : (p) => (ny > 0 ? [p[2], p[0]] : [p[0], p[2]]);
  const pts = rings.flat();
  const flatPts = pts.map(flat);
  const holes: number[] = [];
  let n = r.length;
  for (const h of rings.slice(1)) { holes.push(n); n += h.length; }
  const idx = earcut(flatPts.flat(), holes);
  const out: Point3[] = [];
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]];
    const [p, q, s] = [flatPts[a], flatPts[b], flatPts[c]];
    const area = (q[0] - p[0]) * (s[1] - p[1]) - (s[0] - p[0]) * (q[1] - p[1]);
    if (Math.abs(area) < 1e-6) continue;
    out.push(pts[a], ...(area > 0 ? [pts[b], pts[c]] : [pts[c], pts[b]]));
  }
  return out;
}

function readBuilding(area: Area, f: CityFeature, t: { scale: number[]; translate: number[] }, ground: (x: number, y: number) => number) {
  const parent = Object.values(f.CityObjects).find((o) => o.type === 'Building');
  if (!parent) return null;
  const vertices = f.vertices.map((v): Point3 => [
    ...rdToLocal(area, v[0] * t.scale[0] + t.translate[0], v[1] * t.scale[1] + t.translate[1]),
    v[2] * t.scale[2] + t.translate[2],
  ]);
  const walls: Point3[] = [];
  const roofs: Point3[] = [];
  const floor = new Set<number>();
  const faces: { rings: number[][]; type: string }[] = [];
  for (const o of Object.values(f.CityObjects)) {
    for (const g of o.geometry ?? []) {
      if (g.lod !== '2.2') continue;
      const shells: number[][][][] = g.type === 'Solid' ? g.boundaries : g.type === 'MultiSurface' ? [g.boundaries] : [];
      const values: number[][] = g.type === 'Solid' ? g.semantics.values : [g.semantics.values];
      shells.forEach((shell, i) => shell.forEach((rings, j) => {
        const type = g.semantics.surfaces[values[i][j]]?.type ?? 'WallSurface';
        faces.push({ rings, type });
        if (type === 'GroundSurface') for (const v of rings.flat()) floor.add(v);
      }));
    }
  }
  if (!faces.length) return null;
  const top = Math.max(...faces.filter((q) => q.type === 'RoofSurface').flatMap((q) => q.rings.flat().map((v) => vertices[v][2])));
  let base = Infinity;
  // Sink the walls a little, so sloping ground never shows a gap under them.
  for (const v of floor) {
    const p = vertices[v];
    const g = ground(p[0], p[1]);
    base = Math.min(base, g);
    vertices[v] = [p[0], p[1], Math.min(p[2], g) - 0.3];
  }
  for (const { rings, type } of faces) {
    if (type === 'GroundSurface') continue;
    (type === 'RoofSurface' ? roofs : walls).push(...triangulateFace(rings.map((r) => r.map((v) => vertices[v]))));
  }
  const a = parent.attributes;
  return { id: String(a.identificatie), year: a.oorspronkelijkbouwjaar ?? null, roof: a.b3_dak_type ?? null, storeys: a.b3_bouwlagen ?? null, base, top, walls, roofs };
}

export function buildBuildings(area: Area, bag: Sources['bag'], ground: (x: number, y: number) => number): { mesh: Mesh; info: BuildingInfo[]; skipped: string[] } {
  const seen = new Set<string>();
  const skipped: string[] = [];
  const all = bag
    .flatMap((page) => page.features.map((f) => {
      const b = readBuilding(area, f, page.transform, ground);
      if (!b) skipped.push(f.id);
      return b;
    }))
    .filter((b) => b !== null)
    .filter((b) => !seen.has(b.id) && seen.add(b.id))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const positions: number[] = [];
  const indices: number[] = [];
  const info: BuildingInfo[] = [];
  const round = (v: number) => Math.round(v * 100) / 100;
  for (const b of all) {
    const lookup = new Map<string, number>();
    const add = (list: Point3[]): [number, number] => {
      const start = indices.length;
      for (const p of list) {
        const key = p.join();
        let n = lookup.get(key);
        if (n === undefined) {
          n = positions.length / 3;
          lookup.set(key, n);
          positions.push(...p);
        }
        indices.push(n);
      }
      return [start, indices.length - start];
    };
    info.push({ id: b.id, year: b.year, roof: b.roof, storeys: b.storeys, ground: round(b.base), top: round(b.top), walls: add(b.walls), roofs: add(b.roofs), footprint: 0 });
  }
  return {
    mesh: { positions: Float32Array.from(positions), indices: Uint32Array.from(indices), groups: [{ kind: 'building', start: 0, count: indices.length }] },
    info, skipped,
  };
}
