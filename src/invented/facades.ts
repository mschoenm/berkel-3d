/**
 * INVENTED: windows and doors. The sources give wall surfaces only. Openings
 * follow from the size, height, year and use of a building, and are left out
 * where a neighbour covers the wall.
 */
import type { BuildingInfo, Facades, Mesh } from '../shared/format.ts';
import { type Wall, wallsOf } from '../shared/walls.ts';
import { type BuildingStyle, hash, trimOf } from './palette.ts';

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
  /** Index in TRIM_COLOURS. */
  frame?: number;
}

export interface Surroundings {
  /** Highest roof at a place, or -Infinity. */
  roofAt: (x: number, y: number) => number;
  /** Whether there is street or pavement at a place. */
  streetAt: (x: number, y: number) => boolean;
  /** Nearest point of the street in the address. */
  ownStreet?: (x: number, y: number) => { x: number; y: number; distance: number };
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
  // Houses built together have the same windows.
  const plan = hash(`${b.set ?? b.id}`);
  const frame = trimOf(b);
  const look = windowStyle(style, b.year ?? 1980, plan);
  const all = wallsOf(mesh, b.walls).filter((w) => w.u1 - w.u0 > 1.2);
  // Dormers in the measured shape: low walls that stand on the roof.
  const onRoof = (w: Wall) => style === 'house' && w.z0 > b.ground + 3.5 && w.z1 - w.z0 > 0.8 && w.z1 - w.z0 < 2.8;
  const walls = all.filter((w) => w.z1 - w.z0 > 1.8 && !onRoof(w));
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
    out.push({ ...place(w, u), z, nx: w.nx, ny: w.ny, width, height, kind, frame, seed: (seed + out.length * 2654435761) >>> 0 });

  // The front is the wall with a street closest by.
  const toStreet = (w: Wall) => {
    const p = place(w, (w.u0 + w.u1) / 2);
    if (around.ownStreet) {
      // The address says which street, so the front looks at that one.
      const q = around.ownStreet(p.x, p.y);
      const facing = ((q.x - p.x) * w.nx + (q.y - p.y) * w.ny) / (q.distance || 1);
      if (facing > 0.6 && q.distance < 60) return q.distance + (1 - facing) * 10 - Math.min(5, (w.u1 - w.u0) / 2);
      return Infinity;
    }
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

  /** Front or back of a house in a row: hall and door on one side, living room on the other, bedrooms above. */
  function terraced(w: Wall, length: number, isFront: boolean): void {
    const side = plan % 2 ? 1 : -1;
    const mid = (w.u0 + w.u1) / 2;
    const floor = b.ground + 0.1;
    // From the side with the door.
    const from = (m: number) => mid + side * (length / 2 - m);
    let used = 0.35;
    if (isFront) {
      for (let k = 0; k < Math.max(1, Math.min(2, b.homes ?? 1)); k++) {
        if (fits(w, from(used + 0.5), floor + 1.05, 1, 2.05)) add(w, from(used + 0.5), floor + 1.05, 1, 2.15, 'door');
        used += 1.15;
      }
      if (length > 5 && fits(w, from(used + 0.35), floor + 1.7, 0.45, 0.7)) {
        add(w, from(used + 0.35), floor + 1.7, 0.45, 0.7, 'window');
        used += 0.75;
      }
    }
    const room = length - used - 0.7;
    const [sill, height] = isFront ? [look.sill, look.height] : [0.05, 2.2];
    for (const width of [Math.min(isFront ? 2.6 : 3.2, room), 1.6, 0.9]) {
      const u = from(used + 0.2 + room / 2);
      if (width > room + 0.01 || !fits(w, u, floor + sill + height / 2, width, height)) continue;
      add(w, u, floor + sill + height / 2, width, height, 'window');
      break;
    }
    for (let z = floor + look.storey; z + 1.2 < w.z1; z += look.storey) {
      for (const s of [-1, 1]) {
        const width = Math.min(s === side ? 1.2 : 1.7, length / 2 - 0.7);
        for (const [wide, high] of [[width, 1.35], [0.8, 0.9]]) {
          const u = mid + (s * length) / 4;
          if (!fits(w, u, z + 0.85 + high / 2, wide, high)) continue;
          add(w, u, z + 0.85 + high / 2, wide, high, 'window');
          break;
        }
      }
    }
  }

  for (const w of all.filter(onRoof)) {
    if (front && Math.abs(w.nx * front.nx + w.ny * front.ny) < 0.9) continue;
    const [length, height] = [w.u1 - w.u0, w.z1 - w.z0];
    // The roof cuts off the lower corners of some; try smaller ones, higher up.
    const tries = [0.85, 0.65, 0.45].flatMap((part) => [0.75, 0.55, 0.4].map((h) => [Math.min(4, part * length), Math.min(1.4, h * height)]));
    const fit = tries.find(([wide, high]) => wide > 0.6 && high > 0.45 && fits(w, (w.u0 + w.u1) / 2, w.z1 - 0.2 - high / 2, wide, high));
    if (fit) add(w, (w.u0 + w.u1) / 2, w.z1 - 0.2 - fit[1] / 2, fit[0], fit[1], 'window');
  }

  for (const w of walls) {
    const length = w.u1 - w.u0;
    const back = front !== undefined && w.nx * front.nx + w.ny * front.ny < -0.9;
    if (style === 'house' && (w === front || back) && length > 3.8 && length < 8.5) {
      terraced(w, length, w === front);
      continue;
    }
    const n = Math.max(1, Math.floor((length - 0.4) / look.pitch));
    const step = length / n;
    const floors = Math.ceil((w.z1 - b.ground) / look.storey);
    let door = w === front ? (plan % 2 ? 0 : n - 1) : -1;
    for (let k = 0; k < floors; k++) {
      for (let i = 0; i < n; i++) {
        const u = w.u0 + (i + 0.5) * step;
        const floor = b.ground + 0.1 + k * look.storey;
        if (k === 0 && i === door) {
          if (style === 'hall' && fits(w, u, floor + 1.6, 3.2, 3)) { add(w, u, floor + 1.6, 3.2, 3.2, 'garage'); continue; }
          if (fits(w, u, floor + 1.05, 1, 2.05)) { add(w, u, floor + 1.05, 1, 2.1, 'door'); continue; }
          door = i + 1 < n && plan % 2 ? i + 1 : -1;
        }
        // Side walls of houses are mostly closed.
        if (style === 'house' && w !== front && Math.abs(w.nx * (front?.nx ?? 0) + w.ny * (front?.ny ?? 0)) < 0.8 && (plan + i + k) % 3) continue;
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

/** Fills the front of a dormer with a window. */
export function dormerWindow(f: { x: number; y: number; z: number; nx: number; ny: number; width: number; height: number }): Opening {
  const height = Math.max(0.4, f.height - 0.4);
  return { x: f.x, y: f.y, z: f.z + 0.12 + height / 2, nx: f.nx, ny: f.ny, width: f.width - 0.3, height, kind: 'window', seed: hash(`${f.x},${f.y}`), frame: 0 };
}

const KINDS = { window: 0, door: 1, garage: 2 };
const cm = (v: number) => Math.round(v * 100) / 100;

/** The short form that goes into the data files. */
export function packOpenings(list: Opening[]): Facades['openings'] {
  return list.map((o) => [cm(o.x), cm(o.y), cm(o.z), Math.round(o.nx * 1e4) / 1e4, Math.round(o.ny * 1e4) / 1e4, cm(o.width), cm(o.height), KINDS[o.kind] + 4 * (o.frame ?? 0), (o.seed % 1000) / 1000]);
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
  const colour = trimOf(b);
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
