/** Fetches everything the model needs for an area, through the cache. */
import { type Area, type Bbox, bboxOf } from '../src/shared/coordinates.ts';
import { BGT_COLLECTIONS, type BgtCollection } from './bgt.ts';
import { type Feature, ahnUrl, bagUrl, bgtUrl, cached, download, fetchPages, parcelUrl, photoUrl } from './fetch.ts';
import { type Photo, readPhoto } from './photo.ts';
import { type Raster, readAhn } from './raster.ts';

/** Extra metres of height data, so filters have neighbours at the border. */
const HEIGHT_MARGIN = 10;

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
  photo: Photo;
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
  const pixels = Math.min(2500, area.radius * 8);
  const photo = readPhoto(await get('photo.jpg', () => download(photoUrl(bbox, pixels))), area.radius);
  const [cx, cy] = area.centre;
  const photoOf = (name: string, [x0, y0, x1, y1]: Bbox, size: number) =>
    get(`photo-${name}.jpg`, () => download(photoUrl([cx + x0, cy + y0, cx + x1, cy + y1], size)));
  return { parcels, photo, photoOf, bgt, bag, bagVersion: /\/(v\d+)\//.exec(bag[0]?.self ?? '')?.[1] ?? 'unknown', dtm, dsm };
}
