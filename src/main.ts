import { ACESFilmicToneMapping, PCFShadowMap, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import config from '../area.config.json';
import './style.css';
import { Input } from './player/input.ts';
import { Player } from './player/player.ts';
import { createEarth } from './world/ground.ts';
import { loadMetadata } from './world/load.ts';
import { loadTextures } from './world/photos.ts';
import { createStreetMaker } from './world/street.ts';
import { World } from './world/world.ts';
import { setUpFullscreen } from './fullscreen.ts';
import { Quality } from './quality.ts';
import { type Settings, approach, conditionsFor, readSettings, seasonOf, SEASONS, WEATHERS } from './weather/conditions.ts';
import { createPanel } from './weather/panel.ts';
import { createPrecipitation } from './weather/precipitation.ts';
import { createDaylight } from './weather/sky.ts';
import { dutchClock } from './weather/sun.ts';
import { setLamps, setWeather } from './weather/surface.ts';
import { rdToWgs84 } from './shared/coordinates.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** `?view=east,north,height,heading,pitch[,walk]` opens a given spot: metres from the centre, degrees. Returns whether to walk. */
function applyView(player: Player, centre: readonly number[]): boolean {
  const text = new URLSearchParams(location.search).get('view');
  const v = text?.split(',') ?? [];
  const n = v.slice(0, 5).map(Number);
  if (n.length === 5 && n.every(Number.isFinite)) {
    const r = player.reach;
    player.place(Math.max(-r, Math.min(r, n[0])), n[2], Math.max(-r, Math.min(r, -n[1])));
    player.yaw = (-n[3] * Math.PI) / 180;
    player.pitch = Math.max(-1.55, Math.min(1.55, (n[4] * Math.PI) / 180));
    return v[5] === 'walk';
  }
  // On foot in a street. Outside the area, landing finds the nearest free spot in it.
  const { start } = config;
  player.place(start.at[0] - centre[0], 0, centre[1] - start.at[1]);
  player.yaw = (-start.heading * Math.PI) / 180;
  return true;
}

/** Vertical field of view in degrees. Upright phones get a taller one, or the view would be a narrow slit. */
function fieldOfView(aspect: number): number {
  const forWidth = (Math.atan(Math.tan((25 * Math.PI) / 180) / aspect) * 360) / Math.PI;
  return Math.max(65, Math.min(80, forWidth));
}

async function start(): Promise<void> {
  const renderer = new WebGLRenderer({ canvas: $<HTMLCanvasElement>('view'), antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const metadata = await loadMetadata();
  const scene = new Scene();
  const camera = new PerspectiveCamera(65, 1, 0.15, 6000);
  camera.rotation.order = 'YXZ';
  const daylight = createDaylight(scene, renderer);
  const { area } = metadata;
  const place = rdToWgs84(...area.centre);
  const query = new URLSearchParams(location.search);
  const settings: Settings = readSettings(query, { season: seasonOf(dutchClock(new Date()).month), weather: 'clear', hour: 13, wind: 0.2 });
  let target = conditionsFor(settings, place);
  const now = structuredClone(target);
  setLamps(metadata.lamps, area.radius);

  const textures = await loadTextures(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  // Phones and tablets draw less far and with coarser shadows.
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch) daylight.setShadowSize(1024);
  const streets = createStreetMaker(textures, touch ? 25 : 60);
  const world = new World(metadata, textures, streets, touch ? 260 : 450);
  const earth = createEarth(Math.min(...metadata.waterLevels, 0));
  const falling = createPrecipitation();
  scene.add(earth, world.object, falling.object);
  const covered = (x: number, y: number, z: number) => world.solids.ceiling.heightsAt(x, z).some((h) => h > y + 0.5);

  const player = new Player(world.solids);
  const walk = applyView(player, area.centre);
  await world.start(player.x, player.z, (done, all) => { $('loading-text').textContent = `Loading the model, ${Math.round((done / all) * 100)} %`; });
  if (walk) player.setFlying(false);

  const mode = $<HTMLButtonElement>('mode');
  const showMode = () => {
    mode.textContent = player.flying ? 'Walk' : 'Fly';
    mode.title = player.flying ? 'Go down and walk (F)' : 'Take off (F)';
    document.body.classList.toggle('flying', player.flying);
  };
  const toggleMode = () => {
    player.setFlying(!player.flying);
    // From the air one looks down; on the street, straight ahead.
    if (!player.flying) player.pitch = 0;
    showMode();
  };
  mode.addEventListener('click', (e) => { toggleMode(); if (e.detail) mode.blur(); });
  const weatherPanel = $('weather');
  const changed = () => { target = conditionsFor(settings, place); };
  createPanel(weatherPanel, settings, place, changed);
  const panels: [HTMLElement, HTMLElement][] = [[$('weather-toggle'), weatherPanel], [$('help-toggle'), $('help')], [$('fullscreen'), $('home-screen')]];
  /** Shows one panel, or none. */
  const show = (shown: HTMLElement | null) => {
    for (const [button, panel] of panels) {
      panel.hidden = panel !== shown;
      button.setAttribute('aria-expanded', String(!panel.hidden));
    }
  };
  setUpFullscreen($('fullscreen'));
  for (const [button, panel] of panels) {
    // Where the browser can go full screen the button does that, and needs no panel.
    if (panel.id === 'home-screen' && document.fullscreenEnabled) continue;
    button.setAttribute('aria-controls', panel.id);
    button.addEventListener('click', (e) => {
      show(panel.hidden ? panel : null);
      if (e.detail) button.blur();
    });
  }
  // On a phone a panel covers much of the view; touching the view closes it.
  renderer.domElement.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') show(null); });
  // While the mouse steers the view the panel is out of reach, so keys work too.
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const n = Number(e.key);
    if (n >= 1 && n <= 4) settings.season = SEASONS[n - 1];
    else if (n >= 5 && n <= 9) settings.weather = WEATHERS[n - 5];
    else if (e.key === '[' || e.key === ']') settings.hour = (settings.hour + (e.key === ']' ? 0.5 : 23.5)) % 24;
    else return;
    changed();
    weatherPanel.dispatchEvent(new Event('refresh'));
  });
  for (const s of metadata.sources) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = s.url;
    a.textContent = s.name;
    li.append(a, ` (${s.licence})${s.note ? `. ${s.note}` : ''}`);
    $('credits').append(li);
  }
  if (touch) document.body.classList.add('touch');
  const input = new Input(player, { view: renderer.domElement, moveStick: $('move-stick'), lookStick: $('look-stick'), up: $('up'), down: $('down') }, toggleMode);
  showMode();

  const quality = new Quality(Math.min(devicePixelRatio, 2), () => resize());
  const resize = () => {
    renderer.setPixelRatio(quality.ratio);
    const { clientWidth: width, clientHeight: height } = renderer.domElement;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.fov = fieldOfView(camera.aspect);
    camera.updateProjectionMatrix();
  };
  // Follows the canvas itself: on phones it changes with rotation and the address bar.
  new ResizeObserver(resize).observe(renderer.domElement);
  resize();

  let last = performance.now();
  renderer.setAnimationLoop((time) => {
    // After a pause, continue where the visitor was instead of leaping ahead.
    const dt = Math.max(0, Math.min(0.1, (time - last) / 1000));
    quality.frame(time - last);
    last = time;
    input.turn(dt);
    player.update(input.intent(), dt);
    camera.position.set(player.x, player.y, player.z);
    camera.rotation.set(player.pitch, player.yaw, 0);
    const seconds = time / 1000;
    approach(now, target, 1 - Math.exp(-dt * 2.2));
    setWeather(now, seconds % 3600);
    streets.setLamps(now.lamps);
    daylight.apply(now, seconds);
    daylight.follow(camera.position);
    earth.position.x = camera.position.x;
    earth.position.z = camera.position.z;
    world.update(player.x, player.z);
    falling.update({
      dt, seconds: seconds % 3600, rain: now.rain, snow: now.snowfall, wind: now.wind,
      brightness: 0.25 + 0.75 * Math.min(1, now.ambient), sheltered: covered(player.x, player.y, player.z), pixels: renderer.domElement.height,
    });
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
