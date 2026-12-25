/**
 * Facts per building from the address register (BAG) and the road register
 * (NWB): how many homes, what it is used for, which side faces its own street,
 * and which houses were built together. Street names and house numbers are
 * used here only and do not go into the data files.
 */
import { type Area, rdToLocal } from '../src/shared/coordinates.ts';
import type { BuildingInfo, Mesh } from '../src/shared/format.ts';
import type { Feature } from './fetch.ts';

type Line = [number, number][];

export interface Registers { streets: Feature[]; addresses: Feature[]; premises: Feature[] }

/** Nearest point on a set of lines. */
export function nearestOn(lines: Line[], x: number, y: number): { x: number; y: number; distance: number } {
  let best = { x: 0, y: 0, distance: Infinity };
  for (const line of lines) {
    for (let i = 0; i + 1 < line.length; i++) {
      const [[ax, ay], [bx, by]] = [line[i], line[i + 1]];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const [px, py] = [ax + t * dx, ay + t * dy];
      const distance = Math.hypot(px - x, py - y);
      if (distance < best.distance) best = { x: px, y: py, distance };
    }
  }
  return best;
}

export function middleOf(b: BuildingInfo, mesh: Mesh): [number, number] {
  const [lo, hi] = [[Infinity, Infinity], [-Infinity, -Infinity]];
  for (let i = b.roofs[0]; i < b.roofs[0] + b.roofs[1]; i++) {
    for (const k of [0, 1]) {
      const v = mesh.positions[mesh.indices[i] * 3 + k];
      lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v);
    }
  }
  return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
}

/** Houses this close, of the same year and street, were built together. */
const TOGETHER = 35;

/** Fills `homes`, `use` and `set`, and returns per building the lines of its own street. */
export function readRegisters(area: Area, { streets, addresses, premises }: Registers, mesh: Mesh, info: BuildingInfo[]): Line[][] {
  const building = new Map(premises.map((f) => [String(f.id), String(f.properties.identificatie)]));
  const found = new Map<string, { street: string; uses: string[] }[]>();
  for (const f of addresses) {
    for (const href of (f.properties['pand.href'] as string[] | null) ?? []) {
      const id = building.get(href.split('/').at(-1)!);
      if (!id) continue;
      const list = found.get(id) ?? [];
      list.push({ street: String(f.properties.openbare_ruimte_identificatie), uses: String(f.properties.gebruiksdoel).split(',') });
      found.set(id, list);
    }
  }
  const lines = new Map<string, Line[]>();
  for (const f of streets) {
    const id = String(f.properties.bag_orl);
    const parts: number[][][] = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
    lines.set(id, [...(lines.get(id) ?? []), ...parts.map((l) => l.map(([x, y]) => rdToLocal(area, x, y)))]);
  }
  const middles = info.map((b) => middleOf(b, mesh));
  const street = info.map((b) => found.get(b.id.split('.').at(-1)!)?.[0].street);
  info.forEach((b) => {
    const list = found.get(b.id.split('.').at(-1)!) ?? [];
    b.homes = list.filter((a) => a.uses.includes('woonfunctie')).length;
    b.use = b.homes ? 'home' : list.some((a) => a.uses.some((u) => u !== 'overige gebruiksfunctie')) ? 'business' : 'other';
  });
  // Spread from house to house. Sheds join the nearest house afterwards.
  let next = 1;
  const near = (i: number, k: number) => Math.hypot(middles[i][0] - middles[k][0], middles[i][1] - middles[k][1]);
  info.forEach((b, i) => {
    if (b.set || !street[i]) return;
    b.set = next++;
    for (const queue = [i]; queue.length; ) {
      const at = queue.pop()!;
      info.forEach((o, k) => {
        if (o.set || street[k] !== street[i] || o.year !== b.year || near(at, k) > TOGETHER) return;
        o.set = b.set;
        queue.push(k);
      });
    }
  });
  const houses = info.flatMap((_, i) => (street[i] ? [i] : []));
  info.forEach((b, i) => {
    if (b.set) return;
    const k = houses.reduce((best, h) => (near(i, h) < near(i, best) ? h : best), houses[0]);
    b.set = k !== undefined && near(i, k) < 30 ? info[k].set : next++;
  });
  return street.map((s) => (s && lines.get(s)) || []);
}
