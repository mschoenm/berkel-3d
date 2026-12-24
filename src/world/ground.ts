import {
  BufferAttribute, BufferGeometry, CircleGeometry, Color, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, type Texture, Vector2,
} from 'three';
import { SURFACE_LOOKS, type Pattern } from '../invented/palette.ts';
import { drawPattern } from '../invented/textures.ts';
import type { Mesh as MeshData } from '../shared/format.ts';
import { toScene } from '../shared/coordinates.ts';
import { createWater } from './water.ts';

export interface Ground { object: Group; update: (seconds: number) => void }

export function createGround(data: MeshData, anisotropy: number): Ground {
  const object = new Group();
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(toScene(data.positions), 3));
  geometry.setIndex(new BufferAttribute(data.indices, 1));
  geometry.computeVertexNormals();
  if (data.green) geometry.setAttribute('green', new BufferAttribute(data.green, 1, true));
  const patterns = new Map<Pattern, Texture>();
  let update = (_seconds: number) => {};

  for (const group of data.groups) {
    // Shares the vertices; every kind of surface is one draw call.
    const part = new BufferGeometry();
    part.setAttribute('position', geometry.getAttribute('position'));
    part.setAttribute('normal', geometry.getAttribute('normal'));
    if (group.kind === 'yard' && data.green) part.setAttribute('green', geometry.getAttribute('green'));
    part.setIndex(new BufferAttribute(data.indices.subarray(group.start, group.start + group.count), 1));
    if (group.kind === 'water') {
      const water = createWater();
      object.add(new Mesh(part, water.material));
      update = water.update;
      continue;
    }
    const look = SURFACE_LOOKS[group.kind];
    let map: Texture | null = null;
    if (look.pattern !== 'plain') {
      map = patterns.get(look.pattern) ?? drawPattern(look.pattern);
      map.anisotropy = anisotropy;
      patterns.set(look.pattern, map);
    }
    const material = new MeshStandardMaterial({ color: look.colour, roughness: look.roughness, envMapIntensity: 0.6 });
    if (map) mapToWorld(material, map, look.size);
    if (group.kind === 'yard' && data.green) addLawns(material, drawPattern('grass'));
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
  return { object, update };
}

/**
 * Lays a texture in world metres, from above on ground and from the side on
 * walls, so the data files need no texture coordinates. A second, much larger
 * lookup varies the brightness and hides the repetition.
 */
function mapToWorld(material: MeshStandardMaterial, map: Texture, size: number): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.surfaceMap = { value: map };
    shader.uniforms.surfaceScale = { value: new Vector2(1 / size, 1 / (size * 9.7)) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlace;\nvarying vec3 vFacing;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlace = position;\nvFacing = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlace;\nvarying vec3 vFacing;\nuniform sampler2D surfaceMap;\nuniform vec2 surfaceScale;')
      .replace('#include <map_fragment>', `
        vec2 place = abs(vFacing.y) > 0.5 ? vPlace.xz : vec2(vPlace.x + vPlace.z, vPlace.y);
        vec3 pattern = texture2D(surfaceMap, place * surfaceScale.x).rgb;
        float patches = texture2D(surfaceMap, place.yx * surfaceScale.y, 5.0).g;
        diffuseColor.rgb *= pattern * (1.0 + 1.3 * (patches - 0.72));`);
  };
  material.customProgramCacheKey = () => 'surface';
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
        vec3 blades = texture2D(lawnMap, vPlace.xz / 5.0).rgb;
        float lawn = smoothstep(0.38, 0.52, vGreen + (blades.g - 0.82) * 0.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, lawnColour * blades, lawn);`);
  };
  material.customProgramCacheKey = () => 'yard';
}
