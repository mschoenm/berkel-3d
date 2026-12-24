import {
  BackSide, BufferAttribute, BufferGeometry, Color, DirectionalLight, FogExp2, HemisphereLight, MathUtils, Mesh, PMREMGenerator, Points, PointsMaterial,
  Scene, ShaderMaterial, SphereGeometry, Vector3, type WebGLRenderer, type WebGLRenderTarget,
} from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { random } from '../invented/random.ts';
import type { Conditions } from './conditions.ts';

/** Half the width of the area with shadows, around the visitor. */
const SHADOW_REACH = 110;

export interface Daylight {
  apply: (c: Conditions, seconds: number) => void;
  follow: (position: Vector3) => void;
  setShadowSize: (pixels: number) => void;
}

const directionTo = (elevation: number, azimuth: number, out: Vector3) => {
  const [e, a] = [MathUtils.degToRad(elevation), MathUtils.degToRad(azimuth)];
  // North is -z, east is +x.
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
};

export function createDaylight(scene: Scene, renderer: WebGLRenderer): Daylight {
  const sky = new Sky();
  // The box it comes with shows its corners when seen exactly edge-on.
  sky.geometry.dispose();
  sky.geometry = new SphereGeometry(0.5, 32, 24) as unknown as typeof sky.geometry;
  sky.scale.setScalar(4000);
  sky.renderOrder = -3;
  const u = sky.material.uniforms;
  u.rayleigh.value = 1.1;
  u.mieCoefficient.value = 0.006;
  u.mieDirectionalG.value = 0.8;

  // Clouds, haze and night lie over the blue sky.
  const deck = new Mesh(new SphereGeometry(3000, 32, 24), new ShaderMaterial({
    side: BackSide, transparent: true, depthWrite: false, fog: false, toneMapped: false,
    uniforms: { zenith: { value: new Color() }, horizon: { value: new Color() }, cover: { value: 0 }, time: { value: 0 } },
    vertexShader: 'varying vec3 vWay; void main() { vWay = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform vec3 zenith, horizon;
      uniform float cover, time;
      varying vec3 vWay;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec3 way = normalize(vWay);
        float up = max(way.y, 0.0);
        vec2 p = way.xz / (up + 0.25) * 2.2 + time * 0.006;
        float cloud = noise(p) * 0.55 + noise(p * 2.3 + 7.0) * 0.3 + noise(p * 5.1) * 0.15;
        vec3 colour = mix(horizon, zenith, smoothstep(0.0, 0.65, up));
        colour *= 1.0 + (cloud - 0.5) * 0.35 * smoothstep(0.02, 0.25, up);
        float haze = 0.95 * (1.0 - smoothstep(0.0, 0.16, way.y));
        gl_FragColor = vec4(colour, max(cover, haze));
        #include <colorspace_fragment>
      }`,
  }));
  deck.renderOrder = -2;
  const d = deck.material.uniforms;

  const rnd = random(99);
  const places = new Float32Array(1400 * 3);
  for (let i = 0; i < places.length; i += 3) {
    const y = rnd() * 0.97 + 0.03;
    const [a, r] = [rnd() * Math.PI * 2, Math.sqrt(1 - y * y)];
    places.set([Math.cos(a) * r * 2900, y * 2900, Math.sin(a) * r * 2900], i);
  }
  const stars = new Points(new BufferGeometry().setAttribute('position', new BufferAttribute(places, 3)),
    new PointsMaterial({ color: 0xdfe6ff, size: 1.6, sizeAttenuation: false, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
  stars.renderOrder = -1;
  scene.add(sky, deck, stars);

  // The same sky once more, to light the scene and show in water and windows.
  const surroundings = new Scene();
  const [sky2, deck2] = [new Mesh(sky.geometry, sky.material), new Mesh(deck.geometry, deck.material)];
  sky2.scale.copy(sky.scale);
  [sky2, deck2].forEach((m, i) => { m.renderOrder = i; surroundings.add(m); });
  const generator = new PMREMGenerator(renderer);
  let target: WebGLRenderTarget | null = null;
  let drawn = '';
  let drawnAt = -Infinity;

  const fog = new FogExp2(0xffffff, 0.001);
  scene.fog = fog;
  const ambient = new HemisphereLight(0xf2f0ea, 0x8a8468, 1);
  const light = new DirectionalLight(0xffffff, 1);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  const c = light.shadow.camera;
  c.left = c.bottom = -SHADOW_REACH;
  c.right = c.top = SHADOW_REACH;
  c.near = 1;
  c.far = 600;
  light.shadow.normalBias = 0.12;
  light.shadow.bias = -0.0003;
  scene.add(ambient, light, light.target);

  const direction = new Vector3(0, 1, 0);
  const right = new Vector3();
  const up = new Vector3();
  const centre = new Vector3();
  return {
    apply(now, seconds) {
      directionTo(now.sunElevation, now.sunAzimuth, u.sunPosition.value);
      u.time.value = seconds;
      (d.zenith.value as Color).setRGB(...now.zenith, 'srgb');
      (d.horizon.value as Color).setRGB(...now.horizon, 'srgb');
      d.cover.value = now.overcast;
      d.time.value = seconds * (0.4 + 3 * now.wind);
      stars.visible = now.stars > 0.02;
      stars.material.opacity = now.stars * 0.85;
      fog.color.setRGB(...now.horizon, 'srgb');
      fog.density = now.fog;
      light.color.setRGB(...now.lightColour, 'srgb');
      light.intensity = now.light;
      ambient.intensity = now.ambient;
      ambient.color.setRGB(0.95, 0.94, 0.92).lerp(fog.color, 0.35);
      scene.environmentIntensity = now.skyLight;
      renderer.toneMappingExposure = now.exposure;
      directionTo(now.lightElevation, now.lightAzimuth, direction).normalize();

      const look = [now.sunElevation, now.sunAzimuth / 2, now.overcast * 25, ...now.zenith.map((v) => v * 40), ...now.horizon.map((v) => v * 40)].map(Math.round).join();
      if (look !== drawn && seconds - drawnAt > 0.5) {
        drawn = look;
        drawnAt = seconds;
        // The sun is a light of its own; in the sky light it would count twice.
        u.showSunDisc.value = 0;
        const next = generator.fromScene(surroundings, 0, 1, 10000);
        u.showSunDisc.value = 1;
        scene.environment = next.texture;
        target?.dispose();
        target = next;
      }
    },
    follow(position) {
      right.set(0, 1, 0).cross(direction).normalize();
      up.crossVectors(direction, right);
      const texel = (2 * SHADOW_REACH) / light.shadow.mapSize.x;
      // Moves in whole shadow pixels, otherwise edges crawl while walking.
      const x = Math.round(position.dot(right) / texel) * texel;
      const y = Math.round(position.dot(up) / texel) * texel;
      centre.copy(right).multiplyScalar(x).addScaledVector(up, y).addScaledVector(direction, position.dot(direction));
      light.target.position.copy(centre);
      light.position.copy(centre).addScaledVector(direction, 300);
      for (const o of [sky, deck, stars]) o.position.set(position.x, 0, position.z);
    },
    setShadowSize(pixels) {
      if (light.shadow.mapSize.x === pixels) return;
      light.shadow.mapSize.set(pixels, pixels);
      light.shadow.map?.dispose();
      light.shadow.map = null;
    },
  };
}
