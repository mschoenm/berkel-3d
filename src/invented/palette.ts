/**
 * INVENTED: nothing in this file is measured. The sources say what a surface
 * is made of (asphalt, tiles, grass) but not its colour or pattern, and give
 * building shapes without materials. Facades follow in milestone 3.
 */
import type { BuildingInfo } from '../shared/format.ts';
import type { SurfaceKind } from '../shared/surfaces.ts';

export type Pattern = 'asphalt' | 'gravel' | 'concrete' | 'bark' | 'grain' | 'pavers' | 'tiles' | 'slabs' | 'grid' | 'grass' | 'leaves' | 'planks' | 'bricks' | 'roofTiles' | 'panels' | 'plain';

export interface SurfaceLook {
  colour: number;
  pattern: Pattern;
  /** Size of one texture repeat in metres. */
  size: number;
  roughness: number;
}

export const SURFACE_LOOKS: Record<Exclude<SurfaceKind, 'water'>, SurfaceLook> = {
  asphalt: { colour: 0x6c6964, pattern: 'asphalt', size: 2.2, roughness: 0.95 },
  cycleway: { colour: 0x8f5148, pattern: 'asphalt', size: 2.2, roughness: 0.95 },
  pavers: { colour: 0x94867d, pattern: 'pavers', size: 2, roughness: 0.92 },
  tiles: { colour: 0xa9a69f, pattern: 'tiles', size: 1.8, roughness: 0.92 },
  concrete: { colour: 0xb0ada5, pattern: 'concrete', size: 4, roughness: 0.9 },
  semiPaved: { colour: 0x8d9470, pattern: 'grid', size: 1.6, roughness: 1 },
  synthetic: { colour: 0x55805b, pattern: 'plain', size: 4, roughness: 0.95 },
  grass: { colour: 0x67873f, pattern: 'grass', size: 2.6, roughness: 1 },
  planting: { colour: 0x5b7a3c, pattern: 'leaves', size: 2.2, roughness: 1 },
  shrubs: { colour: 0x4c6b35, pattern: 'leaves', size: 2.2, roughness: 1 },
  woodland: { colour: 0x4f5e34, pattern: 'leaves', size: 2.6, roughness: 1 },
  bank: { colour: 0x66763f, pattern: 'grass', size: 2.6, roughness: 1 },
  sand: { colour: 0xcdb98c, pattern: 'gravel', size: 1.5, roughness: 1 },
  soil: { colour: 0x7c6a52, pattern: 'gravel', size: 2, roughness: 1 },
  // A yard is garden, terrace or drive; the BGT does not say which.
  // Where the aerial photo is green the viewer mixes in grass.
  yard: { colour: 0xa09b90, pattern: 'tiles', size: 1.8, roughness: 0.95 },
  ballast: { colour: 0x857c74, pattern: 'gravel', size: 3, roughness: 1 },
  rail: { colour: 0x8a7f78, pattern: 'plain', size: 1, roughness: 0.5 },
  building: { colour: 0x8b877f, pattern: 'plain', size: 4, roughness: 1 },
  wall: { colour: 0x9b978e, pattern: 'concrete', size: 4, roughness: 0.95 },
  timber: { colour: 0x7b6650, pattern: 'planks', size: 1.5, roughness: 0.95 },
  outside: { colour: 0x8b9672, pattern: 'grass', size: 9, roughness: 1 },
};

const BRICK_OLD = [0x7d5546, 0x6d4c41, 0x865f4f];
const BRICK_1970 = [0xaa8d72, 0x8a6a58, 0xa08268];
const BRICK_1990 = [0xbaa184, 0x9c7a63, 0xc4b195];
const BRICK_NEW = [0x82705f, 0xbcae98, 0x665349];
const HALL = [0xa9adb0, 0xb9b7b0, 0x8f989e];
const TILE_ROOFS = [0x8a4a38, 0x7c4536, 0x4d4d50, 0x55504e];
const FLAT_ROOFS = [0x6a6b6c, 0x77777a, 0x828180];

/** A stable number per building, so colours survive a data rebuild. */
export function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export type BuildingStyle = 'house' | 'hall' | 'shed' | 'flats';

export function buildingStyle(b: BuildingInfo): BuildingStyle {
  const { footprint } = b;
  const height = b.top - b.ground;
  if (footprint < (b.homes || b.use === 'business' ? 0 : 60) && height < 4.6) return 'shed';
  if (b.homes && b.homes < 4) return 'house';
  if (footprint > 350 && height > 13) return 'flats';
  return footprint > 350 ? 'hall' : 'house';
}

/** The photo looks through haze, which greys and cools its colours. */
function vivid(hex: number): number {
  const c = [((hex >> 16) & 255) * 1.03, ((hex >> 8) & 255) * 0.98, (hex & 255) * 0.92];
  const grey = (c[0] + c[1] + c[2]) / 3;
  const [r, g, b] = c.map((v) => Math.max(0, Math.min(255, Math.round(grey + (v - grey) * 1.9))));
  return (r << 16) | (g << 8) | b;
}

/** At the few pixels of a wall the brick mixes with frames and joints. How much is an estimate, judged by eye. */
function clearer(hex: number): number {
  const c = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  const grey = (c[0] + c[1] + c[2]) / 3;
  const [r, g, b] = c.map((v) => Math.max(0, Math.min(255, Math.round(grey + (v - grey) * 1.9))));
  // Garden plants colour the light on a wall; brick itself is not green.
  return (r << 16) | (Math.min(r, g) << 8) | b;
}

/** Wall and roof colours come from the aerial photos where they show them. */
export function buildingColours(b: BuildingInfo): { wall: number; roof: number } {
  const h = hash(b.id);
  const year = b.year ?? 1980;
  const style = buildingStyle(b);
  // Houses from one row were built together: vary by year, not by house.
  const row = hash(String(year)) + (h % 7 === 0 ? 1 : 0);
  const walls = style === 'hall' ? HALL : year < 1960 ? BRICK_OLD : year < 1985 ? BRICK_1970 : year < 2005 ? BRICK_1990 : BRICK_NEW;
  const roofs = b.roof === 'slanted' && style !== 'hall' ? TILE_ROOFS : FLAT_ROOFS;
  // Now and then an old house is painted white.
  const painted = style === 'house' && year < 1960 && h % 6 === 0;
  return { wall: b.wallColour !== undefined ? clearer(b.wallColour) : painted ? 0xdcd8cc : walls[row % walls.length], roof: b.roofColour !== undefined ? vivid(b.roofColour) : roofs[(row >>> 3) % roofs.length] };
}

/** One colour of frames, gutters and boards for houses built together: an index in TRIM_COLOURS. */
export function trimOf(b: BuildingInfo): number {
  if (buildingStyle(b) === 'hall' || (b.year ?? 1980) >= 2010) return 2;
  return [0, 0, 1, 0, 1][hash(`trim${b.year ?? 1980}`) % 5];
}

/** Roof boards: white, cream and dark. */
export const TRIM_COLOURS = [0xe4e3dd, 0xcfc6b0, 0x3a3d40];

export const CAR_COLOURS = [0x2b2d31, 0x8d9196, 0xd9dadb, 0x1f3352, 0x5c1f1f, 0x55595e, 0xf0f0ee, 0x37474a];
export const LEAF_COLOURS = [0x56702c, 0x4a662b, 0x637a35, 0x3f5c2c, 0x6d7f3a];
