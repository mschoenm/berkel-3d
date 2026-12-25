/** Downloads the sources, with retries and an on-disk cache in data/raw. */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Bbox } from '../src/shared/coordinates.ts';

export type Fetcher = (url: string) => Promise<Uint8Array>;

interface Link { rel: string; href: string }
export interface Feature<P = Record<string, unknown>> {
  type: 'Feature';
  id?: string | number;
  properties: P;
  geometry: { type: string; coordinates: any };
}

export const RD = 'http://www.opengis.net/def/crs/EPSG/0/28992';

export async function download(url: string, attempts = 5): Promise<Uint8Array> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000 * 2 ** (i - 1)));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
      last = new Error(`HTTP ${res.status}`);
      if (res.status < 500 && res.status !== 429 && res.status !== 408) break;
    } catch (e) {
      last = e;
    }
  }
  throw new Error(`download failed: ${url}`, { cause: last });
}

/** Reads all pages of an OGC API collection by following `rel=next`. */
export async function fetchPages<T>(url: string, get: Fetcher): Promise<{ features: T[]; pages: any[] }> {
  const features: T[] = [];
  const pages: any[] = [];
  const seen = new Set<string>();
  for (let next: string | undefined = url; next; ) {
    if (seen.has(next)) throw new Error(`paging loops at ${next}`);
    seen.add(next);
    const page: any = JSON.parse(new TextDecoder().decode(await get(next)));
    if (!Array.isArray(page.features)) throw new Error(`no features in the answer of ${next}`);
    features.push(...page.features);
    pages.push(page);
    const href: string | undefined = (page.links as Link[] | undefined)?.find((l) => l.rel === 'next')?.href;
    next = href && page.features.length ? new URL(href, next).href : undefined;
  }
  return { features, pages };
}

/** Returns the cached file, or makes it. */
export async function cached(dir: string, name: string, refresh: boolean, make: () => Promise<Uint8Array>): Promise<Uint8Array> {
  const file = join(dir, name);
  if (!refresh) {
    try {
      return await readFile(file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  const bytes = await make();
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.part`, bytes);
  await rename(`${file}.part`, file);
  return bytes;
}

export const bgtUrl = (collection: string, bbox: Bbox) =>
  `https://api.pdok.nl/lv/bgt/ogc/v1/collections/${collection}/items?f=json&limit=1000` +
  `&bbox=${bbox.join(',')}&bbox-crs=${encodeURIComponent(RD)}&crs=${encodeURIComponent(RD)}`;

export const bagUrl = (bbox: Bbox) => `https://api.3dbag.nl/collections/pand/items?bbox=${bbox.join(',')}&limit=100`;

export const ahnUrl = (coverage: 'dtm_05m' | 'dsm_05m', [x0, y0, x1, y1]: Bbox) =>
  'https://service.pdok.nl/rws/ahn/wcs/v1_0?service=WCS&version=2.0.1&request=GetCoverage' +
  `&CoverageId=${coverage}&format=image/tiff&subset=x(${x0},${x1})&subset=y(${y0},${y1})`;

export const parcelUrl = (bbox: Bbox) =>
  `https://api.pdok.nl/kadaster/brk-kadastrale-kaart/ogc/v1/collections/kadastralegrens/items?f=json&limit=1000` +
  `&bbox=${bbox.join(',')}&bbox-crs=${encodeURIComponent(RD)}&crs=${encodeURIComponent(RD)}`;

/** The aerial photo as one JPEG; the service allows at most 2500 pixels a side. */
export const photoUrl = (bbox: Bbox, pixels: number, layer = 'Actueel_orthoHR') =>
  'https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0?service=WMS&version=1.3.0&request=GetMap&styles=' +
  `&layers=${layer}&crs=EPSG:28992&bbox=${bbox.join(',')}&width=${pixels}&height=${pixels}&format=image/jpeg`;

/** Streets with the BAG number of their name. */
export const streetUrl = (bbox: Bbox) =>
  `https://api.pdok.nl/rws/nationaal-wegenbestand-wegen/ogc/v1/collections/wegvakken/items?f=json&limit=1000` +
  `&bbox=${bbox.join(',')}&bbox-crs=${encodeURIComponent(RD)}&crs=${encodeURIComponent(RD)}`;

/** Addresses: use, floor area, street and the buildings they lie in. */
export const addressUrl = (collection: 'verblijfsobject' | 'pand', bbox: Bbox) =>
  `https://api.pdok.nl/kadaster/bag/ogc/v2/collections/${collection}/items?f=json&limit=1000` +
  `&bbox=${bbox.join(',')}&bbox-crs=${encodeURIComponent(RD)}&crs=${encodeURIComponent(RD)}`;
