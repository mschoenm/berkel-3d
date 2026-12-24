import { NoColorSpace, type Texture, TextureLoader } from 'three';
import { type Mesh, type Metadata, type TileInfo, decodeMesh } from '../shared/format.ts';

export interface TileData extends TileInfo {
  ground: Mesh;
  buildingMesh: Mesh;
  /** Road markings and roof detail, see `tools/overlay.ts`. */
  overlay: Texture;
}

async function get(name: string): Promise<Response> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${name}`);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return res;
}

async function getMesh(name: string): Promise<Mesh> {
  const buffer = await (await get(name)).arrayBuffer();
  const head = new Uint8Array(buffer, 0, 2);
  // The files are gzipped by us, as the host does not compress binary files.
  if (head[0] !== 0x1f || head[1] !== 0x8b) return decodeMesh(buffer);
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return decodeMesh(await new Response(stream).arrayBuffer());
}

export const loadMetadata = async () => (await (await get('metadata.json')).json()) as Metadata;

export async function loadTile(name: string): Promise<TileData> {
  const [ground, buildingMesh, info, overlay] = await Promise.all([
    getMesh(`tiles/${name}/ground.bin`),
    getMesh(`tiles/${name}/buildings.bin`),
    get(`tiles/${name}/info.json`).then((r) => r.json() as Promise<TileInfo>),
    new TextureLoader().loadAsync(`${import.meta.env.BASE_URL}data/tiles/${name}/overlay.jpg`),
  ]);
  overlay.colorSpace = NoColorSpace;
  overlay.flipY = false;
  return { ground, buildingMesh, overlay, ...info };
}
