/** Draws what stands on the ground: plants, fences, lamp posts, cars. */
import {
  BoxGeometry, type BufferGeometry, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group, InstancedMesh, type Material, Matrix4, Mesh, MeshDepthMaterial,
  MeshStandardMaterial, Quaternion, Shape, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAR_COLOURS, LEAF_COLOURS } from '../invented/palette.ts';
import { bushShape, treeShape } from '../invented/plants.ts';
import { drawLeaves } from '../invented/textures.ts';
import { random } from '../invented/random.ts';
import { PLANT_PARS, plantVertex, weather, weathered } from '../weather/surface.ts';
import type { Objects } from '../shared/format.ts';
import { type SurfaceTextures, scaled } from './photos.ts';
import { SolidBuilder } from './solidBuilder.ts';

const UP = new Vector3(0, 1, 0);
const TREE_SHAPES = 5;
const BUSH_SHAPES = 3;

/** One draw call for many copies of a shape. */
function copies(geometry: BufferGeometry, material: Material, matrices: Matrix4[], colours?: Color[]): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, matrices.length);
  matrices.forEach((m, i) => { mesh.setMatrixAt(i, m); if (colours) mesh.setColorAt(i, colours[i]); });
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

const standing = (x: number, y: number, z: number, angle: number, scale: Vector3) =>
  new Matrix4().compose(new Vector3(x, z, -y), new Quaternion().setFromAxisAngle(UP, angle), scale);

function plants(list: Objects['trees'], shapes: number, make: (seed: number) => { wood: BufferGeometry; leaves: BufferGeometry }, bark: Material, leaf: Material, shade: Material, group: Group): void {
  for (let s = 0; s < shapes; s++) {
    const shape = make(s + 1);
    const matrices: Matrix4[] = [];
    const colours: Color[] = [];
    list.forEach(([x, y, z, height, radius], i) => {
      if (i % shapes !== s) return;
      const rnd = random(i * 31 + shapes);
      matrices.push(standing(x, y, z, rnd() * Math.PI * 2, new Vector3(radius * 1.08, height, radius * 1.08)));
      colours.push(new Color(LEAF_COLOURS[Math.floor(rnd() * LEAF_COLOURS.length)]).multiplyScalar(0.85 + rnd() * 0.3));
    });
    if (!matrices.length) continue;
    const foliage = copies(shape.leaves, leaf, matrices, colours);
    foliage.customDepthMaterial = shade;
    group.add(copies(shape.wood, bark, matrices), foliage);
  }
}

function carShapes(): { body: BufferGeometry; dark: BufferGeometry } {
  // Seen from the side, nose to the right.
  const extrude = (points: [number, number][], width: number, bevel: number) => {
    const shape = new Shape();
    points.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
    const g = new ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2 });
    return g.translate(0, 0, -(width - 2 * bevel) / 2).toNonIndexed();
  };
  const body = mergeGeometries([
    extrude([[-2.05, 0.35], [2.05, 0.35], [2.1, 0.62], [1.95, 0.8], [0.95, 0.95], [-2, 0.98], [-2.1, 0.7]], 1.76, 0.07),
    extrude([[-1.55, 1.38], [0.0, 1.4], [0.12, 1.42], [-0.2, 1.46], [-1.3, 1.45]], 1.36, 0.05),
  ]);
  const wheel = (x: number, z: number) => new CylinderGeometry(0.32, 0.32, 0.22, 14).rotateX(Math.PI / 2).translate(x, 0.32, z).toNonIndexed();
  const dark = mergeGeometries([
    extrude([[-1.92, 0.95], [0.85, 0.93], [0.1, 1.38], [-1.5, 1.38]], 1.5, 0.05),
    ...[-1.3, 1.32].flatMap((x) => [wheel(x, 0.78), wheel(x, -0.78)]),
  ]);
  return { body, dark };
}

export interface Street { object: Group; obstacles: SolidBuilder; setLamps: (on: number) => void }

export function createStreet(data: Objects, textures: SurfaceTextures): Street {
  const object = new Group();
  const obstacles = new SolidBuilder();
  const leafMap = drawLeaves();
  const looks = (name: 'bark' | 'planks' | 'leaves', along: number, up = along) => {
    const { map, relief } = scaled(textures(name), along, up);
    return { map, normalMap: relief };
  };
  const bark = weathered(new MeshStandardMaterial({ color: 0x7a6d5e, roughness: 1, ...looks('bark', 1, 0.4) }), { plant: 'wood' });
  const foliage = (kind: 'leaves' | 'evergreen') => {
    const leaf = weathered(new MeshStandardMaterial({ map: leafMap, alphaTest: 0.35, side: DoubleSide, roughness: 0.9, envMapIntensity: 0.7 }), { plant: kind });
    const shade = new MeshDepthMaterial({ map: leafMap, alphaTest: 0.35, side: DoubleSide });
    shade.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, weather);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${PLANT_PARS}`).replace('#include <project_vertex>', `${plantVertex(kind)}\n#include <project_vertex>`);
    };
    shade.customProgramCacheKey = () => `shade-${kind}`;
    return { leaf, shade };
  };
  const [tree, bush] = [foliage('leaves'), foliage('evergreen')];
  plants(data.trees, TREE_SHAPES, treeShape, bark, tree.leaf, tree.shade, object);
  plants(data.bushes, BUSH_SHAPES, bushShape, bark, bush.leaf, bush.shade, object);
  const box = (x: number, y: number, z: number, h: number, along: number, across: number, angle: number) => {
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    obstacles.prism([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]): [number, number] => [x + (u * along * c - v * across * s) / 2, y + (u * along * s + v * across * c) / 2]), z - 0.2, z + h);
  };
  for (const [x, y, z, h, r] of data.trees) box(x, y, z, 2.2, 0.14 * r + 0.1, 0.14 * r + 0.1, h);

  const add = (b: SolidBuilder, material: MeshStandardMaterial, name: string, green = false) => {
    if (b.empty) return;
    const mesh = new Mesh(b.build(), weathered(material, { green }));
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    object.add(mesh);
  };
  const [fences, hedges, metal, huts, canopies] = Array.from({ length: 5 }, () => new SolidBuilder());
  for (const [ax, ay, az, bx, by, bz, h] of data.fences) {
    fences.wall([ax, ay, az], [bx, by, bz], h, 0.06);
    obstacles.wall([ax, ay, az], [bx, by, bz], Math.max(h, 1), 0.06);
  }
  for (const [ax, ay, az, bx, by, bz, h] of data.hedges) {
    hedges.wall([ax, ay, az], [bx, by, bz], h, 0.6);
    obstacles.wall([ax, ay, az], [bx, by, bz], Math.max(h, 1), 0.6);
  }
  for (const [ax, ay, az, bx, by, bz] of data.railings) {
    const [a, b]: [number, number, number][] = [[ax, ay, az], [bx, by, bz]];
    obstacles.wall(a, b, 1.1, 0.06);
    const bar = (h: number, t: number) => metal.wall([a[0], a[1], a[2] + h - t], [b[0], b[1], b[2] + h - t], t, t, 0);
    bar(1.05, 0.06); bar(0.7, 0.03); bar(0.38, 0.03);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    metal.wall(a, [a[0] + ((b[0] - a[0]) / l) * 0.06, a[1] + ((b[1] - a[1]) / l) * 0.06, a[2]], 1.03, 0.06);
  }
  for (const b of data.blocks) {
    if (b.kind === 'hedge') hedges.prism(b.outline, b.bottom, b.top);
    else if (b.kind === 'canopy') {
      canopies.prism(b.outline, b.top - 0.14, b.top, true);
      continue; // open underneath
    } else (b.kind === 'jetty' ? fences : huts).prism(b.outline, b.bottom, b.top, true);
    if (b.kind !== 'jetty') obstacles.prism(b.outline, b.bottom - 0.3, b.top);
  }
  add(fences, new MeshStandardMaterial({ color: 0x8a7258, ...looks('planks', 1.5), roughness: 0.95 }), 'fences');
  add(hedges, new MeshStandardMaterial({ color: 0x4d6a33, ...looks('leaves', 1.1), roughness: 1 }), 'hedges', true);
  add(metal, new MeshStandardMaterial({ color: 0x6f767a, roughness: 0.55, metalness: 0.6 }), 'railings');
  add(huts, new MeshStandardMaterial({ color: 0x7d8674, roughness: 0.9 }), 'huts');
  add(canopies, new MeshStandardMaterial({ color: 0xb8b6b0, roughness: 0.8 }), 'canopies');

  const lampPlaces = data.lamps.map(([x, y, z, angle]) => standing(x, y, z, angle, new Vector3(1, 1, 1)));
  const post = mergeGeometries([
    new CylinderGeometry(0.045, 0.075, 5.6, 8).translate(0, 2.6, 0),
    new BoxGeometry(0.75, 0.05, 0.05).translate(0.33, 5.38, 0).toNonIndexed() as BufferGeometry,
  ].map((g) => (g.index ? g.toNonIndexed() : g)));
  object.add(copies(post, weathered(new MeshStandardMaterial({ color: 0x77807f, roughness: 0.5, metalness: 0.5 })), lampPlaces));
  const glow = new MeshStandardMaterial({ color: 0xd8dad4, roughness: 0.4, emissive: 0xffc98a, emissiveIntensity: 0 });
  object.add(copies(new BoxGeometry(0.55, 0.09, 0.2).translate(0.75, 5.34, 0), glow, lampPlaces));
  for (const [x, y, z] of data.lamps) box(x, y, z, 2.2, 0.16, 0.16, 0);

  const car = carShapes();
  const paint: Color[] = [];
  const places = data.cars.map(([x, y, z, angle], i) => {
    const rnd = random(i * 97 + 5);
    paint.push(new Color(CAR_COLOURS[Math.floor(rnd() * CAR_COLOURS.length)]));
    const size = 0.94 + rnd() * 0.12;
    box(x, y, z, 1.45, 4.3 * size, 1.8 * size, angle);
    return standing(x, y, z, angle + (rnd() < 0.5 ? Math.PI : 0) + (rnd() - 0.5) * 0.04, new Vector3(size, size * (0.97 + rnd() * 0.12), size));
  });
  object.add(
    copies(car.body, weathered(new MeshStandardMaterial({ roughness: 0.35, metalness: 0.25, envMapIntensity: 1.6 })), places, paint),
    copies(car.dark, weathered(new MeshStandardMaterial({ color: 0x15181b, roughness: 0.25, envMapIntensity: 1.6 })), places),
  );
  return { object, obstacles, setLamps: (on) => { glow.emissiveIntensity = on * 6; } };
}
