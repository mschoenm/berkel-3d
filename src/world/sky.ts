import {
  Color, DirectionalLight, FogExp2, HemisphereLight, MathUtils, PMREMGenerator, Scene, Vector3, type WebGLRenderer,
} from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

/** Half the width of the area with shadows, around the visitor. */
const SHADOW_REACH = 110;

/** One fixed bright afternoon. Milestone 4 replaces it with time and weather. */
const SUN_ELEVATION = 42;
const SUN_AZIMUTH = 215;

export interface Daylight { follow: (position: Vector3) => void }

export function createDaylight(scene: Scene, renderer: WebGLRenderer): Daylight {
  const azimuth = MathUtils.degToRad(SUN_AZIMUTH);
  const elevation = MathUtils.degToRad(SUN_ELEVATION);
  // North is -z, east is +x.
  const direction = new Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation));

  const sky = new Sky();
  sky.scale.setScalar(4000);
  const u = sky.material.uniforms;
  u.rayleigh.value = 1.1;
  u.mieCoefficient.value = 0.006;
  u.mieDirectionalG.value = 0.8;
  u.sunPosition.value.copy(direction);

  const environment = new Scene();
  environment.add(sky);
  const generator = new PMREMGenerator(renderer);
  // The sun is a light of its own; in the sky light it would count twice.
  u.showSunDisc.value = 0;
  scene.environment = generator.fromScene(environment, 0, 1, 10000).texture;
  u.showSunDisc.value = 1;
  scene.environmentIntensity = 0.24;
  generator.dispose();
  scene.add(sky);
  scene.fog = new FogExp2(new Color(0xc3d3dd), 0.0016);

  scene.add(new HemisphereLight(0xf2f0ea, 0x8a8468, 1.1));
  const sun = new DirectionalLight(0xfff1dc, 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const c = sun.shadow.camera;
  c.left = c.bottom = -SHADOW_REACH;
  c.right = c.top = SHADOW_REACH;
  c.near = 1;
  c.far = 600;
  sun.shadow.normalBias = 0.12;
  sun.shadow.bias = -0.0003;
  scene.add(sun, sun.target);

  const texel = (2 * SHADOW_REACH) / 2048;
  const right = new Vector3().crossVectors(new Vector3(0, 1, 0), direction).normalize();
  const up = new Vector3().crossVectors(direction, right);
  const centre = new Vector3();
  return {
    follow(position) {
      // Moves in whole shadow pixels, otherwise edges crawl while walking.
      const x = Math.round(position.dot(right) / texel) * texel;
      const y = Math.round(position.dot(up) / texel) * texel;
      centre.copy(right).multiplyScalar(x).addScaledVector(up, y).addScaledVector(direction, position.dot(direction));
      sun.target.position.copy(centre);
      sun.position.copy(centre).addScaledVector(direction, 300);
      sky.position.set(position.x, 0, position.z);
    },
  };
}
