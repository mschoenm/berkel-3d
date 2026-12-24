/**
 * INVENTED: nothing in this file is measured. The sources say what a surface
 * is made of (asphalt, tiles, grass) but not its colour or pattern, and give
 * building shapes without materials. Facades follow in milestone 3.
 */
import type { BuildingInfo } from '../shared/format.ts';
import type { SurfaceKind } from '../shared/surfaces.ts';

export type Pattern = 'grain' | 'pavers' | 'tiles' | 'slabs' | 'grid' | 'grass' | 'leaves' | 'plain';

export interface SurfaceLook {
  colour: number;
  pattern: Pattern;
  /** Size of one texture repeat in metres. */
  size: number;
  roughness: number;
}

export const SURFACE_LOOKS: Record<Exclude<SurfaceKind, 'water'>, SurfaceLook> = {
  asphalt: { colour: 0x5d6063, pattern: 'grain', size: 3, roughness: 0.95 },
  cycleway: { colour: 0x8f5148, pattern: 'grain', size: 3, roughness: 0.95 },
  pavers: { colour: 0x94867d, pattern: 'pavers', size: 1.68, roughness: 0.92 },
  tiles: { colour: 0xa9a69f, pattern: 'tiles', size: 2.4, roughness: 0.92 },
  concrete: { colour: 0xb0ada5, pattern: 'slabs', size: 8, roughness: 0.9 },
  semiPaved: { colour: 0x8d9470, pattern: 'grid', size: 1.6, roughness: 1 },
  synthetic: { colour: 0x55805b, pattern: 'plain', size: 4, roughness: 0.95 },
  grass: { colour: 0x67873f, pattern: 'grass', size: 5, roughness: 1 },
  planting: { colour: 0x5b7a3c, pattern: 'leaves', size: 4, roughness: 1 },
  shrubs: { colour: 0x4c6b35, pattern: 'leaves', size: 4, roughness: 1 },
  woodland: { colour: 0x4f5e34, pattern: 'leaves', size: 6, roughness: 1 },
  bank: { colour: 0x66763f, pattern: 'grass', size: 5, roughness: 1 },
  sand: { colour: 0xcdb98c, pattern: 'grain', size: 4, roughness: 1 },
  soil: { colour: 0x7c6a52, pattern: 'grain', size: 4, roughness: 1 },
  // A yard is garden, terrace or drive; the BGT does not say which.
  yard: { colour: 0x99937c, pattern: 'grain', size: 6, roughness: 1 },
  ballast: { colour: 0x857c74, pattern: 'grain', size: 1.5, roughness: 1 },
  rail: { colour: 0x8a7f78, pattern: 'plain', size: 1, roughness: 0.5 },
  building: { colour: 0x8b877f, pattern: 'plain', size: 4, roughness: 1 },
  wall: { colour: 0x9b978e, pattern: 'grain', size: 5, roughness: 0.95 },
  outside: { colour: 0x8b9672, pattern: 'plain', size: 50, roughness: 1 },
};

const BRICK_OLD = [0x8a4b3a, 0x7d4436, 0x96584a];
const BRICK_1970 = [0xa87a5c, 0x9c6a50, 0xb08a6a];
const BRICK_1990 = [0xb78a66, 0xa8705a, 0xc09a78];
const BRICK_NEW = [0x8f7466, 0xc7bba8, 0x776258];
const HALL = [0xa9adb0, 0xb9b7b0, 0x8f989e];
const TILE_ROOFS = [0x8a4a38, 0x7c4536, 0x4d4d50, 0x55504e];
const FLAT_ROOFS = [0x6a6b6c, 0x77777a, 0x828180];

/** A stable number per building, so colours survive a data rebuild. */
export function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function buildingColours(b: BuildingInfo, footprint: number): { wall: number; roof: number } {
  const h = hash(b.id);
  const year = b.year ?? 1980;
  // Houses from one row were built together: vary by year, not by house.
  const row = hash(String(year)) + (h % 7 === 0 ? 1 : 0);
  const walls = footprint > 900 ? HALL : year < 1960 ? BRICK_OLD : year < 1985 ? BRICK_1970 : year < 2005 ? BRICK_1990 : BRICK_NEW;
  const roofs = b.roof === 'slanted' && footprint <= 900 ? TILE_ROOFS : FLAT_ROOFS;
  return { wall: walls[row % walls.length], roof: roofs[(row >>> 3) % roofs.length] };
}
