/** Builds the ground mesh: surfaces, banks and quays, water, bridges, tunnel. */
import type { SurfaceKind } from '../src/shared/surfaces.ts';
import type { BgtLine, BgtSurface } from './bgt.ts';
import { type Point, type Polygon, bounds, clipToBox, closestOnSegment, contains, cutByGrid, distanceToOutline, distanceToSegment, splitByGrid, triangulate } from './geometry.ts';
import { type Heights, PORTAL_GAP, deckFor } from './heights.ts';
import { MeshBuilder } from './mesh.ts';

type HeightAt = (x: number, y: number) => number;

/** Not in any source: choices for parts that cannot be measured from the air. */
export const ASSUMED = {
  /** Thickness of a bridge deck. */
  deckThickness: 0.45,
  /** Free height in a tunnel. */
  tunnelHeadroom: 2.5,
  /** How far walls continue under the water. */
  belowWater: 0.6,
  /** Rail head above the track bed, and the Dutch track gauge. */
  railHeight: 0.18,
  gauge: 1.435,
};

/** How far the plain surroundings continue past the modelled square. */
const OUTSIDE = 1500;

const edgesOf = (p: Polygon): [Point, Point][] =>
  p.flatMap((r) => r.map((a, i): [Point, Point] => [a, r[(i + 1) % r.length]]));

export function buildGround(surfaces: BgtSurface[], rails: BgtLine[], h: Heights, half: number, cell: number, revetments: BgtLine[] = []): MeshBuilder {
  const mesh = new MeshBuilder();
  const inSquare = (x: number, y: number) => Math.abs(x) <= half && Math.abs(y) <= half;

  const drape = (polygon: Polygon, kind: SurfaceKind, at: HeightAt) => {
    for (const piece of cutByGrid(polygon, half, cell)) mesh.fan(kind, piece.map(([x, y]) => [x, y, at(x, y)]));
  };
  /** A vertical face along an edge, seen from its right-hand side when walking a to b. */
  const wall = (a: Point, b: Point, kind: SurfaceKind, bottom: HeightAt, top: HeightAt) => {
    const pts = splitByGrid(a, b, half, cell);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [p, q] = [pts[i], pts[i + 1]];
      if (!inSquare((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)) continue;
      const [pb, qb, pt, qt] = [bottom(...p), bottom(...q), top(...p), top(...q)];
      if (pt - pb < 0.005 && qt - qb < 0.005) continue;
      mesh.fan(kind, [[...p, pb], [...q, qb], [...q, Math.max(qb, qt)], [...p, Math.max(pb, pt)]], false);
    }
  };

  const tunnels = surfaces.filter((s) => s.collection === 'tunneldeel' && s.level < 0);
  /** The nearest point on a tunnel's outline, if a ramp's corner lies at its mouth. */
  const tunnelPoint = (p: Point): Point | null => {
    let best: Point | null = null;
    let distance = PORTAL_GAP;
    for (const [a, b] of tunnels.flatMap((t) => edgesOf(t.polygon))) {
      const q = closestOnSegment(...p, a, b);
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < distance) { distance = d; best = q; }
    }
    return best;
  };

  const tunnelCorner = (p: Point): Point | null => {
    const near = tunnels.flatMap((t) => t.polygon[0]).map((c) => ({ c, d: Math.hypot(c[0] - p[0], c[1] - p[1]) }));
    const best = near.reduce((a, b) => (b.d < a.d ? b : a), { c: p, d: Infinity });
    return best.d < PORTAL_GAP * 1.2 ? best.c : null;
  };

  for (const s of surfaces) {
    if (s.collection === 'tunneldeel' || s.collection === 'overbruggingsdeel' || s.kind === 'water') continue;
    if (s.level === 0) drape(s.polygon, s.kind, h.ramps.has(s) ? h.sunken : h.ground);
    else if (s.level < 0) drape(s.polygon, s.kind, h.sunken);
    else {
      const pieces = cutByGrid(s.polygon, half, cell);
      for (const piece of pieces) {
        const cx = piece.reduce((t, p) => t + p[0], 0) / piece.length;
        const cy = piece.reduce((t, p) => t + p[1], 0) / piece.length;
        const deck = deckFor(h.decks, cx, cy);
        mesh.fan(s.kind, piece.map(([x, y]) => [x, y, deck ? deck.at(x, y) : h.ground(x, y) + 0.02]));
      }
    }
  }

  // Water, with the bank or quay that rises from it.
  const waters = h.water.map((w) => ({ ...w, box: bounds(w.surface.polygon) }));
  const wet = (x: number, y: number) =>
    waters.some((w) => x >= w.box[0] && x <= w.box[2] && y >= w.box[1] && y <= w.box[3] && contains(w.surface.polygon, x, y));
  const quays = surfaces.filter((s) => s.kind === 'wall');
  for (const { surface, level } of waters) {
    for (const t of triangulate(surface.polygon)) {
      const piece = clipToBox(t, -half, -half, half, half);
      if (piece.length >= 3) mesh.fan('water', piece.map(([x, y]) => [x, y, level]));
    }
    for (const [a, b] of edgesOf(surface.polygon)) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 1e-6) continue;
      const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const n: Point = [((b[1] - a[1]) / length) * 0.05, (-(b[0] - a[0]) / length) * 0.05];
      const left = wet(mid[0] - n[0], mid[1] - n[1]);
      const right = wet(mid[0] + n[0], mid[1] + n[1]);
      if (left && right) continue; // open water on both sides
      const timber = () => revetments.some((r) => r.line.some((c, i) => i > 0 && distanceToSegment(...mid, r.line[i - 1], c) < 0.5));
      const kind: SurfaceKind = quays.some((q) => distanceToOutline(q.polygon, ...mid) < 0.3) ? 'wall' : timber() ? 'timber' : 'bank';
      // The face looks towards the water.
      const [p, q] = right ? [a, b] : [b, a];
      wall(p, q, kind, () => level - ASSUMED.belowWater, h.ground);
    }
  }

  // Retaining walls beside ramps, and the wall above a tunnel mouth.
  const ceiling: HeightAt = (x, y) => h.sunken(x, y) + ASSUMED.tunnelHeadroom;
  const lift = (p: Point, at: HeightAt): [number, number, number] => [...p, at(...p)];
  for (const s of h.ramps) {
    const others = [...h.ramps].filter((o) => o !== s);
    const touches = (p: Point) => others.some((o) => distanceToOutline(o.polygon, ...p) < 0.05);
    for (const [a, b] of edgesOf(s.polygon)) {
      const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (touches(mid)) continue;
      const outward: Point = [mid[0] + (b[1] - a[1]) * 1e-3, mid[1] - (b[0] - a[0]) * 1e-3];
      const [p, q] = contains(s.polygon, ...outward) ? [a, b] : [b, a];
      // The outer corners of the ramp belong to the corners of the tunnel.
      const [pt, qt] = [p, q].map((c) => (touches(c) ? tunnelPoint(c) : tunnelCorner(c) ?? tunnelPoint(c)));
      const portal = pt && qt && Math.hypot(pt[0] - qt[0], pt[1] - qt[1]) > 0.5 * Math.hypot(p[0] - q[0], p[1] - q[1]);
      wall(p, q, 'wall', portal ? ceiling : h.sunken, h.ground);
      if (!portal) continue;
      // Bridge the strip between ramp and tunnel.
      const along = splitByGrid(p, q, half, cell);
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const across = along.map((c): Point => {
        const t = Math.hypot(c[0] - p[0], c[1] - p[1]) / length;
        return [pt[0] + t * (qt[0] - pt[0]), pt[1] + t * (qt[1] - pt[1])];
      });
      for (let i = 0; i + 1 < along.length; i++) {
        const [a0, a1, b0, b1] = [along[i], along[i + 1], across[i], across[i + 1]];
        mesh.fan(s.kind, [lift(a0, h.sunken), lift(a1, h.sunken), lift(b1, h.sunken), lift(b0, h.sunken)]);
        mesh.fan('wall', [lift(a0, ceiling), lift(b0, ceiling), lift(b1, ceiling), lift(a1, ceiling)], false);
      }
      if (!touches(p)) wall(p, pt, 'wall', h.sunken, ceiling);
      if (!touches(q)) wall(qt, q, 'wall', h.sunken, ceiling);
    }
  }
  for (const t of tunnels) {
    for (const piece of cutByGrid(t.polygon, half, cell)) mesh.fan('wall', piece.map(([x, y]): [number, number, number] => [x, y, ceiling(x, y)]).reverse());
    for (const [a, b] of edgesOf(t.polygon)) {
      if ([...h.ramps].some((r) => distanceToOutline(r.polygon, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2) < PORTAL_GAP)) continue;
      const mid: Point = [(a[0] + b[0]) / 2 + (b[1] - a[1]) * 1e-3, (a[1] + b[1]) / 2 - (b[0] - a[0]) * 1e-3];
      const [p, q] = contains(t.polygon, ...mid) ? [a, b] : [b, a];
      wall(p, q, 'wall', h.sunken, ceiling);
    }
  }

  // Bridge decks as slabs. Road surfaces lie just above them.
  for (const d of h.decks) {
    const top: HeightAt = (x, y) => d.at(x, y) - 0.03;
    const bottom: HeightAt = (x, y) => d.at(x, y) - ASSUMED.deckThickness;
    for (const piece of cutByGrid(d.polygon, half, cell)) {
      mesh.fan('concrete', piece.map(([x, y]) => [x, y, top(x, y)]));
      mesh.fan('concrete', piece.map(([x, y]): [number, number, number] => [x, y, bottom(x, y)]).reverse());
    }
    for (const [a, b] of edgesOf(d.polygon)) {
      const mid: Point = [(a[0] + b[0]) / 2 + (b[1] - a[1]) * 1e-3, (a[1] + b[1]) / 2 - (b[0] - a[0]) * 1e-3];
      const [p, q] = contains(d.polygon, ...mid) ? [b, a] : [a, b];
      wall(p, q, 'concrete', bottom, top);
    }
  }

  for (const r of rails) addRails(mesh, r, h, half);
  addSurroundings(mesh, half, cell, h, wet, waters);
  return mesh;
}

/** Two rails along each centre line from the BGT. */
function addRails(mesh: MeshBuilder, track: BgtLine, h: Heights, half: number): void {
  const at: HeightAt = (x, y) => (track.level > 0 ? (deckFor(h.decks, x, y)?.at(x, y) ?? h.ground(x, y)) : track.level < 0 ? h.sunken(x, y) : h.ground(x, y));
  for (let i = 0; i + 1 < track.line.length; i++) {
    const pts = splitByGrid(track.line[i], track.line[i + 1], half, 5);
    for (let k = 0; k + 1 < pts.length; k++) {
      const [a, b] = [pts[k], pts[k + 1]];
      if (Math.max(Math.abs(a[0]), Math.abs(a[1]), Math.abs(b[0]), Math.abs(b[1])) > half) continue;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 1e-6) continue;
      const n: Point = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
      for (const side of [-1, 1]) {
        const offset = (p: Point, s: number): Point => [p[0] + n[0] * s, p[1] + n[1] * s];
        const [l, r] = [side * (ASSUMED.gauge / 2) + 0.04, side * (ASSUMED.gauge / 2) - 0.04];
        const [za, zb] = [at(...a), at(...b)];
        const [al, bl, ar, br] = [offset(a, l), offset(b, l), offset(a, r), offset(b, r)];
        const [ta, tb] = [za + ASSUMED.railHeight, zb + ASSUMED.railHeight];
        mesh.fan('rail', [[...ar, ta], [...br, tb], [...bl, tb], [...al, ta]], false);
        mesh.fan('rail', [[...ar, za], [...br, zb], [...br, tb], [...ar, ta]], false);
        mesh.fan('rail', [[...bl, zb], [...al, za], [...al, ta], [...bl, tb]], false);
      }
    }
  }
}

/** Continues the edge of the square outwards, so the model does not end in air. */
function addSurroundings(
  mesh: MeshBuilder, half: number, cell: number, h: Heights,
  wet: (x: number, y: number) => boolean, waters: { surface: BgtSurface; level: number }[],
): void {
  const n = Math.round((2 * half) / cell);
  const inner = 1 - 1e-6;
  const levelAt = (x: number, y: number) => {
    const [ix, iy] = [x * inner, y * inner];
    return wet(ix, iy) ? waters.find((w) => contains(w.surface.polygon, ix, iy))!.level : Infinity;
  };
  const far = (h.ground(-half, -half) + h.ground(half, -half) + h.ground(half, half) + h.ground(-half, half)) / 4 - 1;
  const out = half + OUTSIDE;
  const k = out / half;
  const corners: Point[] = [[-half, -half], [half, -half], [half, half], [-half, half]];
  corners.forEach((a, c) => {
    const b = corners[(c + 1) % 4];
    const at = (i: number): Point => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
    // Level with the water where the edge crosses it, otherwise with the ground.
    const height = (i: number) => Math.min(h.ground(...at(i)), ...[i - 0.5, i, i + 0.5].map((k) => levelAt(...at(Math.max(0, Math.min(n, k))))));
    for (let i = 0; i < n; i++) {
      const [p, q] = [at(i), at(i + 1)];
      mesh.fan('outside', [[...p, height(i)], [p[0] * k, p[1] * k, far], [q[0] * k, q[1] * k, far], [...q, height(i + 1)]]);
    }
  });
}
