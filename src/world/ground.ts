import {
  BufferAttribute, BufferGeometry, CircleGeometry, Color, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, type Texture,
} from 'three';
import { SURFACE_LOOKS } from '../invented/palette.ts';
import type { Mesh as MeshData } from '../shared/format.ts';
import type { SurfaceKind } from '../shared/surfaces.ts';
import { toScene } from '../shared/coordinates.ts';
import { weathered } from '../weather/surface.ts';
import type { SurfaceTexture, SurfaceTextures } from './photos.ts';
import { createWater } from './water.ts';

const GREEN = new Set<SurfaceKind>(['grass', 'planting', 'shrubs', 'woodland', 'bank', 'semiPaved', 'outside']);
const PAVED = new Set<SurfaceKind>(['asphalt', 'cycleway', 'pavers', 'tiles', 'concrete', 'synthetic', 'yard']);

const TRODDEN = new Set<SurfaceKind>(['asphalt', 'cycleway', 'pavers']);

/** `shelteredAt` tells where a roof keeps rain and snow out, such as the underpass. */
export function createGround(data: MeshData, textures: SurfaceTextures, shelteredAt: (x: number, y: number, z: number) => boolean): Group {
  const object = new Group();
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(toScene(data.positions), 3));
  geometry.setIndex(new BufferAttribute(data.indices, 1));
  geometry.computeVertexNormals();
  if (data.green) geometry.setAttribute('green', new BufferAttribute(data.green, 1, true));
  const sheltered = new Uint8Array(data.positions.length / 3);
  const p = data.positions;
  for (let i = 0; i < sheltered.length; i++) if (shelteredAt(p[i * 3], p[i * 3 + 1], p[i * 3 + 2])) sheltered[i] = 255;
  geometry.setAttribute('sheltered', new BufferAttribute(sheltered, 1, true));

  for (const group of data.groups) {
    // Shares the vertices; every kind of surface is one draw call.
    const part = new BufferGeometry();
    part.setAttribute('position', geometry.getAttribute('position'));
    part.setAttribute('normal', geometry.getAttribute('normal'));
    part.setAttribute('sheltered', geometry.getAttribute('sheltered'));
    if (group.kind === 'yard' && data.green) part.setAttribute('green', geometry.getAttribute('green'));
    part.setIndex(new BufferAttribute(data.indices.subarray(group.start, group.start + group.count), 1));
    if (group.kind === 'water') {
      object.add(new Mesh(part, createWater()));
      continue;
    }
    const look = SURFACE_LOOKS[group.kind];
    const material = new MeshStandardMaterial({ color: look.colour, roughness: look.roughness, envMapIntensity: 0.6 });
    if (look.pattern !== 'plain') mapToWorld(material, textures(look.pattern), look.size);
    if (group.kind === 'yard' && data.green) addLawns(material, textures('grass').map);
    weathered(material, { sheltered: true, green: GREEN.has(group.kind), puddles: PAVED.has(group.kind), trodden: TRODDEN.has(group.kind) });
    const mesh = new Mesh(part, material);
    mesh.name = group.kind;
    mesh.receiveShadow = true;
    mesh.castShadow = group.kind === 'concrete' || group.kind === 'wall';
    object.add(mesh);
  }

  // Neighbouring surfaces do not share every corner, which leaves pinholes of
  // less than a pixel. Behind them lies dull earth instead of bright sky.
  let lowest = Infinity;
  for (let i = 2; i < data.positions.length; i += 3) lowest = Math.min(lowest, data.positions[i]);
  const earth = new Mesh(new CircleGeometry(1400, 48).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0x55564f, fog: false }));
  earth.position.y = lowest - 3;
  object.add(earth);
  return object;
}

/**
 * Lays a texture in world metres, from above on ground and from the side on
 * walls, so the data files need no texture coordinates. Slow noise varies the
 * brightness and hides the repetition.
 */
function mapToWorld(material: MeshStandardMaterial, { map, relief }: SurfaceTexture, size: number): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.surfaceMap = { value: map };
    shader.uniforms.reliefMap = { value: relief };
    shader.uniforms.surfaceScale = { value: 1 / size };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlace;\nvarying vec3 vFacing;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlace = position;\nvFacing = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlace;\nvarying vec3 vFacing;\nuniform sampler2D surfaceMap, reliefMap;\nuniform float surfaceScale;')
      .replace('#include <map_fragment>', `
        bool level = abs(vFacing.y) > 0.5;
        vec2 place = level ? vPlace.xz : vec2(vPlace.x + vPlace.z, vPlace.y);
        vec3 pattern = texture2D(surfaceMap, place * surfaceScale).rgb;
        float patches = spotNoise(place * 0.31) * 0.45 + spotNoise(place * 0.07 + 40.0) * 0.55;
        diffuseColor.rgb *= pattern * (0.8 + 0.4 * patches);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        ${relief ? `if (level) {
          vec3 bump = texture2D(reliefMap, place * surfaceScale).xyz * 2.0 - 1.0;
          normal = normalize(normal + (viewMatrix * vec4(bump.x, 0.0, bump.y, 0.0)).xyz);
        }` : ''}`);
  };
  material.customProgramCacheKey = () => `surface${relief ? '-relief' : ''}`;
}

/** Turns a yard into lawn where the aerial photo is green. */
function addLawns(material: MeshStandardMaterial, grass: Texture): void {
  const before = material.onBeforeCompile;
  const colour = new Color(SURFACE_LOOKS.grass.colour);
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.lawnMap = { value: grass };
    shader.uniforms.lawnColour = { value: colour };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float green;\nvarying float vGreen;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGreen = green;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGreen;\nuniform sampler2D lawnMap;\nuniform vec3 lawnColour;')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec3 blades = texture2D(lawnMap, vPlace.xz / 2.6).rgb;
        float lawn = smoothstep(0.38, 0.52, vGreen + (blades.g - 0.82) * 0.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, lawnColour * blades * uGrassTint, lawn);`);
  };
  material.customProgramCacheKey = () => 'yard';
}
