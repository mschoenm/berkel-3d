import {
  BufferAttribute, BufferGeometry, Color, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Vector2, Vector3,
} from 'three';
import { TRIM_COLOURS, type BuildingStyle, buildingColours, buildingStyle } from '../invented/palette.ts';
import { weather, weathered } from '../weather/surface.ts';
import type { Overlay } from './ground.ts';
import { SolidBuilder } from './solidBuilder.ts';
import { type SurfaceTextures, scaled } from './photos.ts';
import type { BuildingInfo, Facades, Mesh as MeshData } from '../shared/format.ts';

type Part = 'bricks' | 'panels' | 'roofTiles' | 'flatRoof';
/** Size in metres of one repeat of the pattern, along and up. */
const PARTS: Record<Part, { pattern: 'bricks' | 'panels' | 'roofTiles' | 'gravel'; size: [number, number]; roughness: number }> = {
  bricks: { pattern: 'bricks', size: [1.4, 1.3], roughness: 0.95 },
  panels: { pattern: 'panels', size: [2.4, 2.4], roughness: 0.6 },
  roofTiles: { pattern: 'roofTiles', size: [3.5, 3.4], roughness: 0.85 },
  flatRoof: { pattern: 'gravel', size: [2.5, 2.5], roughness: 0.95 },
};

class Faces {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colours: number[] = [];

  add(mesh: MeshData, at: number, n: [number, number, number], colour: Color): void {
    // Texture runs level along the face and straight up it.
    const flat = Math.hypot(n[0], n[1]);
    const u: [number, number, number] = flat > 0.02 ? [-n[1] / flat, n[0] / flat, 0] : [1, 0, 0];
    const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    for (let k = 0; k < 3; k++) {
      const q = mesh.indices[at + k] * 3;
      const [x, y, z] = [mesh.positions[q], mesh.positions[q + 1], mesh.positions[q + 2]];
      this.positions.push(x, z, -y);
      this.normals.push(n[0], n[2], -n[1]);
      this.uvs.push(x * u[0] + y * u[1], x * v[0] + y * v[1] + z * v[2]);
      this.colours.push(colour.r, colour.g, colour.b);
    }
  }
}

export function createBuildings(data: MeshData, info: BuildingInfo[], facades: Facades, textures: SurfaceTextures, overlay: Overlay): Group {
  const object = new Group();
  const faces = new Map<Part, Faces>();
  const colour = new Color();
  const p = data.positions;
  for (const b of info) {
    const style: BuildingStyle = buildingStyle(b);
    const look = buildingColours(b);
    for (const [[start, count], hex, roof] of [[b.walls, look.wall, false], [b.roofs, look.roof, true]] as const) {
      colour.set(hex);
      for (let i = start; i < start + count; i += 3) {
        const [a, c, d] = [0, 1, 2].map((k) => data.indices[i + k] * 3);
        const [ux, uy, uz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
        const [vx, vy, vz] = [p[d] - p[a], p[d + 1] - p[a + 1], p[d + 2] - p[a + 2]];
        const n: [number, number, number] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        const l = Math.hypot(...n);
        if (l < 1e-7) continue;
        const part: Part = roof ? (n[2] / l < 0.97 && style !== 'hall' ? 'roofTiles' : 'flatRoof') : style === 'hall' ? 'panels' : 'bricks';
        let list = faces.get(part);
        if (!list) faces.set(part, (list = new Faces()));
        list.add(data, i, [n[0] / l, n[1] / l, n[2] / l], colour);
      }
    }
  }
  for (const [part, f] of faces) {
    const look = PARTS[part];
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(f.positions), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(f.normals), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(f.uvs), 2));
    g.setAttribute('color', new BufferAttribute(new Float32Array(f.colours), 3));
    const { map, relief } = scaled(textures(look.pattern), ...look.size);
    const material = new MeshStandardMaterial({ vertexColors: true, map, normalMap: relief, roughness: look.roughness, envMapIntensity: 0.7 });
    material.normalScale = new Vector2(1, 1).multiplyScalar(part === 'flatRoof' ? 0.4 : 1);
    if (part === 'roofTiles' || part === 'flatRoof') addRoofDetail(material, overlay);
    const mesh = new Mesh(g, weathered(material));
    mesh.name = part;
    mesh.castShadow = mesh.receiveShadow = true;
    object.add(mesh);
  }
  if (facades.openings.length) object.add(drawOpenings(facades.openings));
  TRIM_COLOURS.forEach((hex, i) => {
    const boards = new SolidBuilder();
    for (const [ax, ay, az, bx, by, bz, c] of facades.trims) if (c === i) boards.wall([ax, ay, az - 0.17], [bx, by, bz - 0.17], 0.21, 0.1, 0);
    if (boards.empty) return;
    const mesh = new Mesh(boards.build(), weathered(new MeshStandardMaterial({ color: hex, roughness: 0.7 })));
    mesh.castShadow = mesh.receiveShadow = true;
    object.add(mesh);
  });
  return object;
}

/** Solar panels, skylights and stains, as seen in the aerial photo. */
function addRoofDetail(material: MeshStandardMaterial, overlay: Overlay): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, overlay);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRoof;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoof = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRoof;\nuniform sampler2D overlayMap;\nuniform vec3 overlayPlace;')
      .replace('#include <color_fragment>', `
        vec3 seen = texture2D(overlayMap, (vRoof - overlayPlace.xy) * overlayPlace.z).rgb * 2.0;
        float smooth_ = smoothstep(0.62, 0.45, seen.g);
        // Tiles do not show through panels and windows.
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6), smooth_ * 0.8);
        #include <color_fragment>
        diffuseColor.rgb *= seen;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.35, smooth_);');
  };
  material.customProgramCacheKey = () => 'roof';
}

/** All windows and doors in one draw call; the shader draws frames and glass. */
function drawOpenings(list: Facades['openings']): InstancedMesh {
  const geometry = new PlaneGeometry(1, 1);
  const shape = new Float32Array(list.length * 4);
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 1, envMapIntensity: 1 });
  const mesh = new InstancedMesh(geometry, material, list.length);
  const m = new Matrix4();
  list.forEach(([x, y, z, nx, ny, width, height, kind, seed], i) => {
    const out = new Vector3(nx, 0, -ny);
    const along = new Vector3(0, 1, 0).cross(out);
    m.makeBasis(along.multiplyScalar(width), new Vector3(0, height, 0), out);
    m.setPosition(x + nx * 0.03, z, -(y + ny * 0.03));
    mesh.setMatrixAt(i, m);
    shape.set([width, height, kind, seed], i * 4);
  });
  geometry.setAttribute('opening', new InstancedBufferAttribute(shape, 4));
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRooms = weather.uRooms;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 opening;\nvarying vec4 vOpening;\nvarying vec2 vAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOpening = opening;\nvAt = uv * opening.xy;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vOpening;
        varying vec2 vAt;
        uniform float uRooms;
        float glass;`)
      .replace('#include <map_fragment>', `
        vec2 size = vOpening.xy;
        float edge = min(min(vAt.x, size.x - vAt.x), min(vAt.y, size.y - vAt.y));
        float soft = max(fwidth(vAt.x), fwidth(vAt.y)) + 1e-4;
        float kind = mod(vOpening.z + 0.5, 4.0) - 0.5;
        float colour = floor((vOpening.z + 0.5) / 4.0);
        float seed = vOpening.w;
        glass = smoothstep(0.075 - soft, 0.075 + soft, edge);
        vec3 frame = colour < 0.5 ? vec3(0.82, 0.82, 0.79) : colour < 1.5 ? vec3(0.66, 0.60, 0.46) : vec3(0.05, 0.055, 0.06);
        if (kind < 0.5) {
          // One upright per metre or so.
          float panes = max(1.0, floor(size.x / 0.95 + 0.3));
          float pane = size.x / panes;
          float upright = abs(mod(vAt.x + pane * 0.5, pane) - pane * 0.5);
          if (panes > 1.5) glass *= smoothstep(0.03 - soft, 0.03 + soft, upright);
          // A low fixed pane above in wide windows.
          float across = abs(vAt.y - size.y * 0.74);
          if (size.x > 1.6 && seed > 0.3) glass *= smoothstep(0.028 - soft, 0.028 + soft, across);
          float inner = smoothstep(0.0, 0.22 * size.x, abs(vAt.x - size.x * 0.5) - size.x * (0.22 + 0.2 * fract(seed * 7.0)));
          vec3 room = mix(vec3(0.035, 0.04, 0.045), vec3(0.42, 0.40, 0.36), inner * step(0.35, fract(seed * 13.0)) * 0.7);
          diffuseColor.rgb = mix(frame, room, glass);
        } else {
          vec3 paint = seed < 0.25 ? vec3(0.05, 0.12, 0.10) : seed < 0.5 ? vec3(0.07, 0.10, 0.18) : seed < 0.75 ? vec3(0.5, 0.5, 0.48) : vec3(0.22, 0.06, 0.05);
          float light = kind < 1.5 ? step(size.y * 0.55, vAt.y) * step(0.22, vAt.x) * step(vAt.x, size.x - 0.22) * step(vAt.y, size.y - 0.25) : 0.0;
          float lines = kind > 1.5 ? 0.75 + 0.25 * smoothstep(0.02, 0.05, mod(vAt.y, 0.5)) : 1.0;
          diffuseColor.rgb = mix(frame, mix(paint * lines, vec3(0.04), light), glass);
          glass *= light;
        }
        // A sill of stone below windows.
        if (kind < 0.5) diffuseColor.rgb = mix(vec3(0.42, 0.4, 0.37), diffuseColor.rgb, smoothstep(0.05, 0.06, vAt.y));
        // The opening lies back in the wall: a line of shade under the top.
        diffuseColor.rgb *= mix(0.45, 1.0, smoothstep(0.0, 0.14, size.y - vAt.y));`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.6, 0.08, glass);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // Every window has its own moment to light up.
        float lit = glass * smoothstep(0.0, 0.08, uRooms * 0.75 - fract(vOpening.w * 37.0));
        vec3 lampLight = mix(vec3(1.0, 0.62, 0.3), vec3(1.0, 0.82, 0.58), fract(vOpening.w * 91.0));
        totalEmissiveRadiance += lampLight * lit * (0.25 + 1.4 * diffuseColor.r) * (0.25 + 0.6 * fract(vOpening.w * 53.0)) * (0.55 + 0.45 * vAt.y / vOpening.y);`);
  };
  mesh.receiveShadow = true;
  mesh.name = 'openings';
  return mesh;
}
