/**
 * Finds triangles by place, for standing on the ground and bumping into walls.
 * Works on the same triangles that are drawn, in scene coordinates (y up).
 */
export class TriangleIndex {
  private corners: Float32Array;
  private starts: Uint32Array;
  private items: Uint32Array;
  private x0 = Infinity;
  private z0 = Infinity;
  private nx = 1;
  private nz = 1;
  private cell: number;

  /** `keep` decides per triangle from the upward part of its unit normal. */
  constructor(positions: Float32Array, indices: ArrayLike<number>, keep: (up: number) => boolean = () => true, cell = 2) {
    this.cell = cell;
    const kept: number[] = [];
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
      const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
      const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      if (l > 1e-9 && keep(ny / l)) kept.push(a, b, c);
    }
    const n = kept.length / 3;
    this.corners = new Float32Array(n * 9);
    let [x1, z1] = [-Infinity, -Infinity];
    kept.forEach((at, i) => {
      const [x, y, z] = [positions[at], positions[at + 1], positions[at + 2]];
      this.corners.set([x, y, z], i * 3);
      this.x0 = Math.min(this.x0, x); x1 = Math.max(x1, x);
      this.z0 = Math.min(this.z0, z); z1 = Math.max(z1, z);
    });
    if (n) {
      this.nx = Math.floor((x1 - this.x0) / cell) + 1;
      this.nz = Math.floor((z1 - this.z0) / cell) + 1;
    }
    this.starts = new Uint32Array(this.nx * this.nz + 1);
    const each = (visit: (cell: number, triangle: number) => void) => {
      for (let t = 0; t < n; t++) {
        const o = t * 9;
        const p = this.corners;
        const i0 = this.column(Math.min(p[o], p[o + 3], p[o + 6])), i1 = this.column(Math.max(p[o], p[o + 3], p[o + 6]));
        const j0 = this.row(Math.min(p[o + 2], p[o + 5], p[o + 8])), j1 = this.row(Math.max(p[o + 2], p[o + 5], p[o + 8]));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) visit(j * this.nx + i, t);
      }
    };
    each((c) => { this.starts[c + 1]++; });
    for (let c = 0; c < this.nx * this.nz; c++) this.starts[c + 1] += this.starts[c];
    this.items = new Uint32Array(this.starts[this.nx * this.nz]);
    const next = this.starts.slice();
    each((c, t) => { this.items[next[c]++] = t; });
  }

  private column = (x: number) => Math.max(0, Math.min(this.nx - 1, Math.floor((x - this.x0) / this.cell)));
  private row = (z: number) => Math.max(0, Math.min(this.nz - 1, Math.floor((z - this.z0) / this.cell)));

  /** Whether the triangles may reach a place. */
  near(x: number, z: number, margin: number): boolean {
    return x >= this.x0 - margin && z >= this.z0 - margin && x <= this.x0 + this.nx * this.cell + margin && z <= this.z0 + this.nz * this.cell + margin;
  }

  /** Heights of all triangles straight above or below a place. */
  heightsAt(x: number, z: number): number[] {
    const out: number[] = [];
    if (!this.items.length) return out;
    const c = this.row(z) * this.nx + this.column(x);
    const p = this.corners;
    for (let k = this.starts[c]; k < this.starts[c + 1]; k++) {
      const o = this.items[k] * 9;
      const [ax, az, bx, bz, cx, cz] = [p[o], p[o + 2], p[o + 3], p[o + 5], p[o + 6], p[o + 8]];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-9) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      if (u < -1e-3 || v < -1e-3 || u + v > 1.001) continue;
      out.push(u * p[o + 1] + v * p[o + 4] + (1 - u - v) * p[o + 7]);
    }
    return out;
  }

  /** Moves a ball out of the triangles it touches. Returns true if it moved. */
  pushOut(ball: { x: number; y: number; z: number }, radius: number, level = false): boolean {
    if (!this.items.length) return false;
    let moved = false;
    for (let pass = 0; pass < 4; pass++) {
      let hit = false;
      const i0 = this.column(ball.x - radius), i1 = this.column(ball.x + radius);
      const j0 = this.row(ball.z - radius), j1 = this.row(ball.z + radius);
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const c = j * this.nx + i;
          for (let k = this.starts[c]; k < this.starts[c + 1]; k++) {
            const q = closestPoint(this.corners, this.items[k] * 9, ball.x, ball.y, ball.z);
            let dx = ball.x - q[0], dz = ball.z - q[2];
            const dy = ball.y - q[1];
            const d = Math.hypot(dx, dy, dz);
            if (d >= radius - 1e-5 || d < 1e-9) continue;
            if (level) {
              // Walking: only sideways, as far as needed at this height.
              const flat = Math.hypot(dx, dz);
              if (flat < 1e-6) continue;
              const push = Math.sqrt(radius * radius - dy * dy) - flat;
              dx /= flat; dz /= flat;
              ball.x += dx * push; ball.z += dz * push;
            } else {
              const push = (radius - d) / d;
              ball.x += dx * push; ball.y += dy * push; ball.z += dz * push;
            }
            hit = moved = true;
          }
        }
      }
      if (!hit) break;
    }
    return moved;
  }
}

/** What the player asks about surfaces, from one index or from several tiles. */
export interface Surfaces {
  heightsAt: (x: number, z: number) => number[];
  pushOut: (ball: { x: number; y: number; z: number }, radius: number, level?: boolean) => boolean;
}

/** The surfaces of all tiles that are loaded. */
export class Layers implements Surfaces {
  readonly parts = new Set<TriangleIndex>();

  heightsAt(x: number, z: number): number[] {
    const out: number[] = [];
    for (const p of this.parts) if (p.near(x, z, 0)) out.push(...p.heightsAt(x, z));
    return out;
  }

  pushOut(ball: { x: number; y: number; z: number }, radius: number, level = false): boolean {
    let moved = false;
    for (const p of this.parts) if (p.near(ball.x, ball.z, radius)) moved = p.pushOut(ball, radius, level) || moved;
    return moved;
  }
}

/** Closest point on a triangle (Ericson, Real-Time Collision Detection, 5.1.5). */
export function closestPoint(p: ArrayLike<number>, o: number, x: number, y: number, z: number): [number, number, number] {
  const ax = p[o], ay = p[o + 1], az = p[o + 2];
  const abx = p[o + 3] - ax, aby = p[o + 4] - ay, abz = p[o + 5] - az;
  const acx = p[o + 6] - ax, acy = p[o + 7] - ay, acz = p[o + 8] - az;
  const on = (v: number, w: number): [number, number, number] => [ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w];
  const apx = x - ax, apy = y - ay, apz = z - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return on(0, 0);
  const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz;
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return on(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return on(d1 / (d1 - d3), 0);
  const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz;
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return on(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return on(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return on(1 - w, w);
  }
  const s = 1 / (va + vb + vc);
  return on(vb * s, vc * s);
}
