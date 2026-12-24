/**
 * Builds the viewer's data for the area in area.config.json.
 *
 *   npm run data                 use downloads in data/raw where present
 *   npm run data -- --refresh    download everything again
 *   npm run data -- --config other.json --out some/folder
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { parseArea } from '../src/shared/coordinates.ts';
import { type Mesh, type Metadata, encodeMesh } from '../src/shared/format.ts';
import { GROUND_COLLECTIONS, readLines, readSurfaces } from './bgt.ts';
import { buildBuildings } from './buildings.ts';
import { buildGround } from './ground.ts';
import { buildHeights } from './heights.ts';
import { buildObjects } from './objects.ts';
import { greenness, roofColours } from './photo.ts';
import { loadSources } from './sources.ts';

/** Size of the terrain grid in metres. */
const TERRAIN_CELL = 1;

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

const objects = buildObjects(area, sources, surfaces, heights, buildings.mesh, half);
roofColours(sources.photo, buildings.mesh, buildings.info);

const metadata: Metadata = {
  area: { centre: area.centre, radius: half },
  sources: [
    { name: `3DBAG ${sources.bagVersion}, by tudelft3d and 3DGI`, licence: 'CC BY 4.0', url: 'https://3dbag.nl', note: 'Converted from CityJSON; walls extended to the ground.' },
    { name: 'BGT, Kadaster via PDOK', licence: 'CC0 1.0', url: 'https://www.pdok.nl' },
    { name: 'AHN, Rijkswaterstaat via PDOK', licence: 'CC0 1.0', url: 'https://www.ahn.nl' },
    { name: 'Cadastral map, Kadaster via PDOK', licence: 'CC BY 4.0', url: 'https://www.pdok.nl', note: 'Boundaries used to place garden fences and hedges.' },
    { name: 'Aerial photo, Beeldmateriaal via PDOK', licence: 'CC BY 4.0', url: 'https://www.beeldmateriaal.nl', note: 'Used for roof colours and to tell lawns from paving.' },
  ],
  counts: {
    ...Object.fromEntries(Object.entries(objects).map(([k, v]) => [k, v.length])),
    buildings: buildings.info.length, surfaces: surfaces.length, bridges: heights.decks.length, tracks: rails.length },
  waterLevels: [...new Set(heights.water.map((w) => Math.round(w.level * 100) / 100))].sort((a, b) => a - b),
};

await mkdir(args.out, { recursive: true });
const write = async (name: string, bytes: Uint8Array | string) => {
  await writeFile(join(args.out, name), bytes);
  console.log(`  ${name}: ${(bytes.length / 1024).toFixed(0)} kB`);
};
const packed = (m: Mesh) => gzipSync(encodeMesh(m), { level: 9 });
console.log(`Writing ${args.out}`);
const groundMesh = ground.build();
groundMesh.green = greenness(sources.photo, groundMesh.positions);
await write('ground.bin', packed(groundMesh));
await write('buildings.bin', packed(buildings.mesh));
await write('buildings.json', JSON.stringify(buildings.info));
await write('objects.json', JSON.stringify(objects));
await write('metadata.json', `${JSON.stringify(metadata, null, 2)}\n`);
console.log({ ...metadata.counts, waterLevels: metadata.waterLevels, ramps: heights.ramps.size, groundTriangles: groundMesh.indices.length / 3, groundVertices: groundMesh.positions.length / 3, buildingTriangles: buildings.mesh.indices.length / 3 });
