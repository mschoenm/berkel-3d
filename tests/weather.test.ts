import { describe, expect, it } from 'vitest';
import { rdToWgs84 } from '../src/shared/coordinates.ts';
import { approach, conditionsFor, readSettings, SEASONS, type Settings, WEATHERS } from '../src/weather/conditions.ts';
import { clockText, dayLength } from '../src/weather/panel.ts';
import { dutchClock, dutchTime, sunPosition } from '../src/weather/sun.ts';

const place = { lat: 51.99, lon: 4.47 };
const at = (o: Partial<Settings>) => conditionsFor({ season: 'summer', weather: 'clear', hour: 13, wind: 0.2, ...o }, place);

describe('place and time', () => {
  it('converts RD to degrees', () => {
    // The origin of RD is the tower of the Lieve Vrouwekerk in Amersfoort.
    const o = rdToWgs84(155000, 463000);
    expect(o.lat).toBeCloseTo(52.15517, 4);
    expect(o.lon).toBeCloseTo(5.38721, 4);
    // Westertoren, Amsterdam.
    const w = rdToWgs84(120700.723, 487525.501);
    expect(w.lat).toBeCloseTo(52.37453, 4);
    expect(w.lon).toBeCloseTo(4.88353, 4);
  });
  it('knows summer time', () => {
    expect(dutchTime(2025, 7, 5, 12).toISOString()).toBe('2025-07-05T10:00:00.000Z');
    expect(dutchTime(2025, 1, 15, 12).toISOString()).toBe('2025-01-15T11:00:00.000Z');
    expect(dutchClock(new Date('2025-07-05T22:30:00Z'))).toEqual({ month: 7, day: 6, hour: 0.5 });
  });
  it('puts the sun where it belongs', () => {
    // Highest in the south at the solstice: 90 - latitude + tilt of the earth.
    const noon = Array.from({ length: 240 }, (_, i) => sunPosition(new Date(Date.UTC(2025, 5, 21, 10, i)), place.lat, place.lon)).reduce((a, b) => (b.elevation > a.elevation ? b : a));
    expect(noon.elevation).toBeCloseTo(90 - place.lat + 23.436, 1);
    expect(Math.abs(noon.azimuth - 180)).toBeLessThan(1);
    expect(sunPosition(new Date(Date.UTC(2025, 5, 21, 5)), place.lat, place.lon).azimuth).toBeLessThan(90);
    expect(sunPosition(new Date(Date.UTC(2025, 5, 21, 18)), place.lat, place.lon).azimuth).toBeGreaterThan(270);
  });
  it('has long summer and short winter days', () => {
    const [a, b] = dayLength('summer', place);
    expect(a).toBeGreaterThan(5.2); expect(a).toBeLessThan(5.8);
    expect(b).toBeGreaterThan(21.7); expect(b).toBeLessThan(22.2);
    const [c, d] = dayLength('winter', place);
    expect(d - c).toBeLessThan(8.5);
    expect(clockText(24)).toBe('00:00');
    expect(clockText(9.999)).toBe('10:00');
  });
});

describe('conditions', () => {
  it('is light at noon and dark at night in every season and weather', () => {
    for (const season of SEASONS) for (const weather of WEATHERS) {
      const [day, night] = [at({ season, weather, hour: 13 }), at({ season, weather, hour: 0 })];
      expect(day.lamps).toBeLessThan(0.05);
      expect(night.lamps).toBe(1);
      expect(day.ambient + day.light).toBeGreaterThan(2 * (night.ambient + night.light));
    }
  });
  it('drops leaves in winter and snow only in snow', () => {
    expect(at({ season: 'winter' }).leaves).toBe(0);
    expect(at({}).leaves).toBe(1);
    expect(at({ weather: 'snow' }).snowCover).toBe(1);
    expect(at({ weather: 'rain' }).snowCover).toBe(0);
  });
  it('moves smoothly to the target, the short way round', () => {
    const now = structuredClone(at({ hour: 0 }));
    now.sunAzimuth = 350;
    const target = { ...at({}), sunAzimuth: 10 };
    approach(now, target, 0.5);
    expect(now.sunAzimuth).toBeCloseTo(360);
    for (let i = 0; i < 60; i++) approach(now, target, 0.5);
    expect(now.lamps).toBeCloseTo(target.lamps);
  });
  it('reads the address and ignores nonsense', () => {
    const or: Settings = { season: 'spring', weather: 'fog', hour: 9, wind: 0.1 };
    expect(readSettings(new URLSearchParams('season=winter&weather=snow&time=17.5&wind=9'), or)).toEqual({ season: 'winter', weather: 'snow', hour: 17.5, wind: 1 });
    expect(readSettings(new URLSearchParams('season=x&time=&wind=y'), or)).toEqual(or);
  });
});
