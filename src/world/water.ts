import { MeshStandardMaterial } from 'three';
import { weather } from '../weather/surface.ts';

/** Still canal water: dark, reflecting the sky, with small moving ripples. */
export function createWater(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0x2c2f22, roughness: 0.1, metalness: 0, envMapIntensity: 0.85 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { time: weather.uTime, wind: weather.uWind, rain: weather.uRain, ice: weather.uIce });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlace = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vPlace;
        uniform float time, wind, rain, ice;
        float grain(vec2 p) { return fract(sin(dot(floor(p), vec2(12.9898, 78.233))) * 43758.5453); }
        vec2 ripple(vec2 p, vec2 dir, float len, float speed) {
          return dir * cos(dot(p, dir) * 6.2832 / len + time * speed);
        }`)
      .replace('#include <normal_fragment_maps>', `
        vec2 p = vPlace.xz + 0.6 * sin(vPlace.zx * 0.9 + time * 0.2) + 0.25 * sin(vPlace.zx * 2.3 - time * 0.3);
        vec2 slope = ripple(p, vec2(0.8, 0.6), 1.9, 1.1) + ripple(p, vec2(-0.55, 0.835), 1.1, 1.6)
          + 0.7 * ripple(p, vec2(0.29, -0.957), 0.53, 2.3) + 0.5 * ripple(p, vec2(-0.96, -0.28), 0.31, 3.1);
        // Ripples smaller than a pixel would only shimmer.
        slope *= 0.35 + 2.6 * wind;
        // Rings of raindrops.
        vec2 cell = vPlace.xz * 2.2;
        float born = grain(cell + floor(time * 1.7 + grain(cell) * 9.0) * 17.0);
        vec2 off = fract(cell) - 0.5;
        float age = fract(time * 1.7 + grain(cell) * 9.0);
        slope += rain * step(0.35, born) * 9.0 * off * sin(length(off) * 38.0 - age * 22.0) * (1.0 - age) * step(length(off), 0.48);
        // Thin ice with snow on it.
        float cover = ice * smoothstep(0.1, 0.5, 0.5 + 0.5 * sin(vPlace.x * 0.21 + sin(vPlace.z * 0.17) * 2.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.68, 0.72), ice * 0.55 + cover * 0.4);
        roughnessFactor = mix(roughnessFactor, 0.4 + 0.3 * cover, ice);
        slope *= 1.0 - ice;
        slope *= 0.014 / (1.0 + 0.0009 * dot(vViewPosition, vViewPosition));
        normal = normalize((viewMatrix * vec4(normalize(vec3(slope.x, 1.0, slope.y)), 0.0)).xyz);`);
  };
  return material;
}
