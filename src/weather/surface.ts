/** Lets every material show snow, rain, lamp light and the season. */
import { Color, DataTexture, LinearFilter, type Material, RGBAFormat, Vector4 } from 'three';
import type { Objects } from '../shared/format.ts';
import type { Conditions } from './conditions.ts';

const LAMP_REACH = 11;
const POOL_CELL = 1;

/** Shared by all materials, so one change reaches everything. */
export const weather = {
  uTime: { value: 0 },
  uSnow: { value: 0 },
  uWet: { value: 0 },
  uRain: { value: 0 },
  uIce: { value: 0 },
  uLamps: { value: 0 },
  uRooms: { value: 0 },
  uWind: { value: 0 },
  uLeaves: { value: 1 },
  uAutumn: { value: 0 },
  uBlossom: { value: 0 },
  uLeafTint: { value: new Color(1, 1, 1) },
  uGrassTint: { value: new Color(1, 1, 1) },
  uPools: { value: null as DataTexture | null },
  /** Origin and size of the lamp light map. */
  uPoolArea: { value: new Vector4(0, 0, 1, 1) },
};

export function setWeather(c: Conditions, seconds: number): void {
  weather.uTime.value = seconds;
  weather.uSnow.value = c.snowCover;
  weather.uWet.value = c.wet;
  weather.uRain.value = c.rain;
  weather.uIce.value = c.ice;
  weather.uLamps.value = c.lamps;
  weather.uRooms.value = c.rooms;
  weather.uWind.value = c.wind;
  weather.uLeaves.value = c.leaves;
  weather.uAutumn.value = c.autumn;
  weather.uBlossom.value = c.blossom;
  weather.uLeafTint.value.setRGB(...c.leafTint);
  weather.uGrassTint.value.setRGB(...c.grassTint);
}

/**
 * Draws the light of all lamp posts into one map seen from above. That is far
 * cheaper than dozens of real lights and looks the same on the street.
 */
export function setLamps(lamps: Objects['lamps'], half: number): void {
  const n = Math.ceil((2 * half) / POOL_CELL);
  const data = new Uint8Array(n * n * 4);
  const heights = lamps.map((l) => l[2]);
  const [low, high] = [Math.min(0, ...heights) - 1, Math.max(0, ...heights) + 1];
  for (const [lx, ly, lz, angle] of lamps) {
    const [x, z] = [lx + Math.cos(angle) * 0.75, -(ly + Math.sin(angle) * 0.75)];
    const reach = Math.ceil(LAMP_REACH / POOL_CELL);
    const [ci, cj] = [Math.floor((x + half) / POOL_CELL), Math.floor((z + half) / POOL_CELL)];
    for (let j = Math.max(0, cj - reach); j <= Math.min(n - 1, cj + reach); j++) {
      for (let i = Math.max(0, ci - reach); i <= Math.min(n - 1, ci + reach); i++) {
        const d = Math.hypot(-half + (i + 0.5) * POOL_CELL - x, -half + (j + 0.5) * POOL_CELL - z) / LAMP_REACH;
        if (d >= 1) continue;
        const k = (j * n + i) * 4;
        const v = Math.round(255 * (1 - d) ** 2 * (0.4 + 0.6 * (1 - d)));
        if (v > data[k]) data[k + 1] = Math.round(((lz - low) / (high - low)) * 255);
        data[k] = Math.min(255, Math.max(data[k], v));
      }
    }
  }
  const map = new DataTexture(data, n, n, RGBAFormat);
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  weather.uPools.value = map;
  weather.uPoolArea.value.set(-half, 2 * half, low, high - low);
}

/** Metres up to which tufts of grass are drawn. */
export const GRASS_REACH = 40;

export interface SurfaceOptions {
  /** Shrinks away at a distance, for tufts of grass. */
  fades?: boolean;
  /** Grass and plants change colour with the season. */
  green?: boolean;
  /** Paving gets puddles. */
  puddles?: boolean;
  /** Traffic wears the snow thin. */
  trodden?: boolean;
  /** Has a `sheltered` attribute where rain and snow do not come. */
  sheltered?: boolean;
  /** Leaves fall, turn and move. Branches only move. */
  plant?: 'leaves' | 'evergreen' | 'wood';
}

const PARS = `
  uniform float uTime, uSnow, uWet, uRain, uLamps;
  uniform vec3 uGrassTint;
  uniform sampler2D uPools;
  uniform vec4 uPoolArea;
  varying vec3 vSpot;
  float spotHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float spotNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(spotHash(i), spotHash(i + vec2(1, 0)), f.x), mix(spotHash(i + vec2(0, 1)), spotHash(i + vec2(1, 1)), f.x), f.y);
  }`;

/** Shared with the shadow pass, so shadows lose their leaves too. */
export const PLANT_PARS = `
  attribute float card;
  uniform float uTime, uWind, uLeaves, uAutumn, uBlossom;
  uniform vec3 uLeafTint;
  varying vec3 vLeaf;`;

export function plantVertex(kind: NonNullable<SurfaceOptions['plant']>): string {
  return `
    vec2 root = vec2(0.0);
    float tall = 1.0;
    #ifdef USE_INSTANCING
      root = instanceMatrix[3].xz;
      tall = length(instanceMatrix[1].xyz);
    #endif
    float plantHash = fract(sin(dot(root, vec2(12.9898, 78.233))) * 43758.5453);
    ${kind === 'wood' ? '' : `
    float stays = ${kind === 'evergreen' ? 'plantHash < 0.55 ? 1.0 : max(uLeaves, 0.12)' : 'uLeaves'};
    if (fract(card * 7.31 + plantHash) > stays) transformed = vec3(0.0);
    float turned = ${kind === 'evergreen' ? 'plantHash < 0.55 ? 0.0 : uAutumn * 0.7' : 'uAutumn'};
    vec3 warm = plantHash < 0.35 ? vec3(2.3, 1.35, 0.5) : plantHash < 0.7 ? vec3(1.9, 0.85, 0.45) : vec3(1.35, 1.12, 0.7);
    vLeaf = mix(uLeafTint, warm * (0.8 + 0.4 * card), turned);
    if (plantHash > 0.86) vLeaf = mix(vLeaf, plantHash > 0.93 ? vec3(4.2, 2.6, 5.5) : vec3(4.0, 3.2, 6.5), uBlossom * step(0.25, card));`}
    float bend = position.y * position.y * tall * (0.006 + 0.035 * uWind);
    float gust = sin(uTime * (0.7 + uWind) + root.x * 0.13 + root.y * 0.09) + 0.5 * sin(uTime * 2.3 * (0.6 + uWind) + plantHash * 6.0);
    vec2 sway = vec2(0.8, 0.6) * (gust + 1.2 * uWind) * bend * 0.12;
    ${kind === 'wood' ? '' : 'sway += uWind * 0.02 * vec2(sin(uTime * 7.0 + card * 40.0), cos(uTime * 6.1 + card * 31.0));'}
    transformed.xz += sway;`;
}

export function weathered<T extends Material>(material: T, o: SurfaceOptions = {}): T {
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, weather);
    const leafy = o.plant === 'leaves' || o.plant === 'evergreen';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSpot;\n${o.sheltered ? 'attribute float sheltered;\nvarying float vSheltered;' : ''}${o.plant ? PLANT_PARS : ''}`)
      .replace('#include <project_vertex>', `${o.plant ? plantVertex(o.plant) : ''}
        ${o.fades ? `transformed *= 1.0 - smoothstep(${(GRASS_REACH * 0.45).toFixed(1)}, ${GRASS_REACH.toFixed(1)}, distance((modelMatrix * vec4(root.x, instanceMatrix[3].y, root.y, 1.0)).xyz, cameraPosition));` : ''}
        ${o.sheltered ? 'vSheltered = sheltered;' : ''}
        #include <project_vertex>
        vec4 spot = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          spot = instanceMatrix * spot;
        #endif
        vSpot = (modelMatrix * spot).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}\n${o.sheltered ? 'varying float vSheltered;' : ''}${leafy ? 'varying vec3 vLeaf;' : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 facing = inverseTransformDirection(nonPerturbedNormal, viewMatrix);
        float open = ${o.sheltered ? '1.0 - vSheltered' : '1.0'};
        float rough = spotNoise(vSpot.xz * 1.7 + vSpot.y) * 0.6 + spotNoise(vSpot.xz * 6.0) * 0.4;
        ${leafy ? `// A twig seen from its edge would show as a flat sheet.
        vec3 sheet = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        if (abs(dot(sheet, normalize(vViewPosition))) < 0.3) discard;
        diffuseColor.rgb *= vLeaf;` : ''}
        ${o.green ? 'diffuseColor.rgb *= uGrassTint;' : ''}
        float wet = uWet * open;
        diffuseColor.rgb *= 1.0 - 0.38 * wet;
        roughnessFactor = mix(roughnessFactor, ${leafy ? '0.6' : '0.45'}, wet * 0.8);
        ${o.puddles ? `float puddle = wet * 0.85 * smoothstep(0.6, 0.72, spotNoise(vSpot.xz * 0.5) * 0.8 + rough * 0.2) * smoothstep(0.97, 0.995, facing.y);
        roughnessFactor = mix(roughnessFactor, 0.06, puddle);
        diffuseColor.rgb *= 1.0 - 0.35 * puddle;
        // Raindrops make rings, each in its own place and moment.
        vec2 tile = floor(vSpot.xz * 5.0);
        float moment = uTime * 1.8 + spotHash(tile) * 7.0;
        vec2 off = fract(vSpot.xz * 5.0) - 0.3 - 0.4 * vec2(spotHash(tile + floor(moment)), spotHash(tile.yx - floor(moment)));
        float ring = length(off) - fract(moment) * 0.4;
        vec2 ripple = off * uRain * puddle * (1.0 - fract(moment)) * 0.9 * sin(ring * 60.0) * smoothstep(0.1, 0.0, abs(ring));
        normal = normalize(mix(normal, nonPerturbedNormal, puddle) + (viewMatrix * vec4(ripple.x, 0.0, ripple.y, 0.0)).xyz);` : ''}
        float snow = smoothstep(0.05, 0.35, uSnow * ${leafy ? '0.8' : '1.25'} * open * smoothstep(${leafy ? '0.0, 0.7' : '0.35, 0.75'}, facing.y + (rough - 0.5) * 0.35) - 0.12 * rough);
        ${o.trodden ? 'snow *= smoothstep(0.36, 0.62, spotNoise(vSpot.xz * 0.6) * 0.6 + rough * 0.4);' : ''}
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.70, 0.73, 0.77) * (0.88 + 0.16 * spotNoise(vSpot.xz * 0.8) + 0.05 * rough), snow);
        roughnessFactor = mix(roughnessFactor, 0.85, snow);
        normal = normalize(mix(normal, nonPerturbedNormal, snow * 0.75));
        vec4 pool = texture2D(uPools, (vSpot.xz - uPoolArea.xx) / uPoolArea.y);
        float over = vSpot.y - (uPoolArea.z + pool.g * uPoolArea.w);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.72, 0.42) * pool.r * uLamps * 1.5
          * (1.0 - smoothstep(3.5, 5.4, over)) * smoothstep(-2.5, -1.0, over) * (0.45 + 0.55 * max(facing.y, 0.0));`);
  };
  material.customProgramCacheKey = () => `${key}|${JSON.stringify(o)}`;
  return material;
}

