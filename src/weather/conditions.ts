/** Turns season, weather and time into light, colours and cover. */
import { dutchTime, sunPosition } from './sun.ts';

export const SEASONS = ['winter', 'spring', 'summer', 'autumn'] as const;
export const WEATHERS = ['clear', 'cloudy', 'rain', 'snow', 'fog'] as const;
export type Season = (typeof SEASONS)[number];
export type Weather = (typeof WEATHERS)[number];

export interface Settings {
  season: Season;
  weather: Weather;
  /** Hour on Dutch clocks, 0 to 24. */
  hour: number;
  /** 0 calm to 1 storm. */
  wind: number;
}

type Rgb = [number, number, number];

export interface Conditions {
  sunElevation: number;
  sunAzimuth: number;
  /** The one light with shadows: sun by day, moon by night. */
  lightElevation: number;
  lightAzimuth: number;
  light: number;
  lightColour: Rgb;
  ambient: number;
  skyLight: number;
  exposure: number;
  /** How much of the sky the cloud deck covers. */
  overcast: number;
  zenith: Rgb;
  horizon: Rgb;
  fog: number;
  stars: number;
  /** 0 by day, 1 when lamps are on. */
  lamps: number;
  /** Share of rooms with a light on. */
  rooms: number;
  rain: number;
  snowfall: number;
  snowCover: number;
  ice: number;
  wet: number;
  leaves: number;
  autumn: number;
  blossom: number;
  leafTint: Rgb;
  grassTint: Rgb;
  wind: number;
}

/** A typical day of each season. */
export const DAYS: Record<Season, [month: number, day: number]> = { winter: [1, 15], spring: [4, 20], summer: [7, 5], autumn: [10, 28] };

export function seasonOf(month: number): Season {
  return month === 12 || month <= 2 ? 'winter' : month <= 5 ? 'spring' : month <= 8 ? 'summer' : 'autumn';
}

export const step = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const rgb = (hex: number): Rgb => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as Rgb;

const SKY: Record<Weather, { overcast: number; zenith: number; horizon: number; fog: number }> = {
  clear: { overcast: 0, zenith: 0x7fa8d6, horizon: 0xc5d6e2, fog: 0.0013 },
  cloudy: { overcast: 0.93, zenith: 0x8f9aa5, horizon: 0xbcc6cd, fog: 0.002 },
  rain: { overcast: 1, zenith: 0x6d7780, horizon: 0x98a3ab, fog: 0.0055 },
  snow: { overcast: 1, zenith: 0xa9b1b9, horizon: 0xc8ced3, fog: 0.0085 },
  fog: { overcast: 1, zenith: 0xb4bbbf, horizon: 0xbec5c8, fog: 0.03 },
};

const PLANTS: Record<Season, Pick<Conditions, 'leaves' | 'autumn' | 'blossom'> & { leaf: number; grass: number }> = {
  winter: { leaves: 0, autumn: 0.6, blossom: 0, leaf: 0xb0a890, grass: 0xc9c0a0 },
  spring: { leaves: 0.72, autumn: 0, blossom: 1, leaf: 0xffffb8, grass: 0xf2ffd0 },
  summer: { leaves: 1, autumn: 0, blossom: 0, leaf: 0xffffff, grass: 0xffffff },
  autumn: { leaves: 0.68, autumn: 1, blossom: 0, leaf: 0xffffff, grass: 0xe6dcae },
};

export function conditionsFor(s: Settings, place: { lat: number; lon: number }, year = 2025): Conditions {
  const [month, day] = DAYS[s.season];
  const sun = sunPosition(dutchTime(year, month, day, s.hour), place.lat, place.lon);
  const e = sun.elevation;
  const sky = SKY[s.weather];
  const plants = PLANTS[s.season];
  const daylight = step(-7, 7, e);
  const direct = step(-0.5, 14, e);
  const night = 1 - step(-9, 1, e);
  const low = step(-7, 0, e) * (1 - step(2, 14, e)) * (1 - 0.75 * sky.overcast);
  const moon = e < -3;
  const clear = 1 - sky.overcast;
  const cover = s.weather === 'snow' ? 1 : 0;
  // People go to bed: the last lights are out after midnight.
  const evening = s.hour > 12 ? 1 - step(21.5, 24, s.hour) * 0.8 : 0.08 + step(5.5, 7.5, s.hour) * 0.6;
  return {
    sunElevation: e,
    sunAzimuth: sun.azimuth,
    lightElevation: moon ? 42 : Math.max(e, 1.5),
    lightAzimuth: moon ? 150 : sun.azimuth,
    light: moon ? 0.5 * step(3, 9, -e) * (0.15 + 0.85 * clear) : 3.2 * direct * (1 - 0.9 * sky.overcast),
    lightColour: moon ? rgb(0x9fb6e6) : mix(rgb(0xff9348), rgb(0xfff1dc), step(0, 24, e)),
    ambient: 0.75 + daylight * (0.62 + 1.35 * sky.overcast) * (s.weather === 'rain' ? 0.75 : 1),
    skyLight: 0.24 * clear + 0.5 * sky.overcast,
    exposure: 0.72 + 0.6 * night,
    overcast: Math.max(sky.overcast, night * 0.96),
    zenith: mix(mix(rgb(sky.zenith), rgb(0x5a5670), low * 0.6), rgb(clear > 0.5 ? 0x070b16 : 0x0d1016), night),
    horizon: mix(mix(rgb(sky.horizon), rgb(0xe3a077), low * 0.8), rgb(clear > 0.5 ? 0x18202e : 0x1c2027), night),
    fog: sky.fog,
    stars: night * clear,
    lamps: 1 - step(-4, 1.5 + sky.overcast * 3, e),
    rooms: (1 - step(-5, 4 + sky.overcast * 5, e)) * evening,
    rain: s.weather === 'rain' ? 1 : 0,
    snowfall: s.weather === 'snow' ? 1 : 0,
    snowCover: cover,
    ice: s.season === 'winter' ? cover : 0,
    wet: s.weather === 'rain' ? 1 : s.weather === 'fog' ? 0.35 : 0,
    leaves: plants.leaves,
    autumn: plants.autumn,
    blossom: plants.blossom,
    leafTint: rgb(plants.leaf),
    grassTint: rgb(plants.grass),
    wind: s.wind,
  };
}

/** Moves every number towards its target. Direction angles take the short way round. */
export function approach(current: Conditions, target: Conditions, share: number): void {
  for (const key of Object.keys(target) as (keyof Conditions)[]) {
    const [a, b] = [current[key], target[key]];
    if (Array.isArray(a) && Array.isArray(b)) a.forEach((v, i) => { a[i] = v + (b[i] - v) * share; });
    else {
      let d = (b as number) - (a as number);
      if (key.endsWith('Azimuth')) d = ((d + 540) % 360) - 180;
      (current[key] as number) = Math.abs(d) < 1e-5 ? (b as number) : (a as number) + d * share;
    }
  }
}

/** Reads and writes the part of the address that describes the weather. */
export function readSettings(query: URLSearchParams, fallback: Settings): Settings {
  const pick = <T extends string>(name: string, all: readonly T[], or: T) => (all.includes(query.get(name) as T) ? (query.get(name) as T) : or);
  const number = (name: string, min: number, max: number, or: number) => {
    const v = query.get(name);
    return v !== null && v !== '' && Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : or;
  };
  return {
    season: pick('season', SEASONS, fallback.season),
    weather: pick('weather', WEATHERS, fallback.weather),
    hour: number('time', 0, 24, fallback.hour),
    wind: number('wind', 0, 1, fallback.wind),
  };
}
