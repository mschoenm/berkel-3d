import { ACESFilmicToneMapping, PCFShadowMap, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import './style.css';
import { Input } from './player/input.ts';
import { Player } from './player/player.ts';
import { createSolids, surroundings } from './player/solids.ts';
import { createBuildings } from './world/buildings.ts';
import { createGround } from './world/ground.ts';
import { loadWorld } from './world/load.ts';
import { createStreet } from './world/street.ts';
import { createDaylight } from './world/sky.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** `?view=east,north,height,heading,pitch[,walk]` opens a given spot: metres from the centre, degrees. */
function applyView(player: Player): void {
  const text = new URLSearchParams(location.search).get('view');
  const v = text?.split(',') ?? [];
  const n = v.slice(0, 5).map(Number);
  if (n.length === 5 && n.every(Number.isFinite)) {
    const r = player.reach;
    player.place(Math.max(-r, Math.min(r, n[0])), n[2], Math.max(-r, Math.min(r, -n[1])));
    player.yaw = (-n[3] * Math.PI) / 180;
    player.pitch = Math.max(-1.55, Math.min(1.55, (n[4] * Math.PI) / 180));
    if (v[5] === 'walk') player.setFlying(false);
  } else {
    // From the south, over the roofs, towards the centre.
    player.place(player.reach * 0.1, 62, player.reach * 0.72);
    player.yaw = 0.12;
    player.pitch = -0.42;
  }
}

async function start(): Promise<void> {
  const renderer = new WebGLRenderer({ canvas: $<HTMLCanvasElement>('view'), antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.72;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const data = await loadWorld();
  const scene = new Scene();
  const camera = new PerspectiveCamera(65, 1, 0.15, 6000);
  camera.rotation.order = 'YXZ';
  const daylight = createDaylight(scene, renderer);
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const ground = createGround(data.ground, anisotropy);
  const buildings = createBuildings(data.buildings, data.info, surroundings(data.ground, data.buildings), anisotropy);
  const street = createStreet(data.objects);
  scene.add(ground.object, buildings.object, street.object);

  const player = new Player(createSolids(data.ground, data.buildings, street.obstacles.build().getAttribute('position').array as Float32Array, data.metadata.area.radius));
  applyView(player);

  const mode = $<HTMLButtonElement>('mode');
  const showMode = () => {
    mode.textContent = player.flying ? 'Walk' : 'Fly';
    mode.title = player.flying ? 'Go down and walk (F)' : 'Take off (F)';
    document.body.classList.toggle('flying', player.flying);
  };
  const toggleMode = () => { player.setFlying(!player.flying); showMode(); };
  mode.addEventListener('click', (e) => { toggleMode(); if (e.detail) mode.blur(); });
  const help = $('help');
  const helpToggle = $<HTMLButtonElement>('help-toggle');
  helpToggle.addEventListener('click', (e) => {
    help.hidden = !help.hidden;
    helpToggle.setAttribute('aria-expanded', String(!help.hidden));
    if (e.detail) helpToggle.blur();
  });
  for (const s of data.metadata.sources) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = s.url;
    a.textContent = s.name;
    li.append(a, ` (${s.licence})${s.note ? `. ${s.note}` : ''}`);
    $('credits').append(li);
  }
  if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
  const input = new Input(player, { view: renderer.domElement, stick: $('stick'), up: $('up'), down: $('down') }, toggleMode);
  showMode();

  const resize = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    // After a pause, continue where the visitor was instead of leaping ahead.
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
    last = now;
    player.update(input.intent(), dt);
    camera.position.set(player.x, player.y, player.z);
    camera.rotation.set(player.pitch, player.yaw, 0);
    daylight.follow(camera.position);
    ground.update(now / 1000);
    renderer.render(scene, camera);
    if (!document.body.dataset.ready) {
      document.body.dataset.ready = 'true';
      $('loading').hidden = true;
      $('hud').hidden = false;
    }
    document.body.dataset.place = [player.x, -player.z, player.y].map((v) => v.toFixed(2)).join(',');
  });
}

start().catch((error: unknown) => {
  console.error(error);
  $('loading').hidden = false;
  $('loading-text').textContent = 'The model could not be loaded. This page needs a recent browser with WebGL 2. Reload to try again.';
});
