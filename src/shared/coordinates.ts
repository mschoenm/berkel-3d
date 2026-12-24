/**
 * Coordinates.
 *
 * Sources use RD New (EPSG:28992, metres, x = east, y = north) with heights in
 * NAP. The model uses metres relative to the centre of the area:
 * local x = east, local y = north, z = NAP height. Three.js is y-up, so the
 * viewer maps local (x, y, z) to scene (x, z, -y).
 */
export interface Area {
  /** Centre in RD New. */
  centre: [number, number];
  /** Half the side of the square that is modelled, in metres. */
  radius: number;
}

export type Bbox = [minX: number, minY: number, maxX: number, maxY: number];

export function bboxOf(area: Area, margin = 0): Bbox {
  const r = area.radius + margin;
  const [x, y] = area.centre;
  return [x - r, y - r, x + r, y + r];
}

export function rdToLocal(area: Area, x: number, y: number): [number, number] {
  return [x - area.centre[0], y - area.centre[1]];
}

export function localToRd(area: Area, x: number, y: number): [number, number] {
  return [x + area.centre[0], y + area.centre[1]];
}

export function localToScene(x: number, y: number, z: number): [number, number, number] {
  return [x, z, -y];
}

export function parseArea(value: unknown): Area {
  const v = value as Partial<Area> | null;
  const c = v?.centre;
  if (!Array.isArray(c) || c.length !== 2 || !c.every(Number.isFinite)) {
    throw new Error('area config: "centre" must be [x, y] in RD New metres');
  }
  if (!Number.isFinite(v?.radius) || (v!.radius as number) <= 0) {
    throw new Error('area config: "radius" must be a positive number of metres');
  }
  if (c[0] < -7000 || c[0] > 300000 || c[1] < 289000 || c[1] > 629000) {
    throw new Error('area config: "centre" lies outside the RD New range');
  }
  return { centre: [c[0], c[1]], radius: v!.radius as number };
}

export function toScene(positions: Float32Array): Float32Array {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    [out[i], out[i + 1], out[i + 2]] = localToScene(positions[i], positions[i + 1], positions[i + 2]);
  }
  return out;
}

/** RD New to WGS84 degrees, accurate to about a metre (Schreutelkamp and Strang van Hees). */
export function rdToWgs84(x: number, y: number): { lat: number; lon: number } {
  const [dx, dy] = [(x - 155000) * 1e-5, (y - 463000) * 1e-5];
  const lat = 3235.65389 * dy - 32.58297 * dx ** 2 - 0.2475 * dy ** 2 - 0.84978 * dx ** 2 * dy - 0.0655 * dy ** 3 - 0.01709 * dx ** 2 * dy ** 2 - 0.00738 * dx + 0.0053 * dx ** 4 - 0.00039 * dx ** 2 * dy ** 3 + 0.00033 * dx ** 4 * dy - 0.00012 * dx * dy;
  const lon = 5260.52916 * dx + 105.94684 * dx * dy + 2.45656 * dx * dy ** 2 - 0.81885 * dx ** 3 + 0.05594 * dx * dy ** 3 - 0.05607 * dx ** 3 * dy + 0.01199 * dy - 0.00256 * dx ** 3 * dy ** 2 + 0.00128 * dx * dy ** 4 + 0.00022 * dy ** 2 - 0.00022 * dx ** 2 + 0.00026 * dx ** 5;
  return { lat: 52.1551744 + lat / 3600, lon: 5.38720621 + lon / 3600 };
}
