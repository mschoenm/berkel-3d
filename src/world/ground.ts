import {
  BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, RingGeometry, type Texture, Vector3,
} from 'three';
import { SURFACE_LOOKS } from '../invented/palette.ts';
import type { Mesh as MeshData } from '../shared/format.ts';
import type { SurfaceKind } from '../shared/surfaces.ts';
import { toScene } from '../shared/coordinates.ts';
import { weathered } from '../weather/surface.ts';
import type { SurfaceTexture, SurfaceTextures } from './photos.ts';
import { createWater } from './water.ts';

/** Uniforms for the picture of a tile: north-west corner in the scene and 1 / side. */
export interface Overlay { overlayMap: { value: Texture }; overlayPlace: { value: Vector3 } }

const GREEN = new Set<SurfaceKind>(['grass', 'planting', 'shrubs', 'woodland', 'bank', 'semiPaved', 'outside']);
const PAVED = new Set<SurfaceKind>(['asphalt', 'cycleway', 'pavers', 'tiles', 'concrete', 'synthetic', 'yard']);

const TRODDEN = new Set<SurfaceKind>(['asphalt', 'cycleway', 'pavers']);

export function createGround(data: MeshData, textures: SurfaceTextures, overlay: Overlay): Group {
  const object = new Group();
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(toScene(data.positions), 3));
  geometry.setIndex(new BufferAttribute(data.indices, 1));
  geometry.computeVertexNormals();
  if (data.green) geometry.setAttribute('green', new BufferAttribute(data.green, 1, true));
  const sheltered = (data.sheltered ?? new Uint8Array(data.positions.length / 3)).map((v) => v * 255);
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
    if (look.pattern !== 'plain') mapToWorld(material, textures(look.pattern), look.size, group.kind === 'outside' ? null : overlay);
    if (group.kind === 'yard' && data.green) addLawns(material, textures('grass').map);
    weathered(material, { sheltered: true, green: GREEN.has(group.kind), puddles: PAVED.has(group.kind), trodden: TRODDEN.has(group.kind) });
    const mesh = new Mesh(part, material);
    mesh.name = group.kind;
    mesh.receiveShadow = true;
    mesh.castShadow = group.kind === 'concrete' || group.kind === 'wall';
    object.add(mesh);
  }

  return object;
}

/**
 * Neighbouring surfaces do not share every corner, which leaves pinholes of
 * less than a pixel. Behind them lies dull earth instead of bright sky.
 */
export function createEarth(lowest: number): Mesh {
  // Small triangles close by: very large ones under the camera lose depth precision.
  const disc = new RingGeometry(0.001, 1, 48, 20);
  const p = disc.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const far = 1400 * Math.hypot(p.getX(i), p.getY(i)) ** 2;
    p.setXY(i, p.getX(i) * far, p.getY(i) * far);
  }
  const earth = new Mesh(disc.rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0x55564f }));
  earth.frustumCulled = false;
  earth.position.y = lowest - 3;
  return earth;
}

/**
 * Lays a texture in world metres, from above on ground and from the side on
 * walls, so the data files need no texture coordinates. Slow noise varies the
 * brightness and hides the repetition.
 */
function mapToWorld(material: MeshStandardMaterial, { map, relief }: SurfaceTexture, size: number, overlay: Overlay | null): void {
  material.onBeforeCompile = (shader) => {
    if (overlay) Object.assign(shader.uniforms, overlay);
    shader.uniforms.surfaceMap = { value: map };
    shader.uniforms.reliefMap = { value: relief };
    shader.uniforms.surfaceScale = { value: 1 / size };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlace;\nvarying vec3 vFacing;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlace = position;\nvFacing = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlace;\nvarying vec3 vFacing;\nuniform sampler2D surfaceMap, reliefMap;\nuniform float surfaceScale;\nuniform sampler2D overlayMap;\nuniform vec3 overlayPlace;')
      .replace('#include <map_fragment>', `
        bool level = abs(vFacing.y) > 0.5;
        vec2 place = level ? vPlace.xz : vec2(vPlace.x + vPlace.z, vPlace.y);
        vec3 pattern = texture2D(surfaceMap, place * surfaceScale).rgb;
        float patches = spotNoise(place * 0.31) * 0.45 + spotNoise(place * 0.07 + 40.0) * 0.55;
        diffuseColor.rgb *= pattern * (0.8 + 0.4 * patches);
        ${overlay ? `float mark = (texture2D(overlayMap, (vPlace.xz - overlayPlace.xy) * overlayPlace.z).g - 0.5) * 2.0;
        if (!level || vSheltered > 0.5) mark = 0.0;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.38, 0.375, 0.36) * (0.7 + 0.4 * pattern.g), 0.8 * smoothstep(0.62, 0.8, -mark));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.66, 0.66, 0.63) * (0.55 + 0.5 * pattern.g), 0.92 * smoothstep(0.15, 0.6, mark));` : ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        ${relief ? `if (level) {
          vec3 bump = texture2D(reliefMap, place * surfaceScale).xyz * 2.0 - 1.0;
          normal = normalize(normal + (viewMatrix * vec4(bump.x, 0.0, bump.y, 0.0)).xyz);
        }` : ''}`);
  };
  material.customProgramCacheKey = () => `surface${relief ? '-relief' : ''}${overlay ? '-overlay' : ''}`;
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
