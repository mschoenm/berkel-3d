/** Collects triangles per surface kind and shares equal vertices. */
import type { Mesh, MeshGroup } from '../src/shared/format.ts';
import { SURFACE_KINDS, type SurfaceKind } from '../src/shared/surfaces.ts';

export type Point3 = [number, number, number];

export class MeshBuilder {
  private positions: number[] = [];
  private lookup = new Map<string, number>();
  private triangles = new Map<SurfaceKind, number[]>();

  private vertex(p: Point3, shared: boolean): number {
    const key = shared ? `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)},${Math.round(p[2] * 1000)}` : '';
    const known = shared ? this.lookup.get(key) : undefined;
    if (known !== undefined) return known;
    const n = this.positions.length / 3;
    this.positions.push(...p);
    if (shared) this.lookup.set(key, n);
    return n;
  }

  /**
   * Adds a convex face, counter-clockwise from the front. Draped surfaces
   * share vertices to be shaded smoothly; walls keep their own.
   */
  fan(kind: SurfaceKind, points: Point3[], shared = true): void {
    const idx = points.map((p) => this.vertex(p, shared));
    let list = this.triangles.get(kind);
    if (!list) this.triangles.set(kind, (list = []));
    for (let i = 1; i + 1 < idx.length; i++) {
      if (idx[0] !== idx[i] && idx[i] !== idx[i + 1] && idx[0] !== idx[i + 1]) list.push(idx[0], idx[i], idx[i + 1]);
    }
  }

  count(kind: SurfaceKind): number {
    return (this.triangles.get(kind)?.length ?? 0) / 3;
  }

  build(): Mesh {
    const groups: MeshGroup[] = [];
    const indices: number[][] = [];
    let start = 0;
    for (const kind of SURFACE_KINDS) {
      const list = this.triangles.get(kind);
      if (!list?.length) continue;
      groups.push({ kind, start, count: list.length });
      indices.push(list);
      start += list.length;
    }
    return { positions: Float32Array.from(this.positions), indices: Uint32Array.from(indices.flat()), groups };
  }
}
