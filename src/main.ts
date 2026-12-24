import { ACESFilmicToneMapping, PCFShadowMap, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import './style.css';
import { Input } from './player/input.ts';
import { Player } from './player/player.ts';
import { createSolids, surroundings } from './player/solids.ts';
import { createBuildings } from './world/buildings.ts';
import { createGround } from './world/ground.ts';
import { loadWorld } from './world/load.ts';
import { loadTextures } from './world/photos.ts';
import { createStreet } from './world/street.ts';
import { type Settings, approach, conditionsFor, readSettings, seasonOf, SEASONS, WEATHERS } from './weather/conditions.ts';
import { createPanel } from './weather/panel.ts';
import { createPrecipitation } from './weather/precipitation.ts';
import { createDaylight } from './weather/sky.ts';
import { dutchClock } from './weather/sun.ts';
import { setLamps, setWeather } from './weather/surface.ts';
import { rdToWgs84 } from './shared/coordinates.ts';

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
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const data = await loadWorld();
  const scene = new Scene();
  const camera = new PerspectiveCamera(65, 1, 0.15, 6000);
  camera.rotation.order = 'YXZ';
  const daylight = createDaylight(scene, renderer);
  const { area } = data.metadata;
  const place = rdToWgs84(...area.centre);
  const query = new URLSearchParams(location.search);
  const settings: Settings = readSettings(query, { season: seasonOf(dutchClock(new Date()).month), weather: 'clear', hour: 13, wind: 0.2 });
  let target = conditionsFor(settings, place);
  const now = structuredClone(target);
  setLamps(data.objects.lamps, area.radius);

  const textures = await loadTextures(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  const street = createStreet(data.objects, textures);
  const solids = createSolids(data.ground, data.buildings, street.obstacles.build().getAttribute('position').array as Float32Array, area.radius);
  const covered = (x: number, y: number, z: number) => solids.ceiling.heightsAt(x, z).some((h) => h > y + 0.5);
  const ground = createGround(data.ground, textures, (east, north, height) => covered(east, height, -north));
  const buildings = createBuildings(data.buildings, data.info, surroundings(data.ground, data.buildings), textures);
  const falling = createPrecipitation();
  scene.add(ground, buildings.object, street.object, falling.object);

  const player = new Player(solids);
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
  const weatherPanel = $('weather');
  const weatherToggle = $<HTMLButtonElement>('weather-toggle');
  const changed = () => { target = conditionsFor(settings, place); };
  createPanel(weatherPanel, settings, place, changed);
  for (const [button, panel, other, otherButton] of [[helpToggle, help, weatherPanel, weatherToggle], [weatherToggle, weatherPanel, help, helpToggle]] as const) {
    button.addEventListener('click', (e) => {
      panel.hidden = !panel.hidden;
      other.hidden = true;
      button.setAttribute('aria-expanded', String(!panel.hidden));
      otherButton.setAttribute('aria-expanded', 'false');
      if (e.detail) button.blur();
    });
  }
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
  renderer.setAnimationLoop((time) => {
    // After a pause, continue where the visitor was instead of leaping ahead.
    const dt = Math.max(0, Math.min(0.1, (time - last) / 1000));
    last = time;
    player.update(input.intent(), dt);
    camera.position.set(player.x, player.y, player.z);
    camera.rotation.set(player.pitch, player.yaw, 0);
    const seconds = time / 1000;
    approach(now, target, 1 - Math.exp(-dt * 2.2));
    setWeather(now, seconds % 3600);
    street.setLamps(now.lamps);
    daylight.apply(now, seconds);
    daylight.follow(camera.position);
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
