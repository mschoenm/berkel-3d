/** Cuts the model into square tiles that the viewer loads by distance. */
import type { BuildingInfo, Mesh, MeshGroup } from '../src/shared/format.ts';
import { type TileGrid, tileAt } from '../src/shared/tiles.ts';

/** Collects vertices without doubles. */
class Part {
  positions: number[] = [];
  indices: number[] = [];
  green: number[] = [];
  sheltered: number[] = [];
  groups: MeshGroup[] = [];
  info: BuildingInfo[] = [];
  private seen = new Map<number, number>();

  /** Copies vertex `v` of a mesh once. */
  copy(mesh: Mesh, v: number): void {
    let at = this.seen.get(v);
    if (at === undefined) {
      this.seen.set(v, (at = this.positions.length / 3));
      this.positions.push(mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]);
      if (mesh.green) this.green.push(mesh.green[v]);
      if (mesh.sheltered) this.sheltered.push(mesh.sheltered[v]);
    }
    this.indices.push(at);
  }

  mesh(): Mesh {
    return {
      positions: new Float32Array(this.positions), indices: new Uint32Array(this.indices), groups: this.groups,
      ...(this.green.length ? { green: new Uint8Array(this.green) } : {}),
      ...(this.sheltered.length ? { sheltered: new Uint8Array(this.sheltered) } : {}),
    };
  }
}

const partOf = (parts: Map<string, Part>, key: string): Part => {
  let part = parts.get(key);
  if (!part) parts.set(key, (part = new Part()));
  return part;
};

/** The ground grid follows the tile borders, so whole triangles are divided. */
export function splitGround(mesh: Mesh, grid: TileGrid, keep: (kind: string, x: number, y: number) => boolean): Map<string, Mesh> {
  const parts = new Map<string, Part>();
  for (const group of mesh.groups) {
    const starts = new Map<Part, number>();
    for (let i = group.start; i < group.start + group.count; i += 3) {
      const [a, b, c] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
      const [x, y] = [0, 1].map((k) => (mesh.positions[a * 3 + k] + mesh.positions[b * 3 + k] + mesh.positions[c * 3 + k]) / 3);
      if (!keep(group.kind, x, y)) continue;
      const part = partOf(parts, tileAt(grid, x, y));
      if (!starts.has(part)) starts.set(part, part.indices.length);
      for (const v of [a, b, c]) part.copy(mesh, v);
    }
    for (const [part, start] of starts) part.groups.push({ kind: group.kind, start, count: part.indices.length - start });
  }
  return new Map([...parts].map(([k, p]) => [k, p.mesh()]));
}

type P = [number, number, number];

/** Cuts a polygon along one line, x or y equal to `at`. */
export function cut(polygon: P[], axis: 0 | 1, at: number): [below: P[], above: P[]] {
  const out: [P[], P[]] = [[], []];
  polygon.forEach((p, i) => {
    const q = polygon[(i + 1) % polygon.length];
    const [dp, dq] = [p[axis] - at, q[axis] - at];
    if (dp <= 0) out[0].push(p);
    if (dp >= 0) out[1].push(p);
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const t = dp / (dp - dq);
      const m: P = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
      m[axis] = at;
      out[0].push(m);
      out[1].push(m);
    }
  });
  return out;
}

/** Buildings are cut at the tile borders. Each part keeps the facts of the whole. */
export function splitBuildings(mesh: Mesh, info: BuildingInfo[], grid: TileGrid): Map<string, { mesh: Mesh; info: BuildingInfo[] }> {
  const parts = new Map<string, Part>();
  const lines = Array.from({ length: Math.ceil((2 * grid.half) / grid.size) + 1 }, (_, i) => -grid.half + i * grid.size);
  for (const b of info) {
    const here = new Map<Part, BuildingInfo>();
    for (const side of ['walls', 'roofs'] as const) {
      const starts = new Map<Part, number>();
      for (let i = b[side][0]; i < b[side][0] + b[side][1]; i += 3) {
        const corners = [0, 1, 2].map((k): P => {
          const v = mesh.indices[i + k] * 3;
          return [mesh.positions[v], mesh.positions[v + 1], mesh.positions[v + 2]];
        });
        let pieces = [corners];
        for (const axis of [0, 1] as const) {
          const [lo, hi] = [Math.min(...corners.map((p) => p[axis])), Math.max(...corners.map((p) => p[axis]))];
          for (const at of lines) {
            if (at > lo + 1e-3 && at < hi - 1e-3) pieces = pieces.flatMap((p) => cut(p, axis, at)).filter((p) => p.length > 2);
          }
        }
        for (const piece of pieces) {
          const [x, y] = [0, 1].map((k) => piece.reduce((t, p) => t + p[k], 0) / piece.length);
          const part = partOf(parts, tileAt(grid, x, y));
          if (!starts.has(part)) starts.set(part, part.indices.length);
          for (let k = 1; k + 1 < piece.length; k++) {
            for (const p of [piece[0], piece[k], piece[k + 1]]) {
              part.indices.push(part.positions.length / 3);
              part.positions.push(...p);
            }
          }
        }
      }
      for (const [part, start] of starts) {
        let own = here.get(part);
        if (!own) {
          here.set(part, (own = { ...b, walls: [0, 0], roofs: [0, 0] }));
          part.info.push(own);
        }
        own[side] = [start, part.indices.length - start];
      }
    }
  }
  return new Map([...parts].map(([k, p]) => {
    p.groups.push({ kind: 'building', start: 0, count: p.indices.length });
    return [k, { mesh: p.mesh(), info: p.info }];
  }));
}
