/**
 * Builds the viewer's data for the area in area.config.json.
 *
 *   npm run data                 use downloads in data/raw where present
 *   npm run data -- --refresh    download everything again
 *   npm run data -- --config other.json --out some/folder
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { parseArea } from '../src/shared/coordinates.ts';
import { type Mesh, type Metadata, type Objects, type TileInfo, encodeMesh } from '../src/shared/format.ts';
import { TriangleIndex } from '../src/player/triangles.ts';
import { surroundings } from '../src/player/solids.ts';
import { type Opening, dormerWindow, openingsOf, packOpenings, trimsOf } from '../src/invented/facades.ts';
import { buildingStyle } from '../src/invented/palette.ts';
import { toScene } from '../src/shared/coordinates.ts';
import { footprint } from '../src/shared/area.ts';
import { type TileGrid, tileAt, tileBounds } from '../src/shared/tiles.ts';
import { nearestOn, readRegisters } from './addresses.ts';
import { GROUND_COLLECTIONS, readLines, readSurfaces } from './bgt.ts';
import { buildBuildings } from './buildings.ts';
import { buildGround } from './ground.ts';
import { buildHeights } from './heights.ts';
import { buildObjects } from './objects.ts';
import { OVERLAY_PIXELS, makeOverlay } from './overlay.ts';
import { greenness, roofColours } from './photo.ts';
import { roofDetail } from './roofDetail.ts';
import { loadSources } from './sources.ts';
import { splitBuildings, splitGround } from './tiles.ts';
import { measureWalls, settleColours } from './walls.ts';

/** Size of the terrain grid in metres. */
const TERRAIN_CELL = 1;
/** Side of a tile in metres; a multiple of the terrain grid. */
const TILE = 100;

const root = resolve(import.meta.dirname, '..');
const { values: args } = parseArgs({
  options: {
    refresh: { type: 'boolean', default: false },
    config: { type: 'string', default: join(root, 'area.config.json') },
    out: { type: 'string', default: join(root, 'public/data') },
  },
});

const area = parseArea(JSON.parse(await readFile(args.config, 'utf8')));
const half = area.radius;
if (!Number.isInteger(half / TERRAIN_CELL)) throw new Error('area config: "radius" must be a whole number of metres');

console.log(`Sources for ${half} m around ${area.centre.join(', ')}`);
const sources = await loadSources(area, join(root, 'data/raw'), args.refresh, console.log);

const surfaces = GROUND_COLLECTIONS.flatMap((c) => readSurfaces(area, c, sources.bgt[c]));
const rails = readLines(area, sources.bgt.spoor);
const heights = buildHeights(sources.dtm, sources.dsm, surfaces, half, TERRAIN_CELL);
const ground = buildGround(surfaces, rails, heights, half, TERRAIN_CELL, readLines(area, sources.bgt.scheiding_lijn).filter((l) => l.role === 'walbescherming'));
const buildings = buildBuildings(area, sources.bag, heights.ground);
if (buildings.skipped.length) console.warn(`Buildings without LoD 2.2 shape: ${buildings.skipped.join(', ')}`);

for (const b of buildings.info) b.footprint = Math.round(footprint(buildings.mesh, b.roofs));
const objects = buildObjects(area, sources, surfaces, heights, buildings.mesh, half);
roofColours(sources.photo, buildings.mesh, buildings.info);

const ownStreets = readRegisters(area, sources, buildings.mesh, buildings.info);
const groundMesh = ground.build();
groundMesh.green = greenness(sources.photo, groundMesh.positions);

const scenePositions = toScene(groundMesh.positions);
const ceilings = new TriangleIndex(scenePositions, groundMesh.indices, (up) => up < -0.3);
groundMesh.sheltered = Uint8Array.from({ length: scenePositions.length / 3 }, (_, i) =>
  ceilings.heightsAt(scenePositions[i * 3], scenePositions[i * 3 + 2]).some((h) => h > scenePositions[i * 3 + 1] + 0.5) ? 1 : 0);

const grid: TileGrid = { half, size: TILE };
const around = surroundings(groundMesh, buildings.mesh);
const views = await measureWalls(sources.slanted(), buildings.mesh, buildings.info, sources.dsm);
settleColours(views, buildings.info.map((b) => String(b.set))).forEach((c, k) => { if (c !== undefined) buildings.info[k].wallColour = c; });
const { dormers, chimneys } = roofDetail(sources.dsm, sources.photo, buildings.mesh, buildings.info, around.roofAt);
objects.blocks.push(...dormers.map((d) => d.block), ...chimneys);

// Floors well inside a building are never seen.
const hidden = (x: number, y: number) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => around.roofAt(x + dx, y + dy) > -Infinity);
const groundTiles = splitGround(groundMesh, grid, (kind, x, y) => kind !== 'building' || !hidden(x, y));
const buildingTiles = splitBuildings(buildings.mesh, buildings.info, grid);
const tiles = new Map<string, TileInfo>();
const none = (): Objects => ({ trees: [], bushes: [], hedges: [], fences: [], railings: [], cars: [], lamps: [], blocks: [] });
for (const name of new Set([...groundTiles.keys(), ...buildingTiles.keys()])) {
  tiles.set(name, { buildings: buildingTiles.get(name)?.info ?? [], objects: none(), facades: { openings: [], trims: [] } });
}
const place = (x: number, y: number) => tiles.get(tileAt(grid, x, y))!;
for (const kind of ['trees', 'bushes', 'cars', 'lamps'] as const) for (const o of objects[kind]) (place(o[0], o[1]).objects[kind] as unknown[]).push(o);
for (const kind of ['hedges', 'fences', 'railings'] as const) for (const o of objects[kind]) (place((o[0] + o[3]) / 2, (o[1] + o[4]) / 2).objects[kind] as unknown[]).push(o);
for (const b of objects.blocks) place(b.outline[0][0], b.outline[0][1]).objects.blocks.push(b);
for (const o of packOpenings(dormers.map((d): Opening => dormerWindow(d.front)))) place(o[0], o[1]).facades.openings.push(o);
for (const [k, b] of buildings.info.entries()) {
  const style = buildingStyle(b);
  const ownStreet = ownStreets[k].length ? (x: number, y: number) => nearestOn(ownStreets[k], x, y) : undefined;
  for (const o of packOpenings(openingsOf(b, buildings.mesh, style, { ...around, ownStreet }))) place(o[0], o[1]).facades.openings.push(o);
  for (const t of trimsOf(b, buildings.mesh, style, around)) place((t[0] + t[3]) / 2, (t[1] + t[4]) / 2).facades.trims.push(t);
}

const metadata: Metadata = {
  area: { centre: area.centre, radius: half },
  tileSize: TILE,
  tiles: [...tiles.keys()].sort(),
  lamps: objects.lamps,
  sources: [
    { name: `3DBAG ${sources.bagVersion}, by tudelft3d and 3DGI`, licence: 'CC BY 4.0', url: 'https://3dbag.nl', note: 'Converted from CityJSON; walls extended to the ground.' },
    { name: 'BGT, Kadaster via PDOK', licence: 'CC0 1.0', url: 'https://www.pdok.nl' },
    { name: 'AHN, Rijkswaterstaat via PDOK', licence: 'CC0 1.0', url: 'https://www.ahn.nl' },
    { name: 'Cadastral map, Kadaster via PDOK', licence: 'CC BY 4.0', url: 'https://www.pdok.nl', note: 'Boundaries used to place garden fences and hedges.' },
    { name: 'Aerial photo, Beeldmateriaal via PDOK', licence: 'CC BY 4.0', url: 'https://www.beeldmateriaal.nl', note: 'Used for road markings, what lies on roofs, roof colours, and to tell lawns from paving. Photos of 2016 to 2026 used for wall colours.' },
    { name: 'BAG, Kadaster via PDOK', licence: 'Public domain', url: 'https://www.pdok.nl', note: 'Use of buildings and number of homes.' },
    { name: 'NWB roads, Rijkswaterstaat via PDOK', licence: 'CC0 1.0', url: 'https://www.pdok.nl', note: 'Which side of a building faces its street.' },
  ],
  counts: {
    dormers: dormers.length, chimneys: chimneys.length, measuredWalls: views.filter((v) => v.length).length,
    ...Object.fromEntries(Object.entries(objects).map(([k, v]) => [k, v.length])),
    buildings: buildings.info.length, surfaces: surfaces.length, bridges: heights.decks.length, tracks: rails.length },
  waterLevels: [...new Set(heights.water.map((w) => Math.round(w.level * 100) / 100))].sort((a, b) => a - b),
};

await rm(join(args.out, 'tiles'), { recursive: true, force: true });
await mkdir(args.out, { recursive: true });
let total = 0;
const write = async (name: string, bytes: Uint8Array | string) => {
  await writeFile(join(args.out, name), bytes);
  total += bytes.length;
};
const packed = (m: Mesh) => gzipSync(encodeMesh(m), { level: 9 });
const empty: Mesh = { positions: new Float32Array(), indices: new Uint32Array(), groups: [] };
console.log(`Writing ${tiles.size} tiles to ${args.out}`);
for (const [name, info] of tiles) {
  await mkdir(join(args.out, 'tiles', name), { recursive: true });
  const bounds = tileBounds(grid, name);
  await write(`tiles/${name}/ground.bin`, packed(groundTiles.get(name) ?? empty));
  await write(`tiles/${name}/buildings.bin`, packed(buildingTiles.get(name)?.mesh ?? empty));
  await write(`tiles/${name}/info.json`, JSON.stringify(info));
  await write(`tiles/${name}/overlay.jpg`, makeOverlay(await sources.photoOf(name, bounds, OVERLAY_PIXELS), bounds, groundMesh, buildings.mesh, buildings.info));
}
await write('metadata.json', `${JSON.stringify(metadata)}\n`);
console.log({
  ...metadata.counts, waterLevels: metadata.waterLevels, ramps: heights.ramps.size, groundTriangles: groundMesh.indices.length / 3,
  buildingTriangles: buildings.mesh.indices.length / 3, openings: [...tiles.values()].reduce((n, t) => n + t.facades.openings.length, 0), megabytes: Math.round(total / 1e4) / 100,
});
