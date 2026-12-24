/** Everything that stands on the ground, except buildings. */
import type { Area } from '../src/shared/coordinates.ts';
import { rdToLocal } from '../src/shared/coordinates.ts';
import type { Mesh, Objects } from '../src/shared/format.ts';
import { type BgtSurface, readLines, readSurfaces } from './bgt.ts';
import { type Point, type Polygon, contains, distanceToOutline, ringArea } from './geometry.ts';
import type { Heights } from './heights.ts';
import { greenAt } from './photo.ts';
import { type Mask, type Raster, cellCentre, dilate, like, maskOf, paint, quantile } from './raster.ts';
import type { Sources } from './sources.ts';
import { findPlants } from './vegetation.ts';

/** Rules for lamp posts, which no source has. */
const LAMP = { spacing: 27, fromRoad: 0.7, fromBuilding: 1.5 };
const BAY = { width: 2.5, length: 5, parallel: 6 };

const cm = (v: number) => Math.round(v * 100) / 100;

export function cellAt(r: Raster, x: number, y: number): number {
  const i = Math.floor((x - r.x0) / r.cell);
  const j = Math.floor((y - r.y0) / r.cell);
  return i < 0 || j < 0 || i >= r.nx || j >= r.ny ? -1 : j * r.nx + i;
}

/** The smallest rectangle around a shape: centre, direction of the long side, sizes. */
export function smallestBox(ring: Point[]): { x: number; y: number; angle: number; long: number; short: number } {
  let best = { x: 0, y: 0, angle: 0, long: 0, short: Infinity };
  let size = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.3) return;
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const u = ring.map((p) => p[0] * c + p[1] * s);
    const v = ring.map((p) => -p[0] * s + p[1] * c);
    const [u0, u1, v0, v1] = [Math.min(...u), Math.max(...u), Math.min(...v), Math.max(...v)];
    const area = (u1 - u0) * (v1 - v0);
    if (area >= size - 1e-6) return;
    size = area;
    const [mu, mv] = [(u0 + u1) / 2, (v0 + v1) / 2];
    const wide = u1 - u0 >= v1 - v0;
    best = { x: mu * c - mv * s, y: mu * s + mv * c, angle: wide ? angle : angle + Math.PI / 2, long: Math.max(u1 - u0, v1 - v0), short: Math.min(u1 - u0, v1 - v0) };
  });
  return best;
}

/** Bays in a parking area: side by side where it is deep enough, else end to end. */
export function parkingBays(polygon: Polygon): { x: number; y: number; angle: number }[] {
  const box = smallestBox(polygon[0]);
  const out: { x: number; y: number; angle: number }[] = [];
  const across = box.short >= 4;
  const step = across ? BAY.width : BAY.parallel;
  const n = Math.max(1, Math.floor((box.long + 0.4) / step));
  const rows = across && box.short >= 9 ? 2 : 1;
  const angle = across ? box.angle + Math.PI / 2 : box.angle;
  for (let row = 0; row < rows; row++) {
    const v = rows === 1 ? 0 : (row - 0.5) * (box.short - BAY.length);
    for (let i = 0; i < n; i++) {
      const u = (i - (n - 1) / 2) * step;
      const [x, y] = [box.x + u * Math.cos(box.angle) - v * Math.sin(box.angle), box.y + u * Math.sin(box.angle) + v * Math.cos(box.angle)];
      if (contains(polygon, x, y)) out.push({ x, y, angle });
    }
  }
  return out;
}

function roofMask(r: Raster, mesh: Mesh): Mask {
  const m = new Uint8Array(r.nx * r.ny);
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const t = [0, 1, 2].map((k): Point => { const v = mesh.indices[i + k] * 3; return [mesh.positions[v], mesh.positions[v + 1]]; });
    if (Math.abs(ringArea(t)) > 0.01) paint(r, [t], m);
  }
  return m;
}

/** Extends the building mask over eaves and roof edges that stick out of the footprint. */
function growRoofs(r: Raster, mask: Mask, ground: (x: number, y: number) => number, steps: number): void {
  for (let s = 0; s < steps; s++) {
    const add: number[] = [];
    for (let k = r.nx; k < mask.length - r.nx; k++) {
      if (mask[k] || r.data[k] - ground(...cellCentre(r, k)) < 2.2) continue;
      if ([k - 1, k + 1, k - r.nx, k + r.nx].some((q) => mask[q] && Math.abs(r.data[q] - r.data[k]) < 0.35)) add.push(k);
    }
    if (!add.length) return;
    for (const k of add) mask[k] = 1;
  }
}

/** Side branches of a big tree come out as small trees against its crown. */
export function dropSatellites<T extends { x: number; y: number; height: number; radius: number }>(plants: T[]): T[] {
  return plants.filter((p) => !plants.some((q) =>
    q !== p && q.height > p.height && q.radius > p.radius * 1.6 && Math.hypot(q.x - p.x, q.y - p.y) < q.radius + p.radius * 0.6));
}

export function buildObjects(area: Area, sources: Sources, surfaces: BgtSurface[], h: Heights, buildings: Mesh, half: number): Objects {
  const { dsm, photo } = sources;
  const inside = (x: number, y: number, margin = 0.5) => Math.abs(x) < half - margin && Math.abs(y) < half - margin;
  const cells = (use: (s: BgtSurface) => boolean) => maskOf(dsm, surfaces.filter(use).map((s) => s.polygon));
  const read = (c: Parameters<typeof readSurfaces>[1]) => readSurfaces(area, c, sources.bgt[c]);

  const built = roofMask(dsm, buildings);
  surfaces.filter((s) => s.kind === 'building').forEach((s) => paint(dsm, s.polygon, built));
  const structures = [...read('overigbouwwerk'), ...read('gebouwinstallatie'), ...read('kunstwerkdeel_vlak')].filter((s) => s.role !== 'duiker');
  const hedgeAreas = read('vegetatieobject_vlak').filter((s) => s.role === 'haag');
  const decks = h.decks.map((d) => d.polygon);
  const blocked = dilate(dsm, built, 3);
  growRoofs(dsm, blocked, h.ground, 8);
  [...structures.map((s) => s.polygon), ...decks].forEach((p) => paint(dsm, p, blocked));

  /** Height above the ground, zero on buildings and where nothing was measured. */
  const canopy = like(dsm, dsm.data.map((v, k) => {
    if (blocked[k] || Number.isNaN(v)) return 0;
    const [x, y] = cellCentre(dsm, k);
    return Math.max(0, v - h.ground(x, y));
  }));
  const above = (x: number, y: number) => { const k = cellAt(dsm, x, y); return k < 0 ? 0 : canopy.data[k]; };

  // Trees stand anywhere but on a road; their crowns may hang over it.
  const free = new Uint8Array(blocked.length).map((_, k) => (blocked[k] ? 0 : 1));
  const carriageway = cells((s) => s.level === 0 && (/rijbaan|parkeervlak/.test(s.role) || s.kind === 'water'));
  const found = findPlants(canopy, free, {
    minHeight: 3.2, maxHeight: 40, reach: (v) => Math.min(4.5, 1.1 + v * 0.2), minRadius: 0.95, maxRadius: 7, roughness: 0.3,
  });
  // What clings to a building is an awning or a gutter, not a tree.
  const besideRoof = dilate(dsm, blocked, 2);
  const clinging = found.plants.map(() => ({ near: 0, all: 0 }));
  found.owner.forEach((o, k) => { if (o >= 0) { clinging[o].all++; if (besideRoof[k]) clinging[o].near++; } });
  const trees = dropSatellites(found.plants.filter((t, i) => inside(t.x, t.y) && clinging[i].near < 0.4 * clinging[i].all));

  // Lower green: in planted areas always, in gardens where the photo is green.
  const planted = cells((s) => s.level === 0 && ['shrubs', 'planting', 'woodland', 'bank', 'grass'].includes(s.kind));
  const yard = cells((s) => s.level === 0 && ['yard', 'soil', 'semiPaved'].includes(s.kind));
  const low = new Uint8Array(blocked.length);
  for (let k = 0; k < low.length; k++) {
    if (blocked[k] || carriageway[k] || found.owner[k] >= 0 || canopy.data[k] > 4) continue;
    if (planted[k] || (yard[k] && greenAt(photo, ...cellCentre(dsm, k), 0.25) > 0.35)) low[k] = 1;
  }

  const hedges: Objects['hedges'] = [];
  const fences: Objects['fences'] = [];
  const taken = new Uint8Array(low.length);
  for (const f of sources.parcels) {
    if (f.geometry.type !== 'LineString') continue;
    const line = (f.geometry.coordinates as number[][]).map((c) => rdToLocal(area, c[0], c[1]));
    for (let i = 0; i + 1 < line.length; i++) {
      for (const run of boundaryRuns(line[i], line[i + 1], (x, y, nx, ny) => {
        const k = cellAt(dsm, x, y);
        if (k < 0 || !yard[k] || blocked[k] || !inside(x, y)) return 0;
        return Math.max(...[-0.7, -0.35, 0, 0.35, 0.7].map((d) => above(x + nx * d, y + ny * d)));
      })) {
        const [a, b] = [run.a, run.b];
        const green = run.points.reduce((t, p) => t + greenAt(photo, p[0], p[1], 0.4), 0) / run.points.length;
        const item: Objects['fences'][number] = [cm(a[0]), cm(a[1]), cm(h.ground(...a)), cm(b[0]), cm(b[1]), cm(h.ground(...b)), cm(run.height)];
        if (green > 0.45) {
          hedges.push(item);
          for (const p of run.points) for (const dx of [-0.5, 0, 0.5]) for (const dy of [-0.5, 0, 0.5]) { const k = cellAt(dsm, p[0] + dx, p[1] + dy); if (k >= 0) taken[k] = 1; }
        } else fences.push(item);
      }
    }
  }
  hedgeAreas.forEach((s) => paint(dsm, s.polygon, taken));
  for (let k = 0; k < low.length; k++) if (taken[k]) low[k] = 0;
  const bushes = findPlants(canopy, low, {
    minHeight: 0.7, maxHeight: 4.5, reach: () => 0.9, minRadius: 0.4, maxRadius: 1.4, roughness: 0.06,
  }).plants.filter((b) => inside(b.x, b.y));

  const plant = (p: { x: number; y: number; height: number; radius: number }): Objects['trees'][number] =>
    [cm(p.x), cm(p.y), cm(h.ground(p.x, p.y)), cm(p.height), cm(p.radius)];

  // Cars: a bay counts as taken if something car-high stood in it.
  const cars: Objects['cars'] = [];
  for (const s of surfaces) {
    if (s.level !== 0 || s.role !== 'parkeervlak') continue;
    for (const bay of parkingBays(s.polygon)) {
      if (!inside(bay.x, bay.y, 3)) continue;
      const [c, d] = [Math.cos(bay.angle), Math.sin(bay.angle)];
      const seen: number[] = [];
      for (const u of [-1.5, -1, -0.5, 0, 0.5, 1, 1.5]) for (const v of [-0.6, 0, 0.6]) seen.push(above(bay.x + u * c - v * d, bay.y + u * d + v * c));
      const height = quantile(seen, 0.5);
      if (height > 0.7 && height < 2.8) cars.push([cm(bay.x), cm(bay.y), cm(h.ground(bay.x, bay.y)), cm(bay.angle)]);
    }
  }

  return {
    trees: trees.map(plant), bushes: bushes.map(plant), hedges, fences,
    railings: railings(area, sources, surfaces, h, inside),
    cars,
    lamps: lamps(surfaces, h, dsm, built, trees, inside),
    blocks: [
      ...structures.map((s): Objects['blocks'][number] | null => {
        const values: number[] = [];
        maskOf(dsm, [s.polygon]).forEach((v, k) => { if (v && !Number.isNaN(dsm.data[k])) values.push(dsm.data[k]); });
        const ring = s.polygon[0];
        const [x, y] = [ring.reduce((t, p) => t + p[0], 0) / ring.length, ring.reduce((t, p) => t + p[1], 0) / ring.length];
        if (values.length < 3 || !inside(x, y)) return null;
        const ground = h.ground(x, y);
        const top = quantile(values, 0.6);
        const kind = /overkapping|luifel/.test(s.role) ? 'canopy' : s.role === 'steiger' ? 'jetty' : 'hut';
        if (kind !== 'jetty' && (top < ground + 1.2 || top > ground + 25)) return null;
        return { kind, outline: ring.map(([a, b]) => [cm(a), cm(b)]), bottom: cm(kind === 'jetty' ? top - 0.15 : ground), top: cm(top) };
      }).filter((b) => b !== null),
      ...hedgeAreas.map((s): Objects['blocks'][number] => {
        const values: number[] = [];
        maskOf(dsm, [s.polygon]).forEach((v, k) => { if (v && canopy.data[k] > 0.4) values.push(canopy.data[k]); });
        const zs = s.polygon[0].map((p) => h.ground(...p));
        const height = values.length > 4 ? Math.min(2.5, quantile(values, 0.6)) : 1;
        return { kind: 'hedge', outline: s.polygon[0].map(([a, b]) => [cm(a), cm(b)]), bottom: cm(Math.min(...zs) - 0.1), top: cm(quantile(zs, 0.5) + height) };
      }),
    ],
  };
}

/** Stretches of a line where something stands, with their usual height. */
export function boundaryRuns(a: Point, b: Point, heightAt: (x: number, y: number, nx: number, ny: number) => number) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.round(length / 0.5));
  const [nx, ny] = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
  const out: { a: Point; b: Point; height: number; points: Point[] }[] = [];
  let run: { p: Point; v: number }[] = [];
  let gap = 0;
  const close = () => {
    while (run.length && run[run.length - 1].v < 0.7) run.pop();
    if (run.length >= 6) {
      const height = Math.max(0.8, Math.min(2.2, quantile(run.map((r) => r.v), 0.5)));
      out.push({ a: run[0].p, b: run[run.length - 1].p, height, points: run.map((r) => r.p) });
    }
    run = [];
    gap = 0;
  };
  for (let i = 0; i <= n && length > 0; i++) {
    const p: Point = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
    const v = heightAt(...p, nx, ny);
    if (v >= 0.7) { run.push({ p, v }); gap = 0; } else if (run.length) {
      run.push({ p, v });
      if (v === 0 || ++gap > 2) close();
    }
  }
  close();
  return out;
}

function railings(area: Area, sources: Sources, surfaces: BgtSurface[], h: Heights, inside: (x: number, y: number) => boolean): Objects['railings'] {
  const out: Objects['railings'] = [];
  const add = (a: Point, b: Point, at: (x: number, y: number) => number) => {
    if (inside(...a) && inside(...b)) out.push([cm(a[0]), cm(a[1]), cm(at(...a)), cm(b[0]), cm(b[1]), cm(at(...b))]);
  };
  const waters = surfaces.filter((s) => s.kind === 'water' && s.level === 0).map((s) => s.polygon);
  /** Splits an edge in stretches of at most 2 m and keeps those that qualify. */
  const along = (ring: Point[], at: (x: number, y: number) => number, keep: (x: number, y: number, nx: number, ny: number) => boolean) => {
    const outward = ringArea(ring) > 0 ? 1 : -1;
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 0.5) return;
      const n = Math.ceil(length / 2);
      const normal: Point = [(outward * (b[1] - a[1])) / length, (-outward * (b[0] - a[0])) / length];
      for (let k = 0; k < n; k++) {
        const [p, q] = [k, k + 1].map((t): Point => [a[0] + ((b[0] - a[0]) * t) / n - normal[0] * 0.12, a[1] + ((b[1] - a[1]) * t) / n - normal[1] * 0.12]);
        if (keep((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, ...normal)) add(p, q, at);
      }
    });
  };
  for (const d of h.decks) {
    along(d.polygon[0], d.at, (x, y, nx, ny) => [0.5, 1.2].every((s) => {
      const [px, py] = [x + nx * s, y + ny * s];
      if (h.decks.some((o) => contains(o.polygon, px, py))) return false;
      return waters.some((w) => contains(w, px, py)) || h.ground(px, py) < d.at(x, y) - 1.5;
    }));
  }
  // Above the walls of a ramp to a tunnel.
  const ramps = [...h.ramps].map((r) => r.polygon);
  for (const r of ramps) {
    along(r[0], h.ground, (x, y, nx, ny) =>
      h.ground(x, y) - h.sunken(x, y) > 0.8 && !ramps.some((o) => o !== r && (contains(o, x + nx * 0.4, y + ny * 0.4) || distanceToOutline(o, x + nx * 0.12, y + ny * 0.12) < 0.06)));
  }
  for (const l of [...readLines(area, sources.bgt.scheiding_lijn).filter((s) => s.role === 'hek'), ...readLines(area, sources.bgt.weginrichtingselement_lijn).filter((s) => s.role === 'balustrade')]) {
    for (let i = 0; i + 1 < l.line.length; i++) {
      const [a, b] = [l.line[i], l.line[i + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
      for (let k = 0; k < n; k++) {
        const [p, q] = [k, k + 1].map((t): Point => [a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n]);
        const deck = h.decks.find((d) => contains(d.polygon, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2));
        add(p, q, deck ? deck.at : h.ground);
      }
    }
  }
  return out;
}

/** Lamp posts beside the carriageway at a regular distance. */
function lamps(surfaces: BgtSurface[], h: Heights, r: Raster, built: Mask, trees: { x: number; y: number }[], inside: (x: number, y: number, m?: number) => boolean): Objects['lamps'] {
  const ground = surfaces.filter((s) => s.level === 0);
  const no = maskOf(r, ground.filter((s) => /rijbaan|fietspad|parkeervlak|inrit/.test(s.role) || ['water', 'yard', 'building', 'wall'].includes(s.kind) || h.ramps.has(s)).map((s) => s.polygon));
  const nearBuilding = dilate(r, built, Math.round(LAMP.fromBuilding / r.cell));
  const deck = maskOf(r, h.decks.map((d) => d.polygon));
  const out: Objects['lamps'] = [];
  for (const s of ground) {
    if (!/rijbaan/.test(s.role)) continue;
    const ring = s.polygon[0];
    const outward = ringArea(ring) > 0 ? 1 : -1;
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 2) return;
      const [nx, ny] = [(outward * (b[1] - a[1])) / length, (-outward * (b[0] - a[0])) / length];
      for (let t = 1; t < length; t += 1) {
        const [x, y] = [a[0] + ((b[0] - a[0]) * t) / length + nx * LAMP.fromRoad, a[1] + ((b[1] - a[1]) * t) / length + ny * LAMP.fromRoad];
        const k = cellAt(r, x, y);
        if (k < 0 || no[k] || nearBuilding[k] || deck[k] || !inside(x, y, 1)) continue;
        if (out.some((l) => Math.hypot(l[0] - x, l[1] - y) < LAMP.spacing) || trees.some((q) => Math.hypot(q.x - x, q.y - y) < 1.2)) continue;
        out.push([cm(x), cm(y), cm(h.ground(x, y)), cm(Math.atan2(-ny, -nx))]);
      }
    });
  }
  return out;
}
