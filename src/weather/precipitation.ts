/** Rain and snow in a box that moves along with the visitor. */
import { BufferAttribute, BufferGeometry, Group, LineSegments, Points, ShaderMaterial, Vector3 } from 'three';
import { random } from '../invented/random.ts';

const BOX = new Vector3(36, 22, 36);
const DROPS = 5000;
const FLAKES = 6000;

/** Keeps every particle at a fixed place in the world while it falls, wrapped around the camera. */
const WRAP = `
  uniform vec3 box, drift;
  uniform float time, amount, shelter;
  vec3 wrapped(vec3 start) {
    vec3 p = start * box + drift;
    return cameraPosition + mod(p - cameraPosition + box * 0.5, box) - box * 0.5;
  }`;

export interface Precipitation {
  object: Group;
  update: (o: { dt: number; seconds: number; rain: number; snow: number; wind: number; brightness: number; sheltered: boolean; pixels: number }) => void;
}

export function createPrecipitation(): Precipitation {
  const rnd = random(2024);
  const object = new Group();
  const uniforms = () => ({
    box: { value: BOX }, drift: { value: new Vector3() }, time: { value: 0 }, amount: { value: 0 }, shelter: { value: 0 },
    fall: { value: new Vector3() }, brightness: { value: 1 }, pixels: { value: 1 },
  });

  const starts = new Float32Array(DROPS * 6);
  const ends = new Float32Array(DROPS * 2);
  for (let i = 0; i < DROPS; i++) {
    const p = [rnd(), rnd(), rnd()];
    starts.set([...p, ...p], i * 6);
    ends.set([0, 1], i * 2);
  }
  const rain = new LineSegments(
    new BufferGeometry().setAttribute('position', new BufferAttribute(starts, 3)).setAttribute('end', new BufferAttribute(ends, 1)),
    new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: uniforms(),
      vertexShader: `${WRAP}
        uniform vec3 fall;
        attribute float end;
        varying float vAlpha;
        void main() {
          vec3 p = wrapped(position);
          float d = distance(p, cameraPosition);
          vAlpha = amount * (1.0 - shelter * step(d, 9.0)) * smoothstep(0.6, 2.0, d) * (1.0 - smoothstep(10.0, 18.0, d)) * (0.35 + 0.65 * end);
          gl_Position = projectionMatrix * viewMatrix * vec4(p + fall * 0.028 * end, 1.0);
        }`,
      fragmentShader: 'uniform float brightness; varying float vAlpha; void main() { gl_FragColor = vec4(vec3(0.78, 0.83, 0.88) * brightness, vAlpha * 0.32); }',
    }),
  );
  const flakes = Float32Array.from({ length: FLAKES * 3 }, () => rnd());
  const snow = new Points(new BufferGeometry().setAttribute('position', new BufferAttribute(flakes, 3)), new ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: uniforms(),
    vertexShader: `${WRAP}
      uniform float pixels;
      varying float vAlpha;
      void main() {
        vec3 p = wrapped(position);
        p.xz += 0.35 * vec2(sin(time * 0.9 + position.x * 40.0), cos(time * 0.7 + position.z * 40.0));
        float d = distance(p, cameraPosition);
        vAlpha = amount * (1.0 - shelter * step(d, 9.0)) * smoothstep(0.5, 1.6, d) * (1.0 - smoothstep(11.0, 18.0, d));
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        gl_PointSize = pixels * (0.02 + 0.02 * position.y) / max(0.5, gl_Position.w);
      }`,
    fragmentShader: `uniform float brightness; varying float vAlpha;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        gl_FragColor = vec4(vec3(0.97) * brightness, vAlpha * smoothstep(0.5, 0.25, r) * 0.9);
      }`,
  }));
  rain.frustumCulled = snow.frustumCulled = false;
  rain.visible = snow.visible = false;
  object.add(rain, snow);

  return {
    object,
    update({ dt, seconds, rain: r, snow: s, wind, brightness, sheltered, pixels }) {
      for (const [mesh, amount, speed, carry] of [[rain, r, 10, 6], [snow, s, 1.3, 3.5]] as const) {
        mesh.visible = amount > 0.01;
        const m = mesh.material.uniforms;
        const fall = m.fall.value as Vector3;
        fall.set(0.8 * carry * wind, -speed, 0.6 * carry * wind);
        const drift = m.drift.value as Vector3;
        drift.addScaledVector(fall, dt);
        // Small numbers keep their precision.
        drift.set(drift.x % BOX.x, drift.y % BOX.y, drift.z % BOX.z);
        m.time.value = seconds;
        m.amount.value = amount;
        m.brightness.value = brightness;
        m.shelter.value = sheltered ? 1 : 0;
        m.pixels.value = pixels;
      }
    },
  };
}
