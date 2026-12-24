/** Loads the tiles around the visitor and drops those left behind. */
import { Group, InstancedMesh, Mesh, Vector3 } from 'three';
import { WorldSolids, tileSolids } from '../player/solids.ts';
import type { Metadata } from '../shared/format.ts';
import { type TileGrid, distanceToTile, tileBounds } from '../shared/tiles.ts';
import { createBuildings } from './buildings.ts';
import { type Overlay, createGround } from './ground.ts';
import { type TileData, loadTile } from './load.ts';
import type { SurfaceTextures } from './photos.ts';
import { type Street, type StreetMaker } from './street.ts';

interface Loaded { object: Group; street: Street; solids: ReturnType<typeof tileSolids>; drop: () => void }

export class World {
  readonly object = new Group();
  readonly solids: WorldSolids;
  private grid: TileGrid;
  private names: string[];
  private loaded = new Map<string, Loaded | null>();
  private textures: SurfaceTextures;
  private streets: StreetMaker;
  /** Metres from the visitor within which tiles are loaded. */
  private reach: number;

  constructor(metadata: Metadata, textures: SurfaceTextures, streets: StreetMaker, reach: number) {
    this.grid = { half: metadata.area.radius, size: metadata.tileSize };
    this.names = metadata.tiles;
    this.solids = new WorldSolids(metadata.area.radius);
    this.textures = textures;
    this.streets = streets;
    this.reach = reach;
  }

  private away = (name: string, x: number, z: number) => distanceToTile(this.grid, name, x, -z);

  /** Loads what is missing around a place. `progress` counts tiles. */
  async start(x: number, z: number, progress: (done: number, all: number) => void): Promise<void> {
    const wanted = this.names.filter((n) => this.away(n, x, z) < this.reach);
    let done = 0;
    await Promise.all(wanted.map(async (n) => {
      this.loaded.set(n, null);
      this.add(n, await loadTile(n));
      progress(++done, wanted.length);
    }));
  }

  /** Call every frame. Starts at most one download at a time. */
  update(x: number, z: number): void {
    let next = '';
    let nearest = this.reach;
    let busy = false;
    for (const n of this.names) {
      const d = this.away(n, x, z);
      const tile = this.loaded.get(n);
      if (tile === null) busy = true;
      else if (tile) {
        if (d > this.reach * 1.25) {
          tile.drop();
          this.loaded.delete(n);
        } else tile.street.setDistance(d);
      } else if (d < nearest) [next, nearest] = [n, d];
    }
    if (!next || busy) return;
    this.loaded.set(next, null);
    loadTile(next).then((data) => this.add(next, data)).catch((error: unknown) => {
      console.warn(`Tile ${next}`, error);
      // Try again later instead of every frame.
      setTimeout(() => this.loaded.delete(next), 5000);
    });
  }

  private add(name: string, data: TileData): void {
    const [x0, , x1, y1] = tileBounds(this.grid, name);
    const overlay: Overlay = { overlayMap: { value: data.overlay }, overlayPlace: { value: new Vector3(x0, -y1, 1 / (x1 - x0)) } };
    const object = new Group();
    const [i, j] = name.split('_').map(Number);
    const street = this.streets.build(data.objects, data.ground, i * 7919 + j * 104729);
    const buildings = createBuildings(data.buildingMesh, data.buildings, data.facades, this.textures, overlay);
    const ground = createGround(data.ground, this.textures, overlay);
    object.add(ground, buildings, street.object);
    const obstacles = street.obstacles.empty ? new Float32Array() : (street.obstacles.build().getAttribute('position').array as Float32Array);
    const solids = tileSolids(data.ground, data.buildingMesh, obstacles);
    this.solids.add(solids);
    this.object.add(object);
    object.traverse((o) => { o.matrixAutoUpdate = false; });
    this.loaded.set(name, {
      object, street, solids,
      drop: () => {
        this.object.remove(object);
        this.solids.remove(solids);
        data.overlay.dispose();
        object.traverse((o) => {
          // Street materials and copied shapes are shared between tiles.
          if (o instanceof InstancedMesh) o.dispose();
          else if (o instanceof Mesh) o.geometry.dispose();
        });
        for (const part of [ground, buildings]) part.traverse((o) => { if (o instanceof Mesh) for (const m of [o.material].flat()) m.dispose(); });
      },
    });
  }
}
