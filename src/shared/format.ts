/**
 * The files the pipeline writes and the viewer reads.
 *
 * A mesh file is gzip over: magic "B3DM", uint32 header length, JSON header
 * (space padded to a multiple of 4), int16 or int32 positions (x, y, z per
 * vertex, padded to 4 bytes), uint32 triangle indices. Positions are local
 * coordinates divided by the scale in the header. Both arrays hold differences
 * with the previous vertex or index, which compress to about half the size.
 * The ground ends with one byte of greenness per vertex.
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
}

interface MeshHeader {
  green?: boolean;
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
  /** Index ranges in the building mesh. */
  /** Colour of the roof in the aerial photo, 0xrrggbb. */
  roofColour?: number;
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
  /** Canopies, sheds, transformer huts, jetties, hedges: an outline from bottom to top. */
  blocks: { kind: 'canopy' | 'hut' | 'jetty' | 'hedge'; outline: [number, number][]; bottom: number; top: number }[];
}

export interface Metadata {
  area: { centre: [number, number]; radius: number };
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
  const header: MeshHeader = { vertices: n, indices: mesh.indices.length, scale, bits, groups: mesh.groups, green: !!mesh.green };
  let json = new TextEncoder().encode(JSON.stringify(header));
  if (json.length % 4) {
    const padded = new Uint8Array(Math.ceil(json.length / 4) * 4).fill(32);
    padded.set(json);
    json = padded;
  }
  const posBytes = Math.ceil((n * 3 * (bits / 8)) / 4) * 4;
  const out = new Uint8Array(8 + json.length + posBytes + mesh.indices.length * 4 + (mesh.green ? n : 0));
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
  if (mesh.green) out.set(mesh.green, out.length - n);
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
  return { positions, indices, groups: header.groups, ...(header.green ? { green: new Uint8Array(buffer.slice(end, end + header.vertices)) } : {}) };
}
