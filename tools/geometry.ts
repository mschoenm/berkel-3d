/** Plane geometry used by the pipeline. */
import earcut from 'earcut';

export type Point = [number, number];
export type Ring = Point[];
/** Outer ring followed by holes, without repeated closing points. */
export type Polygon = Ring[];

export function ringArea(r: ArrayLike<ArrayLike<number>>): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
}

export function bounds(p: Polygon): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of p[0]) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

export function contains(p: Polygon, x: number, y: number): boolean {
  let inside = false;
  for (const r of p) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [ax, ay] = r[i];
      const [bx, by] = r[j];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
  }
  return inside;
}

export function closestOnSegment(x: number, y: number, a: Point, b: Point): Point {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0;
  return [a[0] + t * dx, a[1] + t * dy];
}

export function distanceToSegment(x: number, y: number, a: Point, b: Point): number {
  const p = closestOnSegment(x, y, a, b);
  return Math.hypot(x - p[0], y - p[1]);
}

export function distanceToOutline(p: Polygon, x: number, y: number): number {
  let d = Infinity;
  for (const r of p) for (let i = 0, j = r.length - 1; i < r.length; j = i++) d = Math.min(d, distanceToSegment(x, y, r[j], r[i]));
  return d;
}

/** Counter-clockwise triangles. */
export function triangulate(p: Polygon): [Point, Point, Point][] {
  const pts = p.flat();
  const holes: number[] = [];
  let n = p[0].length;
  for (const h of p.slice(1)) { holes.push(n); n += h.length; }
  const idx = earcut(pts.flat(), holes);
  const out: [Point, Point, Point][] = [];
  for (let i = 0; i < idx.length; i += 3) {
    const t: [Point, Point, Point] = [pts[idx[i]], pts[idx[i + 1]], pts[idx[i + 2]]];
    const a = ringArea(t);
    if (Math.abs(a) < 1e-9) continue;
    out.push(a > 0 ? t : [t[0], t[2], t[1]]);
  }
  return out;
}

/** Keeps the part of a convex ring where `sign * (coordinate - at) >= 0`. */
function clipHalf(ring: Ring, axis: 0 | 1, at: number, sign: 1 | -1): Ring {
  const out: Ring = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const da = sign * (a[axis] - at);
    const db = sign * (b[axis] - at);
    if (da >= 0) out.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      // Order the end points so both neighbours of an edge get the same crossing.
      const [p, q] = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? [a, b] : [b, a];
      const t = (at - p[axis]) / (q[axis] - p[axis]);
      const c: Point = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
      c[axis] = at;
      out.push(c);
    }
  }
  return out;
}

export function clipToBox(ring: Ring, x0: number, y0: number, x1: number, y1: number): Ring {
  let r = clipHalf(ring, 0, x0, 1);
  if (r.length) r = clipHalf(r, 0, x1, -1);
  if (r.length) r = clipHalf(r, 1, y0, 1);
  if (r.length) r = clipHalf(r, 1, y1, -1);
  return r;
}

/**
 * Cuts a polygon along a square grid so it can follow the terrain. Pieces are
 * convex and counter-clockwise. A cell that is covered completely comes back
 * as one square, whatever triangles it was made of.
 */
export function cutByGrid(p: Polygon, half: number, cell: number): Ring[] {
  const cells = new Map<string, { i: number; j: number; area: number; pieces: Ring[] }>();
  const n = Math.round((2 * half) / cell);
  const clampCell = (v: number) => Math.max(0, Math.min(n - 1, v));
  for (const t of triangulate(p)) {
    const xs = t.map((q) => q[0]);
    const ys = t.map((q) => q[1]);
    if (Math.max(...xs) <= -half || Math.min(...xs) >= half || Math.max(...ys) <= -half || Math.min(...ys) >= half) continue;
    const i0 = clampCell(Math.floor((Math.min(...xs) + half) / cell));
    const i1 = clampCell(Math.floor((Math.max(...xs) + half) / cell));
    const j0 = clampCell(Math.floor((Math.min(...ys) + half) / cell));
    const j1 = clampCell(Math.floor((Math.max(...ys) + half) / cell));
    for (let i = i0; i <= i1; i++) {
      const x = -half + i * cell;
      let column = clipHalf(t, 0, x, 1);
      if (column.length) column = clipHalf(column, 0, x + cell, -1);
      if (column.length < 3) continue;
      for (let j = j0; j <= j1; j++) {
        const y = -half + j * cell;
        let piece = clipHalf(column, 1, y, 1);
        if (piece.length) piece = clipHalf(piece, 1, y + cell, -1);
        if (piece.length < 3) continue;
        const area = ringArea(piece);
        if (area < 1e-7) continue;
        const key = `${i},${j}`;
        const c = cells.get(key) ?? { i, j, area: 0, pieces: [] };
        c.area += area;
        c.pieces.push(piece);
        cells.set(key, c);
      }
    }
  }
  const out: Ring[] = [];
  const boxes = p.map((r) => bounds([r]));
  for (const c of cells.values()) {
    const x = -half + c.i * cell;
    const y = -half + c.j * cell;
    if (c.area > cell * cell * (1 - 1e-6)) {
      out.push([[x, y], [x + cell, y], [x + cell, y + cell], [x, y + cell]]);
      continue;
    }
    // Fewer triangles: cut the outline itself. Not valid where a hole reaches
    // into the cell or the cut falls apart badly, which the area shows.
    const hole = boxes.slice(1).some((b) => b[0] < x + cell && b[2] > x && b[1] < y + cell && b[3] > y);
    const simple = hole || c.pieces.length === 1 ? [] : triangulate([clipToBox(p[0], x, y, x + cell, y + cell)]);
    const area = simple.reduce((t, q) => t + ringArea(q), 0);
    out.push(...(simple.length && simple.length < c.pieces.reduce((t, q) => t + q.length - 2, 0) && Math.abs(area - c.area) < 1e-6 ? simple : c.pieces));
  }
  return out;
}

/** Splits a segment where it crosses the grid, so walls follow the terrain edge. */
export function splitByGrid(a: Point, b: Point, half: number, cell: number): Point[] {
  const ts = [0, 1];
  for (const axis of [0, 1] as const) {
    const [p, q] = [a[axis], b[axis]];
    if (p === q) continue;
    const lo = Math.ceil((Math.min(p, q) + half) / cell);
    const hi = Math.floor((Math.max(p, q) + half) / cell);
    for (let k = lo; k <= hi; k++) {
      const t = (-half + k * cell - p) / (q - p);
      if (t > 1e-6 && t < 1 - 1e-6) ts.push(t);
    }
  }
  return ts.sort((s, t) => s - t).map((t) => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
}
