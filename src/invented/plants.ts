/**
 * INVENTED: the shape of trees and bushes. Place, height and crown radius are
 * measured; species, branches and leaves are not known.
 *
 * Shapes have height 1 and crown radius 1 and are scaled per plant.
 */
import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { random } from './random.ts';

export interface TreeShape { wood: BufferGeometry; leaves: BufferGeometry }

/** Usual height and radius, to keep proportions natural before scaling. */
const HEIGHT = 7;
const RADIUS = 2.2;

class Triangles {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  indices: number[] = [];
  /** Random number per leaf card, to let leaves fall one by one. */
  cards: number[] = [];

  vertex(p: Vector3, n: Vector3, u: number, v: number, card = 0): number {
    this.positions.push(p.x / RADIUS, p.y / HEIGHT, p.z / RADIUS);
    this.normals.push(n.x, n.y, n.z);
    this.uvs.push(u, v);
    this.cards.push(card);
    return this.positions.length / 3 - 1;
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normals), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uvs), 2));
    g.setAttribute('card', new BufferAttribute(new Float32Array(this.cards), 1));
    g.setIndex(this.indices);
    return g;
  }
}

function limb(t: Triangles, a: Vector3, b: Vector3, ra: number, rb: number, sides: number): void {
  const axis = b.clone().sub(a).normalize();
  const side = new Vector3(axis.y, axis.z, axis.x).cross(axis).normalize();
  const other = new Vector3().crossVectors(axis, side);
  const first = t.positions.length / 3;
  for (let i = 0; i <= sides; i++) {
    const n = side.clone().multiplyScalar(Math.cos((i / sides) * 2 * Math.PI)).addScaledVector(other, Math.sin((i / sides) * 2 * Math.PI));
    t.vertex(a.clone().addScaledVector(n, ra), n, i / sides, 0);
    t.vertex(b.clone().addScaledVector(n, rb), n, i / sides, 1);
  }
  for (let i = 0; i < sides; i++) {
    const k = first + i * 2;
    t.indices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
  }
}

function card(t: Triangles, centre: Vector3, size: number, middle: Vector3, rnd: () => number): void {
  const out = centre.clone().sub(middle);
  // Shaded as part of a round crown, not as a flat sheet.
  const normal = out.clone().normalize().add(new Vector3(0, 0.35, 0)).normalize();
  const face = new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize().add(normal.clone().multiplyScalar(0.5)).normalize();
  const x = new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).cross(face).normalize().multiplyScalar(size / 2);
  const y = new Vector3().crossVectors(face, x);
  const k = t.positions.length / 3;
  const own = rnd();
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    t.vertex(centre.clone().addScaledVector(x, u * 2 - 1).addScaledVector(y, v * 2 - 1), normal, u, v, own);
  }
  t.indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
}

/** `far` leaves out twigs and most leaves, for trees too far away to tell. */
export function treeShape(seed: number, far = false): TreeShape {
  const rnd = random(seed * 7919 + 13);
  const wood = new Triangles();
  const leaves = new Triangles();
  const base = HEIGHT * (0.24 + rnd() * 0.08);
  const middle = new Vector3(0, (base + HEIGHT) / 2, 0);
  const crown = (HEIGHT - base) / 2;
  const top = new Vector3((rnd() - 0.5) * 0.3, HEIGHT * 0.86, (rnd() - 0.5) * 0.3);
  const bend = new Vector3((rnd() - 0.5) * 0.25, HEIGHT * 0.42, (rnd() - 0.5) * 0.25);
  limb(wood, new Vector3(0, -0.3, 0), bend, 0.15, 0.1, 7);
  limb(wood, bend, top, 0.1, 0.025, 5);
  const onTrunk = (y: number) => (y < bend.y ? bend.clone().multiplyScalar(y / bend.y) : bend.clone().lerp(top, (y - bend.y) / (top.y - bend.y)));
  /** Keeps a point inside the egg-shaped crown. */
  const inCrown = (p: Vector3, share: number) => {
    const d = p.clone().sub(middle);
    const l = Math.hypot(d.x / RADIUS, d.y / crown, d.z / RADIUS);
    return l > share ? d.multiplyScalar(share / l).add(middle) : p;
  };
  const primaries = 11;
  for (let i = 0; i < primaries; i++) {
    const f = i / (primaries - 1);
    const from = onTrunk(base * 0.95 + f * (HEIGHT * 0.8 - base));
    const a = i * 2.399 + rnd() * 0.6;
    const reach = RADIUS * (0.95 - 0.55 * f) * (0.8 + rnd() * 0.3);
    const to = inCrown(from.clone().add(new Vector3(Math.cos(a) * reach, reach * (0.45 + 0.7 * f), Math.sin(a) * reach)), 0.85);
    limb(wood, from, to, 0.05 * (1.2 - 0.6 * f), 0.015, 4);
    for (let j = 0; j < (far ? 0 : 4); j++) {
      const s = from.clone().lerp(to, 0.35 + j * 0.2);
      const e = inCrown(s.clone().add(new Vector3(rnd() - 0.5, rnd() * 0.7 - 0.05, rnd() - 0.5).multiplyScalar(1.5)), 0.97);
      limb(wood, s, e, 0.016, 0.006, 3);
      for (let k = 0; k < 2; k++) {
        const w = s.clone().lerp(e, 0.4 + k * 0.4);
        limb(wood, w, inCrown(w.clone().add(new Vector3(rnd() - 0.5, rnd() * 0.6, rnd() - 0.5).multiplyScalar(0.9)), 1), 0.007, 0.004, 2);
      }
      card(leaves, inCrown(e, 0.84), 1.15 + rnd() * 0.45, middle, rnd);
      card(leaves, inCrown(s.clone().lerp(e, 0.5), 0.8), 1 + rnd() * 0.4, middle, rnd);
    }
  }
  // Fill the outside of the crown evenly.
  const outer = far ? 40 : 46;
  for (let i = 0; i < outer; i++) {
    const y = 1 - (2 * (i + 0.5)) / outer;
    const r = Math.sqrt(1 - y * y);
    const p = new Vector3(Math.cos(i * 2.399) * r * RADIUS, y * crown, Math.sin(i * 2.399) * r * RADIUS).multiplyScalar(0.78 + rnd() * 0.06).add(middle);
    card(leaves, p, (far ? 1.7 : 1.2) + rnd() * 0.4, middle, rnd);
  }
  return { wood: wood.build(), leaves: leaves.build() };
}

export function bushShape(seed: number): TreeShape {
  const rnd = random(seed * 104729 + 7);
  const wood = new Triangles();
  const leaves = new Triangles();
  const middle = new Vector3(0, HEIGHT * 0.45, 0);
  for (let i = 0; i < 9; i++) {
    const a = i * 2.399;
    const lean = 0.35 + rnd() * 0.5;
    limb(wood, new Vector3(0, -0.2, 0), new Vector3(Math.cos(a) * RADIUS * lean, HEIGHT * (0.55 + rnd() * 0.35), Math.sin(a) * RADIUS * lean), 0.05, 0.015, 3);
  }
  for (let i = 0; i < 20; i++) {
    const y = 1 - (1.75 * (i + 0.5)) / 20;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const p = new Vector3(Math.cos(i * 2.399) * r * RADIUS * 0.68, middle.y + y * HEIGHT * 0.36, Math.sin(i * 2.399) * r * RADIUS * 0.68);
    // Sizes are divided by the usual proportions, so correct for them here.
    card(leaves, p, RADIUS * (0.95 + rnd() * 0.3), middle, rnd);
  }
  return { wood: wood.build(), leaves: leaves.build() };
}

/** A handful of grass blades, 1 high and 1 wide. */
export function tuftShape(): BufferGeometry {
  const rnd = random(77);
  const t = new Triangles();
  const up = new Vector3(0, 1, 0);
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2;
    const from = new Vector3(Math.cos(i * 2.4) * 0.3 * rnd(), -0.1, Math.sin(i * 2.4) * 0.3 * rnd());
    const tip = from.clone().add(new Vector3(Math.cos(a) * 0.35 * rnd(), 0.65 + rnd() * 0.45, Math.sin(a) * 0.35 * rnd()));
    const side = new Vector3(Math.sin(a), 0, -Math.cos(a)).multiplyScalar(0.05);
    const k = t.positions.length / 3;
    for (const p of [from.clone().add(side), from.clone().sub(side), tip]) t.vertex(p, up, 0, 0);
    t.indices.push(k, k + 1, k + 2);
  }
  // The other shapes are divided by the size of a tree.
  return t.build().scale(RADIUS, HEIGHT, RADIUS);
}
