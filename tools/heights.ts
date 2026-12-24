/**
 * Turns the height rasters into the heights the model needs: the ground, the
 * sunken ramps and tunnel floor under it, bridge decks over it, and water levels.
 */
import type { BgtSurface } from './bgt.ts';
import { type Polygon, contains, distanceToOutline } from './geometry.ts';
import { type Mask, type Raster, cellCentre, dilate, fillHoles, like, maskOf, quantile, sample, valuesIn } from './raster.ts';

export interface Deck { polygon: Polygon; at: (x: number, y: number) => number }
export interface WaterBody { surface: BgtSurface; level: number }

export interface Heights {
  /** Ground at level 0, continued under buildings, water and bridges. */
  ground: (x: number, y: number) => number;
  /** Ramps to a tunnel and the tunnel floor. Equals the ground where a ramp has come up. */
  sunken: (x: number, y: number) => number;
  /** Ground surfaces that follow `sunken` instead of `ground`. */
  ramps: Set<BgtSurface>;
  decks: Deck[];
  water: WaterBody[];
}

const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Bilinear between the corners of the terrain grid, so the mesh matches exactly. */
export function onGrid(f: (x: number, y: number) => number, half: number, cell: number): (x: number, y: number) => number {
  const n = Math.round((2 * half) / cell);
  const nodes = new Float64Array((n + 1) * (n + 1)).fill(NaN);
  const node = (i: number, j: number) => {
    const k = j * (n + 1) + i;
    if (Number.isNaN(nodes[k])) nodes[k] = f(-half + i * cell, -half + j * cell);
    return nodes[k];
  };
  return (x, y) => {
    const u = Math.max(0, Math.min(n, (x + half) / cell));
    const v = Math.max(0, Math.min(n, (y + half) / cell));
    const i = Math.min(n - 1, Math.floor(u));
    const j = Math.min(n - 1, Math.floor(v));
    const [s, t] = [u - i, v - j];
    return (node(i, j) * (1 - s) + node(i + 1, j) * s) * (1 - t) + (node(i, j + 1) * (1 - s) + node(i + 1, j + 1) * s) * t;
  };
}

/** Connected parts of a mask. Zero is background. */
export function label(r: Raster, m: Mask): Int32Array {
  const out = new Int32Array(m.length);
  let n = 0;
  for (let start = 0; start < m.length; start++) {
    if (!m[start] || out[start]) continue;
    out[start] = ++n;
    const stack = [start];
    while (stack.length) {
      const k = stack.pop()!;
      const i = k % r.nx;
      for (const q of [i ? k - 1 : -1, i < r.nx - 1 ? k + 1 : -1, k - r.nx, k + r.nx]) {
        if (q >= 0 && q < m.length && m[q] && !out[q]) { out[q] = n; stack.push(q); }
      }
    }
  }
  return out;
}

/** The BGT draws the wall above a tunnel mouth as a strip between ramp and tunnel. */
export const PORTAL_GAP = 0.5;

const BIN = 0.05;
const MIN_RETURNS = 20;

/** The most common height and the share of values within 10 cm of it. */
export function flattest(values: number[]): { level: number; share: number } {
  const bins = new Map<number, number>();
  for (const v of values) bins.set(Math.round(v / BIN), (bins.get(Math.round(v / BIN)) ?? 0) + 1);
  let best = 0;
  let bin = 0;
  for (const b of bins.keys()) {
    const c = (bins.get(b - 1) ?? 0) + bins.get(b)! + (bins.get(b + 1) ?? 0);
    if (c > best || (c === best && b < bin)) { best = c; bin = b; }
  }
  const near = values.filter((v) => Math.abs(v - bin * BIN) <= 0.1);
  return { level: quantile(near, 0.5), share: values.length ? near.length / values.length : 0 };
}

/**
 * Laser light rarely returns from water, and the few returns may be reeds or
 * land that was dug away since. Water that connects shares one level, taken
 * from the part whose returns are flattest.
 */
function waterLevels(dtm: Raster, water: BgtSurface[], decks: Polygon[], ground: Raster): WaterBody[] {
  const all = maskOf(dtm, water.map((w) => w.polygon));
  const deck = maskOf(dtm, decks);
  const joined = label(dtm, dilate(dtm, all.map((v, k) => v || deck[k] ? 1 : 0), 1));
  const dry = dilate(dtm, all.map((v) => (v ? 0 : 1)), 2);
  const deckEdge = dilate(dtm, deck, 1);
  const parts = water.map((surface) => {
    const own = maskOf(dtm, [surface.polygon]);
    let part = 0;
    const cells: number[] = [];
    const shore: number[] = [];
    own.forEach((v, k) => {
      if (!v) return;
      part ||= joined[k];
      shore.push(ground.data[k]);
      if (!dry[k] && !deckEdge[k] && !Number.isNaN(dtm.data[k])) cells.push(dtm.data[k]);
    });
    return { surface, part, cells, shore };
  }).filter((p) => p.part);
  return parts.map(({ surface, part }) => {
    const group = parts.filter((p) => p.part === part);
    let best = { level: NaN, share: 0 };
    for (const p of group) {
      if (p.cells.length < MIN_RETURNS) continue;
      const f = flattest(p.cells);
      if (f.share > best.share) best = f;
    }
    // No usable returns at all: stay just under the lowest part of the shore.
    const level = Number.isNaN(best.level) ? quantile(group.flatMap((p) => p.shore), 0.05) - 0.2 : best.level;
    return { surface, level };
  });
}

/** Least squares plane through points, dropping railings, cars and gaps. */
export function fitPlane(points: [number, number, number][]): (x: number, y: number) => number {
  const median = quantile(points.map((p) => p[2]), 0.5);
  let plane = [0, 0, median];
  const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
  for (const tolerance of [0.6, 0.3, 0.15]) {
    const near = points.filter((p) => Math.abs(p[2] - (plane[0] * (p[0] - cx) + plane[1] * (p[1] - cy) + plane[2])) < tolerance);
    if (near.length < 8) break;
    let [xx, xy, yy, x, y, xz, yz, z] = [0, 0, 0, 0, 0, 0, 0, 0];
    for (const p of near) {
      const [a, b, c] = [p[0] - cx, p[1] - cy, p[2]];
      xx += a * a; xy += a * b; yy += b * b; x += a; y += b; xz += a * c; yz += b * c; z += c;
    }
    const n = near.length;
    const [mx, my, mz] = [x / n, y / n, z / n];
    const [sxx, sxy, syy, sxz, syz] = [xx / n - mx * mx, xy / n - mx * my, yy / n - my * my, xz / n - mx * mz, yz / n - my * mz];
    const det = sxx * syy - sxy * sxy;
    if (det < 1e-6) { plane = [0, 0, mz]; continue; }
    const a = (sxz * syy - syz * sxy) / det;
    const b = (syz * sxx - sxz * sxy) / det;
    plane = [a, b, mz - a * mx - b * my];
  }
  return (px, py) => plane[0] * (px - cx) + plane[1] * (py - cy) + plane[2];
}

export function buildHeights(dtm: Raster, dsm: Raster, surfaces: BgtSurface[], half: number, cell: number): Heights {
  const at = (level: number) => surfaces.filter((s) => s.level === level);
  const tunnels = surfaces.filter((s) => s.level < 0 && s.collection === 'tunneldeel');
  const water = at(0).filter((s) => s.kind === 'water');
  const deckPolygons = surfaces.filter((s) => s.collection === 'overbruggingsdeel' && s.level > 0).map((s) => s.polygon);

  // Ramps: ground surfaces that meet a tunnel mouth well below the ground above it.
  const ramps = new Set<BgtSurface>();
  for (const t of tunnels) {
    const above = quantile(valuesIn(dtm, maskOf(dtm, [t.polygon])), 0.5);
    for (const s of at(0)) {
      if (s.collection !== 'wegdeel') continue;
      if (!s.polygon[0].some(([x, y]) => distanceToOutline(t.polygon, x, y) < PORTAL_GAP)) continue;
      const near: number[] = [];
      maskOf(dtm, [s.polygon]).forEach((v, k) => {
        if (!v || Number.isNaN(dtm.data[k])) return;
        const [x, y] = cellCentre(dtm, k);
        if (distanceToOutline(t.polygon, x, y) < 4) near.push(dtm.data[k]);
      });
      if (near.length && quantile(near, 0.5) < above - 1.5) ramps.add(s);
    }
  }
  const rampMask = maskOf(dtm, [...ramps].map((s) => s.polygon));

  const waterMask = maskOf(dtm, water.map((w) => w.polygon));
  const nearRamp = dilate(dtm, rampMask, 2);
  const dry = fillHoles(like(dtm, dtm.data.map((v, k) => (waterMask[k] || nearRamp[k] ? NaN : v))));
  const levels = waterLevels(dtm, water, deckPolygons, dry);

  // The shore never lies under the water beside it.
  for (const w of levels) {
    const own = maskOf(dtm, [w.surface.polygon]);
    const shore = dilate(dtm, own, 4);
    for (let k = 0; k < shore.length; k++) if (shore[k] && dry.data[k] < w.level + 0.05) dry.data[k] = w.level + 0.05;
  }
  const ground = onGrid((x, y) => sample(dry, x, y), half, cell);

  let sunken = ground;
  if (ramps.size) {
    const tunnelMask = maskOf(dtm, tunnels.map((t) => t.polygon));
    // Cells along the walls mix the ramp with the ground above it.
    const edge = dilate(dtm, rampMask.map((v) => (v ? 0 : 1)), 1);
    const low = like(dtm, dtm.data.map((v, k) => (edge[k] ? NaN : v)));
    spanTunnel(low, dilate(dtm, tunnelMask, 2), rampMask);
    const filled = fillHoles(low);
    sunken = onGrid((x, y) => {
      const g = sample(dry, x, y);
      const s = sample(filled, x, y);
      return g + (s - g) * smoothstep(0.05, 0.4, Math.abs(s - g));
    }, half, cell);
  }

  const covered = maskOf(dtm, deckPolygons);
  const land = new Uint8Array(covered.length).map((_, k) => (!covered[k] && !waterMask[k] ? 1 : 0));
  const decks = deckPolygons.filter((p) => p[0].some(([x, y]) => Math.abs(x) < half && Math.abs(y) < half)).map((polygon): Deck => {
    const points: [number, number, number][] = [];
    const own = maskOf(dsm, [polygon]);
    own.forEach((v, k) => { if (v && !Number.isNaN(dsm.data[k])) points.push([...cellCentre(dsm, k), dsm.data[k]]); });
    const plane = points.length >= 8 ? fitPlane(points) : ground;
    const landCells: [number, number][] = [];
    // Meet the road at both ends, follow the measured deck in between. Land far
    // below the deck is what the bridge crosses, not where it starts.
    dilate(dtm, own, 3).forEach((v, k) => {
      const c = cellCentre(dtm, k);
      if (v && land[k] && Math.abs(dry.data[k] - plane(...c)) < 0.6) landCells.push(c);
    });
    return {
      polygon,
      at: (x, y) => {
        let d = Infinity;
        for (const c of landCells) d = Math.min(d, Math.hypot(c[0] - x, c[1] - y));
        const z = plane(x, y);
        const gap = ground(x, y) - z;
        // Beside an abutment the ground drops away; the deck does not follow it.
        return z + gap * (1 - smoothstep(0.4, 2.5, d)) * (1 - smoothstep(0.4, 0.9, Math.abs(gap)));
      },
    };
  });
  return { ground, sunken, ramps, decks, water: levels };
}

/** Runs the floor in a straight slope from one tunnel mouth to the other. */
function spanTunnel(low: Raster, tunnel: Mask, ramp: Mask): void {
  const inside: number[] = [];
  const known = valuesIn(low, ramp);
  if (!known.length) return;
  const start = quantile(known, 0.1);
  const free = new Uint8Array(low.data.length);
  for (let k = 0; k < free.length; k++) {
    if (tunnel[k] || (ramp[k] && Number.isNaN(low.data[k]))) { free[k] = 1; low.data[k] = start; inside.push(k); }
  }
  for (let pass = 0; pass < 20000; pass++) {
    let change = 0;
    for (const k of inside) {
      let sum = 0;
      let n = 0;
      for (const q of [k - 1, k + 1, k - low.nx, k + low.nx]) {
        if (q < 0 || q >= free.length || (!free[q] && (!ramp[q] || Number.isNaN(low.data[q])))) continue;
        sum += low.data[q];
        n++;
      }
      if (!n) continue;
      const next = low.data[k] + 1.8 * (sum / n - low.data[k]);
      change = Math.max(change, Math.abs(next - low.data[k]));
      low.data[k] = next;
    }
    if (change < 1e-5) break;
  }
}

export function deckFor(decks: Deck[], x: number, y: number): Deck | undefined {
  return decks.find((d) => contains(d.polygon, x, y));
}
