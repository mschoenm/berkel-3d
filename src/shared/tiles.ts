/** The square tiles in which the model is stored. */
export interface TileGrid {
  /** Half the side of the whole area, and the side of a tile, in metres. */
  half: number;
  size: number;
}

/** Name of the tile at a place. Places outside belong to the nearest tile. */
export function tileAt(g: TileGrid, x: number, y: number): string {
  const last = Math.ceil((2 * g.half) / g.size) - 1;
  const [i, j] = [x, y].map((v) => Math.max(0, Math.min(last, Math.floor((v + g.half) / g.size))));
  return `${i}_${j}`;
}

/** West, south, east and north border in local metres. */
export function tileBounds(g: TileGrid, name: string): [number, number, number, number] {
  const [i, j] = name.split('_').map(Number);
  return [-g.half + i * g.size, -g.half + j * g.size, -g.half + (i + 1) * g.size, -g.half + (j + 1) * g.size];
}

export function distanceToTile(g: TileGrid, name: string, x: number, y: number): number {
  const [x0, y0, x1, y1] = tileBounds(g, name);
  return Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
}
