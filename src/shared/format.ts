/**
 * The files the pipeline writes and the viewer reads.
 *
 * A mesh file is gzip over: magic "B3DM", uint32 header length, JSON header
 * (space padded to a multiple of 4), int16 or int32 positions (x, y, z per
 * vertex, padded to 4 bytes), uint32 triangle indices. Positions are local
 * coordinates divided by the scale in the header. Both arrays hold differences
 * with the previous vertex or index, which compress to about half the size.
 * The ground ends with bytes per vertex: how green it is, and whether sheltered.
 */
import type { SurfaceKind } from './surfaces.ts';

export interface MeshGroup {
  kind: SurfaceKind;
  /** First index and number of indices. */
  start: number;
  count: number;
}

export interface Mesh {
  /** Local x (east), y (north), z (NAP), three per vertex. */
  positions: Float32Array;
  indices: Uint32Array;
  groups: MeshGroup[];
  /** How green the aerial photo is at each vertex, 0..255. */
  green?: Uint8Array;
  /** 1 at vertices with a roof above, where rain and snow do not come. */
  sheltered?: Uint8Array;
}

/** Extra bytes per vertex, in the order in which they follow the indices. */
const CHANNELS = ['green', 'sheltered'] as const;

interface MeshHeader {
  channels: (typeof CHANNELS)[number][];
  vertices: number;
  indices: number;
  scale: [number, number, number];
  bits: 16 | 32;
  groups: MeshGroup[];
}

export interface BuildingInfo {
  id: string;
  /** Year of construction in the BAG register. */
  year: number | null;
  /** 3DBAG roof type. */
  roof: string | null;
  storeys: number | null;
  /** Lowest ground and highest roof point, NAP. */
  ground: number;
  top: number;
  /** Area seen from above, square metres. */
  footprint: number;
  /** Colour of the roof in the aerial photo, 0xrrggbb. */
  roofColour?: number;
  /** Colour of the walls, from photos that show them at an angle, 0xrrggbb. */
  wallColour?: number;
  /** Homes with an address in this building. */
  homes?: number;
  use?: 'home' | 'business' | 'other';
  /** The same number for houses that were built together, and their sheds. */
  set?: number;
  /** Index ranges in the building mesh. */
  walls: [start: number, count: number];
  roofs: [start: number, count: number];
}

type Place = [x: number, y: number, z: number];

/** Things that stand on the ground. Heights in metres, angles in radians from east. */
export interface Objects {
  /** Measured place, height and crown radius. */
  trees: [...Place, height: number, radius: number][];
  bushes: [...Place, height: number, radius: number][];
  /** Garden boundaries where something stands, as measured. */
  hedges: [...Place, ...Place, height: number][];
  fences: [...Place, ...Place, height: number][];
  /** Railings on bridges, ramps and where the BGT has a fence. */
  railings: [...Place, ...Place][];
  /** Parking bays in which the height data shows a car. */
  cars: [...Place, angle: number][];
  /** Placed by rule, not measured. */
  lamps: [...Place, angle: number][];
  /** Canopies, sheds, transformer huts, jetties, hedges, dormers, chimneys: an outline from bottom to top. */
  blocks: { kind: 'canopy' | 'hut' | 'jetty' | 'hedge' | 'dormer' | 'chimney'; outline: [number, number][]; bottom: number; top: number }[];
}

/** Made by `src/invented/facades.ts`. Places in local metres, directions as unit vectors. */
export interface Facades {
  /** Centre, outward direction, size, kind (0 window, 1 door, 2 garage, plus 4 times the colour of the frame) and a number from 0 to 1 for variation. */
  openings: [...Place, nx: number, ny: number, width: number, height: number, kind: number, seed: number][];
  /** Boards and gutters along the edges of roofs, with their kind of colour. */
  trims: [...Place, ...Place, colour: number][];
}

/** What a tile holds besides its meshes and its picture. */
export interface TileInfo { buildings: BuildingInfo[]; objects: Objects; facades: Facades }

export interface Metadata {
  area: { centre: [number, number]; radius: number };
  tileSize: number;
  tiles: string[];
  /** All lamp posts, for the map of their light. */
  lamps: Objects['lamps'];
  sources: { name: string; licence: string; url: string; note?: string }[];
  counts: Record<string, number>;
  waterLevels: number[];
}

const MAGIC = 0x4d443342; // "B3DM", little endian
const Z_SCALE = 0.005;

export function encodeMesh(mesh: Mesh): Uint8Array {
  const n = mesh.positions.length / 3;
  let extent = 0;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    extent = Math.max(extent, Math.abs(mesh.positions[i]), Math.abs(mesh.positions[i + 1]));
  }
  // int16 stays below 1 cm up to about 320 m from the centre.
  const bits = extent / 32000 <= 0.01 ? 16 : 32;
  const xy = bits === 16 ? Math.max(extent / 32000, 0.001) : 0.002;
  const scale: [number, number, number] = [xy, xy, Z_SCALE];
  const header: MeshHeader = { vertices: n, indices: mesh.indices.length, scale, bits, groups: mesh.groups, channels: CHANNELS.filter((c) => mesh[c]) };
  let json = new TextEncoder().encode(JSON.stringify(header));
  if (json.length % 4) {
    const padded = new Uint8Array(Math.ceil(json.length / 4) * 4).fill(32);
    padded.set(json);
    json = padded;
  }
  const posBytes = Math.ceil((n * 3 * (bits / 8)) / 4) * 4;
  const out = new Uint8Array(8 + json.length + posBytes + mesh.indices.length * 4 + header.channels.length * n);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, json.length, true);
  out.set(json, 8);
  const pos = bits === 16 ? new Int16Array(out.buffer, 8 + json.length, n * 3) : new Int32Array(out.buffer, 8 + json.length, n * 3);
  const last = [0, 0, 0];
  for (let i = 0; i < n * 3; i++) {
    const q = Math.round(mesh.positions[i] / scale[i % 3]);
    if (bits === 16 && Math.abs(q) > 32767) throw new Error(`position ${mesh.positions[i]} does not fit`);
    pos[i] = q - last[i % 3]; // wraps around, and back when decoding
    last[i % 3] = q;
  }
  const idx = new Uint32Array(out.buffer, 8 + json.length + posBytes, mesh.indices.length);
  for (let i = 0; i < idx.length; i++) idx[i] = mesh.indices[i] - (i ? mesh.indices[i - 1] : 0);
  header.channels.forEach((c, i) => out.set(mesh[c]!, out.length - (header.channels.length - i) * n));
  return out;
}

export function decodeMesh(buffer: ArrayBuffer): Mesh {
  const view = new DataView(buffer);
  if (buffer.byteLength < 8 || view.getUint32(0, true) !== MAGIC) throw new Error('not a mesh file');
  const headerLength = view.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, headerLength))) as MeshHeader;
  const n = header.vertices * 3;
  const at = 8 + headerLength;
  const raw = header.bits === 16 ? new Int16Array(buffer, at, n) : new Int32Array(buffer, at, n);
  const positions = new Float32Array(n);
  const shift = 32 - header.bits;
  const last = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    last[i % 3] = ((last[i % 3] + raw[i]) << shift) >> shift;
    positions[i] = last[i % 3] * header.scale[i % 3];
  }
  const posBytes = Math.ceil((n * (header.bits / 8)) / 4) * 4;
  const indices = new Uint32Array(buffer.slice(at + posBytes, at + posBytes + header.indices * 4));
  for (let i = 1; i < indices.length; i++) indices[i] += indices[i - 1];
  const end = at + posBytes + header.indices * 4;
  const mesh: Mesh = { positions, indices, groups: header.groups };
  header.channels.forEach((c, i) => { mesh[c] = new Uint8Array(buffer.slice(end + i * header.vertices, end + (i + 1) * header.vertices)); });
  return mesh;
}
