import { type BuildingInfo, type Mesh, type Metadata, type Objects, decodeMesh } from '../shared/format.ts';

export interface WorldData {
  ground: Mesh;
  buildings: Mesh;
  info: BuildingInfo[];
  metadata: Metadata;
  objects: Objects;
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

export async function loadWorld(): Promise<WorldData> {
  const [ground, buildings, info, metadata, objects] = await Promise.all([
    getMesh('ground.bin'),
    getMesh('buildings.bin'),
    get('buildings.json').then((r) => r.json() as Promise<BuildingInfo[]>),
    get('metadata.json').then((r) => r.json() as Promise<Metadata>),
    get('objects.json').then((r) => r.json() as Promise<Objects>),
  ]);
  return { ground, buildings, info, metadata, objects };
}
