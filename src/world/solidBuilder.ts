/** Collects simple solids into one geometry, with texture coordinates in metres. */
import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from 'three';

type P3 = [number, number, number];

/** Takes local coordinates (east, north, height), gives scene geometry. */
export class SolidBuilder {
  private positions: number[] = [];
  private uvs: number[] = [];

  /** Corners counter-clockwise from the front. */
  quad(a: P3, b: P3, c: P3, d: P3): void {
    const w = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const h = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    this.triangle(a, b, c, [0, 0], [w, 0], [w, h]);
    this.triangle(a, c, d, [0, 0], [w, h], [0, h]);
  }

  private triangle(a: P3, b: P3, c: P3, ta: number[], tb: number[], tc: number[]): void {
    for (const p of [a, b, c]) this.positions.push(p[0], p[2], -p[1]);
    this.uvs.push(...ta, ...tb, ...tc);
  }

  /** A wall of some thickness between two points on sloping ground. */
  wall(a: P3, b: P3, height: number, thickness: number, sink = 0.15): void {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 0.05) return;
    const [nx, ny] = [((b[1] - a[1]) / l) * (thickness / 2), (-(b[0] - a[0]) / l) * (thickness / 2)];
    const at = (p: P3, side: number, up: number): P3 => [p[0] + nx * side, p[1] + ny * side, p[2] + up];
    const [lo, hi] = [-sink, height];
    this.quad(at(a, 1, lo), at(b, 1, lo), at(b, 1, hi), at(a, 1, hi));
    this.quad(at(b, -1, lo), at(a, -1, lo), at(a, -1, hi), at(b, -1, hi));
    this.quad(at(a, 1, hi), at(b, 1, hi), at(b, -1, hi), at(a, -1, hi));
    this.quad(at(a, -1, lo), at(a, 1, lo), at(a, 1, hi), at(a, -1, hi));
    this.quad(at(b, 1, lo), at(b, -1, lo), at(b, -1, hi), at(b, 1, hi));
  }

  /** An outline pulled up from bottom to top. */
  prism(outline: [number, number][], bottom: number, top: number, under = false): void {
    const pts = outline.map((p) => new Vector2(...p));
    if (ShapeUtils.area(pts) < 0) pts.reverse();
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length];
      this.quad([a.x, a.y, bottom], [b.x, b.y, bottom], [b.x, b.y, top], [a.x, a.y, top]);
    });
    for (const [i, j, k] of ShapeUtils.triangulateShape(pts, [])) {
      const [a, b, c] = [pts[i], pts[j], pts[k]];
      const up = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y) > 0;
      const face = (z: number, flip: boolean) => {
        const [q, r] = up !== flip ? [b, c] : [c, b];
        this.triangle([a.x, a.y, z], [q.x, q.y, z], [r.x, r.y, z], [a.x, a.y], [q.x, q.y], [r.x, r.y]);
      };
      face(top, false);
      if (under) face(bottom, true);
    }
  }

  get empty(): boolean {
    return !this.positions.length;
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uvs), 2));
    g.computeVertexNormals();
    return g;
  }
}
