/**
 * INVENTED: windows and doors. The sources give wall surfaces only. Openings
 * follow from the size, height, year and use of a building, and are left out
 * where a neighbour covers the wall.
 */
import type { BuildingInfo, Facades, Mesh } from '../shared/format.ts';
import { type BuildingStyle, hash } from './palette.ts';

export interface Opening {
  /** Centre in local coordinates: east, north, NAP height. */
  x: number;
  y: number;
  z: number;
  /** Outward direction of the wall. */
  nx: number;
  ny: number;
  width: number;
  height: number;
  kind: 'window' | 'door' | 'garage';
  /** Stable number for variation: curtains, which rooms are lit, door colour. */
  seed: number;
}

export interface Surroundings {
  /** Highest roof at a place, or -Infinity. */
  roofAt: (x: number, y: number) => number;
  /** Whether there is street or pavement at a place. */
  streetAt: (x: number, y: number) => boolean;
}

interface Wall {
  nx: number;
  ny: number;
  /** Distance of the plane from the origin along its normal. */
  d: number;
  /** Triangles as (along, height) pairs. */
  triangles: number[][];
  u0: number; u1: number; z0: number; z1: number;
}

/** Joins the triangles of a building that lie in one plane. */
export function wallsOf(mesh: Mesh, [start, count]: [number, number]): Wall[] {
  const walls: Wall[] = [];
  const p = mesh.positions;
  for (let i = start; i < start + count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[i + k] * 3);
    const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const [mx, my] = [uy * vz - uz * vy, uz * vx - ux * vz];
    const l = Math.hypot(mx, my);
    if (l < 1e-4) continue;
    const [nx, ny] = [mx / l, my / l];
    const d = p[a] * nx + p[a + 1] * ny;
    let wall = walls.find((w) => w.nx * nx + w.ny * ny > 0.998 && Math.abs(w.d - d) < 0.12);
    if (!wall) walls.push((wall = { nx, ny, d, triangles: [], u0: Infinity, u1: -Infinity, z0: Infinity, z1: -Infinity }));
    const flat = [a, b, c].flatMap((v) => [-p[v] * wall.ny + p[v + 1] * wall.nx, p[v + 2]]);
    wall.triangles.push(flat);
    for (let k = 0; k < 6; k += 2) {
      wall.u0 = Math.min(wall.u0, flat[k]); wall.u1 = Math.max(wall.u1, flat[k]);
      wall.z0 = Math.min(wall.z0, flat[k + 1]); wall.z1 = Math.max(wall.z1, flat[k + 1]);
    }
  }
  return walls;
}

function covers(w: Wall, u: number, z: number): boolean {
  return w.triangles.some(([ax, ay, bx, by, cx, cy]) => {
    const s = (bx - ax) * (z - ay) - (by - ay) * (u - ax);
    const t = (cx - bx) * (z - by) - (cy - by) * (u - bx);
    const r = (ax - cx) * (z - cy) - (ay - cy) * (u - cx);
    return (s >= -1e-6 && t >= -1e-6 && r >= -1e-6) || (s <= 1e-6 && t <= 1e-6 && r <= 1e-6);
  });
}

interface Style { storey: number; sill: number; width: number; height: number; pitch: number }

function windowStyle(style: BuildingStyle, year: number, seed: number): Style {
  if (style === 'hall') return { storey: 4, sill: 1.6, width: 2.4, height: 1.1, pitch: 6 };
  if (style === 'flats') return { storey: 3, sill: 0.4, width: 2.2, height: 2.1, pitch: 3.4 };
  if (year < 1960) return { storey: 2.9, sill: 0.75, width: 1.3, height: 1.65, pitch: 2 };
  if (year < 1985) return { storey: 2.7, sill: 0.6, width: 2.4, height: 1.7, pitch: 3 };
  if (year < 2005) return { storey: 2.7, sill: 0.7, width: 1.8, height: 1.55, pitch: 2.5 + (seed % 3) * 0.1 };
  return { storey: 2.9, sill: 0.35, width: 1.3, height: 2, pitch: 2.5 };
}

export function openingsOf(b: BuildingInfo, mesh: Mesh, style: BuildingStyle, around: Surroundings): Opening[] {
  const seed = hash(b.id);
  const look = windowStyle(style, b.year ?? 1980, seed);
  const walls = wallsOf(mesh, b.walls).filter((w) => w.u1 - w.u0 > 1.2 && w.z1 - w.z0 > 1.8);
  const out: Opening[] = [];
  const place = (w: Wall, u: number) => ({ x: w.nx * w.d - w.ny * u, y: w.ny * w.d + w.nx * u });

  /** Whether an opening fits in the wall and nothing stands right in front of it. */
  const fits = (w: Wall, u: number, z: number, width: number, height: number) => {
    for (const du of [-width / 2 - 0.12, 0, width / 2 + 0.12]) {
      for (const dz of [-height / 2, 0, height / 2 + 0.15]) if (!covers(w, u + du, z + dz)) return false;
      const p = place(w, u + du * 0.9);
      if ([0.15, 0.7].some((out) => around.roofAt(p.x + w.nx * out, p.y + w.ny * out) > z - height / 2 + 0.3)) return false;
    }
    return true;
  };
  const add = (w: Wall, u: number, z: number, width: number, height: number, kind: Opening['kind']) =>
    out.push({ ...place(w, u), z, nx: w.nx, ny: w.ny, width, height, kind, seed: (seed + out.length * 2654435761) >>> 0 });

  // The front is the wall with a street closest by.
  const toStreet = (w: Wall) => {
    const p = place(w, (w.u0 + w.u1) / 2);
    for (let s = 1; s < 18; s++) if (around.streetAt(p.x + w.nx * s, p.y + w.ny * s)) return s - Math.min(3, (w.u1 - w.u0) / 3);
    return Infinity;
  };
  const open = walls.filter((w) => w.z0 < b.ground + 1);
  const ranked = open.map((w) => ({ w, s: toStreet(w) })).sort((p, q) => p.s - q.s || q.w.u1 - q.w.u0 - (p.w.u1 - p.w.u0));
  const front = ranked.find(({ w }) => fits(w, (w.u0 + w.u1) / 2, b.ground + 1.2, 1, 1.9))?.w ?? ranked[0]?.w;

  if (style === 'shed') {
    if (!front) return out;
    const mid = (front.u0 + front.u1) / 2;
    const garage = front.u1 - front.u0 > 2.7 && Number.isFinite(toStreet(front));
    if (garage && fits(front, mid, b.ground + 1.1, 2.3, 2)) add(front, mid, b.ground + 1.1, 2.3, 2.1, 'garage');
    else if (fits(front, mid, b.ground + 1.02, 0.85, 1.9)) add(front, mid, b.ground + 1.02, 0.85, 2, 'door');
    return out;
  }

  for (const w of walls) {
    const length = w.u1 - w.u0;
    const n = Math.max(1, Math.floor((length - 0.4) / look.pitch));
    const step = length / n;
    const floors = Math.ceil((w.z1 - b.ground) / look.storey);
    let door = w === front ? (seed % 2 ? 0 : n - 1) : -1;
    for (let k = 0; k < floors; k++) {
      for (let i = 0; i < n; i++) {
        const u = w.u0 + (i + 0.5) * step;
        const floor = b.ground + 0.1 + k * look.storey;
        if (k === 0 && i === door) {
          if (style === 'hall' && fits(w, u, floor + 1.6, 3.2, 3)) { add(w, u, floor + 1.6, 3.2, 3.2, 'garage'); continue; }
          if (fits(w, u, floor + 1.05, 1, 2.05)) { add(w, u, floor + 1.05, 1, 2.1, 'door'); continue; }
          door = i + 1 < n && seed % 2 ? i + 1 : -1;
        }
        // Side walls of houses are mostly closed.
        if (style === 'house' && w !== front && w.nx * (front?.nx ?? 0) + w.ny * (front?.ny ?? 0) > -0.8 && (seed + i + k) % 2) continue;
        const width = Math.min(look.width, step - 0.5);
        if (width < 0.6) continue;
        const z = floor + look.sill + look.height / 2;
        if (fits(w, u, z, width, look.height)) add(w, u, z, width, look.height, 'window');
        else {
          // Under a sloping roof or beside an extension a smaller one may fit.
          const small = Math.min(width, 0.8);
          const near = [0, -0.6, 0.6].map((d) => u + d).find((v) => fits(w, v, z - 0.1, small, 0.9));
          if (near !== undefined) add(w, near, z - 0.1, small, 0.9, 'window');
        }
      }
    }
  }
  return out;
}

const KINDS = { window: 0, door: 1, garage: 2 };
const cm = (v: number) => Math.round(v * 100) / 100;

/** The short form that goes into the data files. */
export function packOpenings(list: Opening[]): Facades['openings'] {
  return list.map((o) => [cm(o.x), cm(o.y), cm(o.z), Math.round(o.nx * 1e4) / 1e4, Math.round(o.ny * 1e4) / 1e4, cm(o.width), cm(o.height), KINDS[o.kind], (o.seed % 1000) / 1000]);
}

/** Gutters and boards along the free edges of a roof. */
export function trimsOf(b: BuildingInfo, mesh: Mesh, style: BuildingStyle, around: Surroundings): Facades['trims'] {
  if (style === 'shed') return [];
  const p = mesh.positions;
  const edges = new Map<string, { a: number; b: number; uses: number }>();
  const name = (v: number) => [0, 1, 2].map((k) => Math.round(p[v + k] * 50)).join(',');
  for (let i = b.roofs[0]; i < b.roofs[0] + b.roofs[1]; i += 3) {
    for (let k = 0; k < 3; k++) {
      const [u, v] = [mesh.indices[i + k] * 3, mesh.indices[i + ((k + 1) % 3)] * 3];
      const [nu, nv] = [name(u), name(v)];
      if (nu === nv) continue;
      const key = nu < nv ? `${nu}/${nv}` : `${nv}/${nu}`;
      const edge = edges.get(key);
      if (edge) edge.uses++;
      else edges.set(key, { a: u, b: v, uses: 1 });
    }
  }
  const seed = hash(b.id);
  const year = b.year ?? 1980;
  // 0 white, 1 cream, 2 dark; the same for houses built together.
  const colour = style === 'hall' ? 2 : [0, 0, 1, 2, 0][hash(`trim${year}`) % 5] || (seed % 9 === 0 ? 1 : 0);
  const out: Facades['trims'] = [];
  for (const { a, b: e, uses } of edges.values()) {
    if (uses > 1) continue;
    const [dx, dy, dz] = [0, 1, 2].map((k) => p[e + k] - p[a + k]);
    const flat = Math.hypot(dx, dy);
    if (flat < 0.4) continue;
    // Roof triangles run counter-clockwise from above: outside is on the right.
    const [nx, ny] = [dy / flat, -dx / flat];
    const [mx, my, mz] = [p[a] + dx / 2, p[a + 1] + dy / 2, p[a + 2] + dz / 2];
    if (around.roofAt(mx + nx * 0.35, my + ny * 0.35) > mz - 0.35) continue;
    const at = (v: number): [number, number, number] => [cm(p[v] + nx * 0.05), cm(p[v + 1] + ny * 0.05), cm(p[v + 2])];
    out.push([...at(a), ...at(e), colour]);
  }
  return out;
}
