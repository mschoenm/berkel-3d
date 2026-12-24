import type { Mesh } from './format.ts';

/** Area of the roof seen from above, in square metres. */
export function footprint(mesh: Mesh, [start, count]: [number, number]): number {
  let sum = 0;
  const p = mesh.positions;
  for (let i = start; i < start + count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[i + k] * 3);
    sum += Math.abs((p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1])) / 2;
  }
  return sum;
}
