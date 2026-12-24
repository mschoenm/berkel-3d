/** Reads BGT features: drops history and maps attributes to surface kinds. */
import { type Area, rdToLocal } from '../src/shared/coordinates.ts';
import type { SurfaceKind } from '../src/shared/surfaces.ts';
import type { Feature } from './fetch.ts';
import type { Polygon, Ring } from './geometry.ts';

/** Collections that together cover the ground at level 0, plus structures. */
export const BGT_COLLECTIONS = [
  'wegdeel', 'ondersteunendwegdeel', 'begroeidterreindeel', 'onbegroeidterreindeel',
  'waterdeel', 'ondersteunendwaterdeel', 'pand', 'scheiding_vlak',
  'overbruggingsdeel', 'tunneldeel', 'spoor',
  // Objects standing on the ground, not part of its surface.
  'scheiding_lijn', 'overigbouwwerk', 'kunstwerkdeel_vlak', 'vegetatieobject_vlak', 'gebouwinstallatie', 'weginrichtingselement_lijn',
] as const;
/** The collections that make up the ground, bridges and tunnels. */
export const GROUND_COLLECTIONS = BGT_COLLECTIONS.slice(0, 10);
export type BgtCollection = (typeof BGT_COLLECTIONS)[number];

export interface BgtSurface {
  id: string;
  collection: BgtCollection;
  kind: SurfaceKind;
  /** `relatieve_hoogteligging`: 0 is ground, above is a bridge, below a tunnel. */
  level: number;
  polygon: Polygon;
  /** `functie` of a road or `type` of an object, from the detailed attribute where that is the only one. */
  role: string;
}

/** `type` says only "niet-bgt" for objects that exist just in the detailed model. */
export function roleOf(p: Record<string, unknown>): string {
  return String((p.type && p.type !== 'niet-bgt' ? p.type : p.plus_type) ?? p.functie ?? '');
}

/** The BGT serves every version of an object; only open versions still exist. */
export function isCurrent(f: Feature): boolean {
  return f.properties.eind_registratie == null && f.properties.termination_date == null && (f.properties.status ?? 'bestaand') === 'bestaand';
}

export function surfaceKind(collection: BgtCollection, p: Record<string, unknown>): SurfaceKind {
  const look = p.fysiek_voorkomen;
  const detail = p.plus_fysiek_voorkomen;
  switch (collection) {
    case 'waterdeel': return 'water';
    case 'ondersteunendwaterdeel': return 'bank';
    case 'pand': return 'building';
    case 'scheiding_vlak': return 'wall';
    case 'overbruggingsdeel':
    case 'tunneldeel': return 'concrete';
    case 'spoor': return 'rail';
    default: break;
  }
  if (p.functie === 'spoorbaan') return 'ballast';
  switch (detail) {
    case 'asfalt': return p.functie === 'fietspad' ? 'cycleway' : 'asphalt';
    case 'cementbeton':
    case 'beton element': return 'concrete';
    case 'tegels': return 'tiles';
    case 'betonstraatstenen':
    case 'gebakken klinkers': return 'pavers';
    case 'grasklinkers': return 'semiPaved';
    case 'kunststof': return 'synthetic';
    case 'heesters':
    case 'struiken': return 'shrubs';
    case 'bosplantsoen': return 'woodland';
    case 'planten': return 'planting';
    case 'gras- en kruidachtigen': return 'grass';
    case 'zand': return 'sand';
  }
  switch (look) {
    case 'gesloten verharding': return p.functie === 'fietspad' ? 'cycleway' : collection === 'wegdeel' ? 'asphalt' : 'concrete';
    case 'open verharding': return p.functie === 'voetpad' ? 'tiles' : 'pavers';
    case 'half verhard': return 'semiPaved';
    case 'erf': return 'yard';
    case 'zand': return 'sand';
    case 'onverhard': return 'soil';
  }
  if (typeof look === 'string' && /bos/.test(look)) return 'woodland';
  if (typeof look === 'string' && /struiken|heide|houtwal/.test(look)) return 'shrubs';
  return collection === 'onbegroeidterreindeel' || collection === 'wegdeel' ? 'soil' : 'grass';
}

function toRing(area: Area, coords: number[][]): Ring {
  const ring = coords.map((c) => rdToLocal(area, c[0], c[1]));
  const [a, b] = [ring[0], ring[ring.length - 1]];
  if (ring.length > 1 && a[0] === b[0] && a[1] === b[1]) ring.pop();
  return ring;
}

/** Current polygons of one collection, in local coordinates, ordered by id. */
export function readSurfaces(area: Area, collection: BgtCollection, features: Feature[]): BgtSurface[] {
  const out: BgtSurface[] = [];
  const seen = new Set<string>();
  for (const f of features) {
    if (!isCurrent(f)) continue;
    const id = String(f.properties.lokaal_id ?? f.id);
    if (seen.has(id)) continue; // the same object can appear on two pages
    seen.add(id);
    const polygons: number[][][][] =
      f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
    for (const rings of polygons) {
      out.push({
        id, collection,
        kind: surfaceKind(collection, f.properties),
        level: Number(f.properties.relatieve_hoogteligging ?? 0),
        role: roleOf(f.properties),
        polygon: rings.map((r) => toRing(area, r)).filter((r) => r.length >= 3),
      });
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export interface BgtLine { id: string; level: number; line: Ring; role: string }

export function readLines(area: Area, features: Feature[]): BgtLine[] {
  return features
    .filter((f) => isCurrent(f) && f.geometry.type === 'LineString')
    .map((f) => ({
      id: String(f.properties.lokaal_id ?? f.id),
      level: Number(f.properties.relatieve_hoogteligging ?? 0),
      role: roleOf(f.properties),
      line: (f.geometry.coordinates as number[][]).map((c) => rdToLocal(area, c[0], c[1])),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}
