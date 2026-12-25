/** Draws what stands on the ground: plants, fences, lamp posts, cars. */
import {
  BoxGeometry, BufferAttribute, type BufferGeometry, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group, InstancedMesh, type Material, Matrix4, Mesh, MeshDepthMaterial,
  MeshStandardMaterial, Quaternion, Shape, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAR_COLOURS, LEAF_COLOURS } from '../invented/palette.ts';
import { type TreeShape, bushShape, treeShape, tuftShape } from '../invented/plants.ts';
import { drawLeaves } from '../invented/textures.ts';
import { random } from '../invented/random.ts';
import { GRASS_REACH, PLANT_PARS, type SurfaceOptions, plantVertex, weather, weathered } from '../weather/surface.ts';
import type { Mesh as MeshData, Objects } from '../shared/format.ts';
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

interface PlantLook { near: TreeShape[]; far: TreeShape[]; leaf: Material; shade: Material }

function plants(list: Objects['trees'], look: PlantLook, seed: number, bark: Material, near: Group, far: Group): void {
  look.near.forEach((shape, s) => {
    const matrices: Matrix4[] = [];
    const colours: Color[] = [];
    list.forEach(([x, y, z, height, radius], i) => {
      if (i % look.near.length !== s) return;
      const rnd = random(seed + i * 31);
      matrices.push(standing(x, y, z, rnd() * Math.PI * 2, new Vector3(radius * 1.08, height, radius * 1.08)));
      colours.push(new Color(LEAF_COLOURS[Math.floor(rnd() * LEAF_COLOURS.length)]).multiplyScalar(0.85 + rnd() * 0.3));
    });
    if (!matrices.length) return;
    for (const [group, form] of [[near, shape], [far, look.far[s]]] as const) {
      const foliage = copies(form.leaves, look.leaf, matrices, colours);
      foliage.customDepthMaterial = look.shade;
      group.add(copies(form.wood, bark, matrices), foliage);
    }
  });
}

const TUFTS: { [kind: string]: { perMetre: number; low: number; high: number } } = {
  grass: { perMetre: 1.1, low: 0.07, high: 0.16 }, bank: { perMetre: 1.3, low: 0.2, high: 0.5 }, shrubs: { perMetre: 0.6, low: 0.2, high: 0.4 },
};

/** Places for tufts of grass, spread evenly over the green surfaces. */
function tufts(ground: MeshData, seed: number): { matrices: Matrix4[]; colours: Color[] } {
  const rnd = random(seed);
  const [matrices, colours]: [Matrix4[], Color[]] = [[], []];
  const p = ground.positions;
  for (const g of ground.groups) {
    const rule = TUFTS[g.kind];
    if (!rule) continue;
    for (let i = g.start; i < g.start + g.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => ground.indices[i + k] * 3);
      const area = Math.abs((p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1])) / 2;
      for (let n = Math.floor(area * rule.perMetre + rnd()); n > 0; n--) {
        let [u, v] = [rnd(), rnd()];
        if (u + v > 1) [u, v] = [1 - u, 1 - v];
        const [x, y, z] = [0, 1, 2].map((k) => p[a + k] + u * (p[b + k] - p[a + k]) + v * (p[c + k] - p[a + k]));
        const h = rule.low + rnd() * (rule.high - rule.low);
        matrices.push(standing(x, y, z, rnd() * 6.28, new Vector3(0.22 + h * 0.5, h, 0.22 + h * 0.5)));
        colours.push(new Color(0x64803c).multiplyScalar(0.7 + rnd() * 0.5));
      }
    }
  }
  return { matrices, colours };
}

function carShapes(): { body: BufferGeometry; dark: BufferGeometry } {
  // Seen from the side, nose to the right.
  const extrude = (points: [number, number][], width: number, bevel: number) => {
    const shape = new Shape();
    points.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
    const g = new ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2 });
    return g.translate(0, 0, -(width - 2 * bevel) / 2);
  };
  const body = mergeGeometries([
    extrude([[-2.05, 0.35], [2.05, 0.35], [2.1, 0.62], [1.95, 0.8], [0.95, 0.95], [-2, 0.98], [-2.1, 0.7]], 1.76, 0.07),
    extrude([[-1.55, 1.38], [0.0, 1.4], [0.12, 1.42], [-0.2, 1.46], [-1.3, 1.45]], 1.36, 0.05),
  ]);
  const coloured = (g: BufferGeometry, hex: number) => {
    const c = new Color(hex);
    const n = g.getAttribute('position').count;
    return g.setAttribute('color', new BufferAttribute(new Float32Array(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat()), 3));
  };
  const wheel = (x: number, z: number) => [
    coloured(new CylinderGeometry(0.32, 0.32, 0.22, 18).rotateX(Math.PI / 2).translate(x, 0.32, z).toNonIndexed(), 0x121314),
    coloured(new CylinderGeometry(0.2, 0.2, 0.236, 12).rotateX(Math.PI / 2).translate(x, 0.32, z).toNonIndexed(), 0x8b8f93),
  ];
  const block = (hex: number, x: number, y: number, z: number, l: number, h: number, w: number) => coloured(new BoxGeometry(l, h, w).translate(x, y, z).toNonIndexed(), hex);
  const dark = mergeGeometries([
    coloured(extrude([[-1.92, 0.95], [0.85, 0.93], [0.1, 1.38], [-1.5, 1.38]], 1.5, 0.05), 0x15181b),
    ...[-1.3, 1.32].flatMap((x) => [...wheel(x, 0.78), ...wheel(x, -0.78)]),
    // Lamps, blank number plates and the lower edge.
    ...[-0.68, 0.68].flatMap((z) => [block(0xe8ebee, 2.08, 0.66, z, 0.12, 0.13, 0.34), block(0x8c1414, -2.08, 0.76, z, 0.12, 0.16, 0.3)]),
    block(0xd9b32c, 2.18, 0.45, 0, 0.03, 0.11, 0.5), block(0xd9b32c, -2.16, 0.55, 0, 0.03, 0.11, 0.5),
    block(0x1a1c1e, 0, 0.34, 0, 4.1, 0.12, 1.7), block(0x1a1c1e, 2.14, 0.6, 0, 0.05, 0.1, 0.9),
  ]);
  return { body, dark };
}

export interface Street {
  object: Group;
  obstacles: SolidBuilder;
  /** Shows full plants near the visitor and simple ones further on. */
  setDistance: (metres: number) => void;
}

export interface StreetMaker {
  build: (data: Objects, ground: MeshData, seed: number) => Street;
  setLamps: (on: number) => void;
}

/** Shapes and materials are made once and shared by all tiles. */
/** Full plants are drawn in tiles within `fullPlants` metres. */
export function createStreetMaker(textures: SurfaceTextures, fullPlants: number): StreetMaker {
  const leafMap = drawLeaves();
  const looks = (name: 'bark' | 'planks' | 'leaves', along: number, up = along) => {
    const { map, relief } = scaled(textures(name), along, up);
    return { map, normalMap: relief };
  };
  const standard = (o: ConstructorParameters<typeof MeshStandardMaterial>[0], extra: SurfaceOptions = {}) => weathered(new MeshStandardMaterial(o), extra);
  const bark = standard({ color: 0x7a6d5e, roughness: 1, ...looks('bark', 1, 0.4) }, { plant: 'wood' });
  const foliage = (kind: 'leaves' | 'evergreen', near: TreeShape[], far: TreeShape[]): PlantLook => {
    const leaf = standard({ map: leafMap, alphaTest: 0.35, side: DoubleSide, roughness: 0.9, envMapIntensity: 0.7 }, { plant: kind });
    const shade = new MeshDepthMaterial({ map: leafMap, alphaTest: 0.35, side: DoubleSide });
    shade.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, weather);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${PLANT_PARS}`).replace('#include <project_vertex>', `${plantVertex(kind)}\n#include <project_vertex>`);
    };
    shade.customProgramCacheKey = () => `shade-${kind}`;
    return { near, far, leaf, shade };
  };
  const seeds = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  const tree = foliage('leaves', seeds(TREE_SHAPES).map((s) => treeShape(s)), seeds(TREE_SHAPES).map((s) => treeShape(s, true)));
  const bushes = seeds(BUSH_SHAPES).map((s) => bushShape(s));
  const bush = foliage('evergreen', bushes, bushes);
  const tuft = tuftShape();
  const grass = standard({ side: DoubleSide, roughness: 1, envMapIntensity: 0.5 }, { plant: 'wood', green: true, fades: true });
  const paint = {
    fences: standard({ color: 0x8a7258, roughness: 0.95, ...looks('planks', 1.5) }),
    hedges: standard({ color: 0x40552c, roughness: 1, ...looks('leaves', 1.1) }, { green: true }),
    railings: standard({ color: 0x6f767a, roughness: 0.55, metalness: 0.6 }),
    huts: standard({ color: 0x7d8674, roughness: 0.9 }),
    dormers: standard({ color: 0xc9c7bf, roughness: 0.8 }),
    chimneys: standard({ color: 0x8a6f60, roughness: 0.95 }),
    canopies: standard({ color: 0xb8b6b0, roughness: 0.8 }),
    posts: standard({ color: 0x77807f, roughness: 0.5, metalness: 0.5 }),
    body: standard({ roughness: 0.35, metalness: 0.25, envMapIntensity: 1.6 }),
    parts: standard({ vertexColors: true, roughness: 0.25, envMapIntensity: 1.6 }),
  };
  const post = mergeGeometries([
    new CylinderGeometry(0.045, 0.075, 5.6, 8).translate(0, 2.6, 0),
    new BoxGeometry(0.75, 0.05, 0.05).translate(0.33, 5.38, 0),
  ].map((g) => (g.index ? g.toNonIndexed() : g)));
  const head = new BoxGeometry(0.55, 0.09, 0.2).translate(0.75, 5.34, 0);
  const glow = new MeshStandardMaterial({ color: 0xd8dad4, roughness: 0.4, emissive: 0xffc98a, emissiveIntensity: 0 });
  const car = carShapes();

  const build = (data: Objects, ground: MeshData, seed: number): Street => {
    const object = new Group();
    const [near, far] = [new Group(), new Group()];
    const obstacles = new SolidBuilder();
    plants(data.trees, tree, seed, bark, near, far);
    plants(data.bushes, bush, seed + 7, bark, near, far);
    const box = (x: number, y: number, z: number, h: number, along: number, across: number, angle: number) => {
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      obstacles.prism([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]): [number, number] => [x + (u * along * c - v * across * s) / 2, y + (u * along * s + v * across * c) / 2]), z - 0.2, z + h);
    };
    for (const [x, y, z, h, r] of data.trees) box(x, y, z, 2.2, 0.14 * r + 0.1, 0.14 * r + 0.1, h);

    const add = (b: SolidBuilder, name: 'fences' | 'hedges' | 'railings' | 'huts' | 'canopies' | 'dormers' | 'chimneys') => {
      if (b.empty) return;
      const mesh = new Mesh(b.build(), paint[name]);
      mesh.name = name;
      mesh.castShadow = mesh.receiveShadow = true;
      object.add(mesh);
    };
    const hedgePlants: Objects['trees'] = [];
    const [fences, hedges, metal, huts, canopies, dormers, chimneys] = Array.from({ length: 7 }, () => new SolidBuilder());
    for (const [ax, ay, az, bx, by, bz, h] of data.fences) {
      fences.wall([ax, ay, az], [bx, by, bz], h, 0.06);
      obstacles.wall([ax, ay, az], [bx, by, bz], Math.max(h, 1), 0.06);
    }
    for (const [ax, ay, az, bx, by, bz, h] of data.hedges) {
      hedges.wall([ax, ay, az], [bx, by, bz], h * 0.94, 0.46);
      const l = Math.hypot(bx - ax, by - ay);
      for (let d = 0.2; d < l; d += 0.42) hedgePlants.push([ax + ((bx - ax) * d) / l, ay + ((by - ay) * d) / l, az + ((bz - az) * d) / l, h * 1.04, 0.46]);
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
      if (b.kind === 'dormer') { dormers.prism(b.outline, b.bottom, b.top, true); continue; }
      if (b.kind === 'chimney') { chimneys.prism(b.outline, b.bottom, b.top, true); continue; }
      if (b.kind === 'hedge') hedges.prism(b.outline, b.bottom, b.top);
      else if (b.kind === 'canopy') {
        canopies.prism(b.outline, b.top - 0.14, b.top, true);
        continue; // open underneath
      } else (b.kind === 'jetty' ? fences : huts).prism(b.outline, b.bottom, b.top, true);
      if (b.kind !== 'jetty') obstacles.prism(b.outline, b.bottom - 0.3, b.top);
    }
    add(fences, 'fences');
    add(hedges, 'hedges');
    add(metal, 'railings');
    add(huts, 'huts');
    add(dormers, 'dormers');
    add(chimneys, 'chimneys');
    add(canopies, 'canopies');
    if (hedgePlants.length) plants(hedgePlants, bush, seed + 13, bark, near, new Group());

    const lampPlaces = data.lamps.map(([x, y, z, angle]) => standing(x, y, z, angle, new Vector3(1, 1, 1)));
    if (lampPlaces.length) object.add(copies(post, paint.posts, lampPlaces), copies(head, glow, lampPlaces));
    for (const [x, y, z] of data.lamps) box(x, y, z, 2.2, 0.16, 0.16, 0);

    const coats: Color[] = [];
    const places = data.cars.map(([x, y, z, angle], i) => {
      const rnd = random(seed + i * 97);
      coats.push(new Color(CAR_COLOURS[Math.floor(rnd() * CAR_COLOURS.length)]));
      const size = 0.94 + rnd() * 0.12;
      box(x, y, z, 1.45, 4.3 * size, 1.8 * size, angle);
      return standing(x, y, z, angle + (rnd() < 0.5 ? Math.PI : 0) + (rnd() - 0.5) * 0.04, new Vector3(size, size * (0.97 + rnd() * 0.12), size));
    });
    if (places.length) object.add(copies(car.body, paint.body, places, coats), copies(car.dark, paint.parts, places));

    const blades = tufts(ground, seed);
    const lawn = new Group();
    if (blades.matrices.length) {
      const mesh = copies(tuft, grass, blades.matrices, blades.colours);
      mesh.castShadow = false;
      lawn.add(mesh);
    }
    object.add(near, far, lawn);
    return {
      object, obstacles,
      setDistance(metres) {
        near.visible = metres < fullPlants;
        far.visible = !near.visible;
        lawn.visible = metres < GRASS_REACH;
      },
    };
  };
  return { build, setLamps: (on) => { glow.emissiveIntensity = on * 6; } };
}
