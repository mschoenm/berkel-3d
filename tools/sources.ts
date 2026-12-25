/** Fetches everything the model needs for an area, through the cache. */
import { type Area, type Bbox, bboxOf } from '../src/shared/coordinates.ts';
import { BGT_COLLECTIONS, type BgtCollection } from './bgt.ts';
import { type Feature, ahnUrl, bagUrl, bgtUrl, addressUrl, cached, download, fetchPages, parcelUrl, photoUrl, streetUrl } from './fetch.ts';
import { type Photo, readPhoto } from './photo.ts';
import { type Raster, readAhn } from './raster.ts';
import type { SlantPhoto } from './slant.ts';

/** Extra metres of height data, so filters have neighbours at the border. */
const HEIGHT_MARGIN = 10;

/** Yearly photos with the pixels to ask for per 100 m: 8 cm and 25 cm. */
const SLANTED: [layer: string, pixels: number][] = [
  ...['2021', '2022', '2023', '2024', '2025', '2026'].map((y): [string, number] => [`${y}_orthoHR`, 1250]),
  ...['2016', '2018', '2019', '2020', '2022', '2023', '2024', '2025'].map((y): [string, number] => [`${y}_ortho25`, 400]),
];

export interface CityFeature {
  id: string;
  CityObjects: Record<string, any>;
  vertices: number[][];
}

export interface Sources {
  bgt: Record<BgtCollection, Feature[]>;
  bag: { transform: { scale: number[]; translate: number[] }; features: CityFeature[] }[];
  bagVersion: string;
  dtm: Raster;
  dsm: Raster;
  /** Cadastral boundaries: where gardens meet. */
  parcels: Feature[];
  /** Register of streets, addresses and the buildings they belong to. */
  streets: Feature[];
  addresses: Feature[];
  premises: Feature[];
  photo: Photo;
  /** Photos of other years, one at a time: they are large. */
  slanted: () => AsyncGenerator<SlantPhoto>;
  /** The photo in full detail for a part of the area, in local metres. */
  photoOf: (name: string, bounds: Bbox, pixels: number) => Promise<Uint8Array>;
}

const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const parse = (b: Uint8Array) => JSON.parse(new TextDecoder().decode(b));

export async function loadSources(area: Area, cacheDir: string, refresh: boolean, log: (s: string) => void): Promise<Sources> {
  const bbox: Bbox = bboxOf(area);
  const key = bbox.join('_');
  const get = async (name: string, make: () => Promise<Uint8Array>) => {
    const bytes = await cached(cacheDir, `${key}/${name}`, refresh, make);
    log(`  ${name}: ${(bytes.length / 1024).toFixed(0)} kB`);
    return bytes;
  };

  const bgt = {} as Record<BgtCollection, Feature[]>;
  for (const c of BGT_COLLECTIONS) {
    bgt[c] = parse(await get(`bgt-${c}.json`, async () => json((await fetchPages<Feature>(bgtUrl(c, bbox), download)).features)));
  }
  // Every 3DBAG page has its own coordinate transform, so pages stay separate.
  const bag = parse(
    await get('3dbag.json', async () => {
      const { pages } = await fetchPages<CityFeature>(bagUrl(bbox), download);
      return json(pages.map((p) => ({ transform: p.metadata.transform, features: p.features, self: p.links?.find((l: any) => l.rel === 'self')?.href })));
    }),
  );
  const heights = bboxOf(area, HEIGHT_MARGIN);
  const dtm = await readAhn(await get('ahn-dtm.tif', () => download(ahnUrl('dtm_05m', heights))), area.centre);
  const dsm = await readAhn(await get('ahn-dsm.tif', () => download(ahnUrl('dsm_05m', heights))), area.centre);
  const parcels = parse(await get('parcels.json', async () => json((await fetchPages<Feature>(parcelUrl(bbox), download)).features)));
  const list = async (name: string, url: string): Promise<Feature[]> => parse(await get(name, async () => json((await fetchPages<Feature>(url, download)).features)));
  const [streets, addresses, premises] = [await list('streets.json', streetUrl(bboxOf(area, 60))), await list('addresses.json', addressUrl('verblijfsobject', bbox)), await list('premises.json', addressUrl('pand', bbox))];
  const pixels = Math.min(2500, area.radius * 8);
  const photo = readPhoto(await get('photo.jpg', () => download(photoUrl(bbox, pixels))), area.radius);
  const [cx, cy] = area.centre;
  const photoOf = (name: string, [x0, y0, x1, y1]: Bbox, size: number) =>
    get(`photo-${name}.jpg`, () => download(photoUrl([cx + x0, cy + y0, cx + x1, cy + y1], size)));
  async function* slanted(): AsyncGenerator<SlantPhoto> {
    const side = 100;
    const n = Math.ceil((2 * area.radius) / side);
    for (const [layer, per] of SLANTED) {
      const size = Math.round((2 * area.radius * per) / side);
      const data = new Uint8Array(size * size * 4);
      const parts = Array.from({ length: n * n }, (_, k) => [k % n, Math.floor(k / n)]);
      // A few at a time, to be gentle on the service.
      for (let at = 0; at < parts.length; at += 6) {
        await Promise.all(parts.slice(at, at + 6).map(async ([i, j]) => {
          const [x, y] = [i * side - area.radius, area.radius - j * side];
          const name = `slanted/${layer}-${i}_${j}.jpg`;
          const part = readPhoto(await cached(cacheDir, `${key}/${name}`, refresh, () => download(photoUrl([cx + x, cy + y - side, cx + x + side, cy + y], per, layer))), side / 2);
          for (let r = 0; r < per && j * per + r < size; r++) {
            const width = Math.min(per, size - i * per);
            data.set(part.data.subarray(r * per * 4, (r * per + width) * 4), ((j * per + r) * size + i * per) * 4);
          }
        }));
      }
      log(`  photo ${layer}`);
      yield { name: layer, size, half: area.radius, data };
    }
  }
  return { streets, addresses, premises, slanted, parcels, photo, photoOf, bgt, bag, bagVersion: /\/(v\d+)\//.exec(bag[0]?.self ?? '')?.[1] ?? 'unknown', dtm, dsm };
}
