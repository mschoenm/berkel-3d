import { describe, expect, it } from 'vitest';
import area from '../area.config.json';
import { bboxOf, localToRd, localToScene, parseArea, rdToLocal } from '../src/shared/coordinates.ts';
import { type Mesh, decodeMesh, encodeMesh } from '../src/shared/format.ts';
import { isCurrent, readSurfaces, surfaceKind } from '../tools/bgt.ts';
import { triangulateFace } from '../tools/buildings.ts';
import { type Feature, bagUrl, bgtUrl, fetchPages } from '../tools/fetch.ts';

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

describe('paging', () => {
  it('follows next links, also relative ones, and keeps the order', async () => {
    const pages: Record<string, unknown> = {
      'https://x.test/items?a=1': { features: [1, 2], links: [{ rel: 'self', href: 'https://x.test/items?a=1' }, { rel: 'next', href: '/items?cursor=b' }] },
      'https://x.test/items?cursor=b': { features: [3], links: [{ rel: 'next', href: 'https://x.test/items?cursor=c' }] },
      'https://x.test/items?cursor=c': { features: [4], links: [{ rel: 'prev', href: 'https://x.test/items?cursor=b' }] },
    };
    const asked: string[] = [];
    const { features } = await fetchPages<number>('https://x.test/items?a=1', async (u) => { asked.push(u); return bytes(pages[u]); });
    expect(features).toEqual([1, 2, 3, 4]);
    expect(asked).toEqual(Object.keys(pages));
  });

  it('stops at an empty page and refuses to go in circles', async () => {
    const empty = await fetchPages('https://x.test/a', async () => bytes({ features: [], links: [{ rel: 'next', href: 'https://x.test/b' }] }));
    expect(empty.features).toEqual([]);
    await expect(fetchPages('https://x.test/a', async () => bytes({ features: [1], links: [{ rel: 'next', href: 'https://x.test/a' }] }))).rejects.toThrow(/loops/);
  });

  it('does not take an error answer for an empty area', async () => {
    await expect(fetchPages('https://x.test/a', async () => bytes({ title: 'Bad request' }))).rejects.toThrow(/no features/);
  });
});

const square = [[10, 20], [14, 20], [14, 24], [10, 24], [10, 20]];
const feature = (id: string, extra: Record<string, unknown> = {}): Feature => ({
  type: 'Feature',
  properties: { lokaal_id: id, eind_registratie: null, termination_date: null, status: 'bestaand', fysiek_voorkomen: 'open verharding', relatieve_hoogteligging: 0, ...extra },
  geometry: { type: 'Polygon', coordinates: [square] },
});

describe('BGT', () => {
  it('drops historic, ended and planned features', () => {
    expect(isCurrent(feature('a'))).toBe(true);
    expect(isCurrent(feature('a', { eind_registratie: '2018-08-29T06:41:22Z' }))).toBe(false);
    expect(isCurrent(feature('a', { termination_date: '2020-01-01' }))).toBe(false);
    expect(isCurrent(feature('a', { status: 'plan' }))).toBe(false);
  });

  it('keeps one version per object, in a stable order, in local metres', () => {
    const list = [feature('b'), feature('a', { eind_registratie: '2018-08-29T06:41:22Z' }), feature('a'), feature('b')];
    const out = readSurfaces({ centre: [10, 20], radius: 5 }, 'wegdeel', list);
    expect(out.map((s) => s.id)).toEqual(['a', 'b']);
    expect(out[0].polygon).toEqual([[[0, 0], [4, 0], [4, 4], [0, 4]]]);
  });

  it('tells materials apart', () => {
    expect(surfaceKind('wegdeel', { fysiek_voorkomen: 'gesloten verharding', plus_fysiek_voorkomen: 'asfalt', functie: 'fietspad' })).toBe('cycleway');
    expect(surfaceKind('wegdeel', { fysiek_voorkomen: 'gesloten verharding', functie: 'rijbaan lokale weg' })).toBe('asphalt');
    expect(surfaceKind('begroeidterreindeel', { fysiek_voorkomen: 'groenvoorziening', plus_fysiek_voorkomen: 'heesters' })).toBe('shrubs');
    expect(surfaceKind('wegdeel', { functie: 'spoorbaan', fysiek_voorkomen: 'half verhard' })).toBe('ballast');
  });
});

describe('coordinates', () => {
  const a = parseArea({ centre: [92000, 445000], radius: 150 });

  it('converts between RD, local and scene coordinates', () => {
    expect(rdToLocal(a, 92010.5, 444990)).toEqual([10.5, -10]);
    expect(localToRd(a, 10.5, -10)).toEqual([92010.5, 444990]);
    // East is +x, height is +y, north is -z.
    expect(localToScene(10.5, -10, -2)).toEqual([10.5, -2, 10]);
  });

  it('derives every request from the config', () => {
    expect(bboxOf(a)).toEqual([91850, 444850, 92150, 445150]);
    expect(bagUrl(bboxOf(a))).toContain('bbox=91850,444850,92150,445150');
    expect(bgtUrl('wegdeel', bboxOf(a, 10))).toContain('bbox=91840,444840,92160,445160');
  });

  it('checks the config', () => {
    expect(parseArea(area)).toEqual({ centre: area.centre, radius: area.radius });
    expect(() => parseArea({ centre: [51.99, 4.47], radius: 200 })).toThrow(/RD New/);
    expect(() => parseArea({ centre: [92000, 445000], radius: 0 })).toThrow(/radius/);
  });
});

describe('mesh files', () => {
  const roundTrip = (m: Mesh) => decodeMesh(encodeMesh(m).buffer as ArrayBuffer);

  it.each([[200, 0.004], [5000, 0.002]])('keeps positions at %i m from the centre', (extent, tolerance) => {
    const positions = Float32Array.from([-extent, extent, -5.91, extent, -extent, 22.3, 0, 0.5, 0]);
    const back = roundTrip({ positions, indices: Uint32Array.from([2, 0, 1]), groups: [{ kind: 'grass', start: 0, count: 3 }] });
    positions.forEach((v, i) => expect(Math.abs(back.positions[i] - v)).toBeLessThan(tolerance));
    expect([...back.indices]).toEqual([2, 0, 1]);
    expect(back.groups).toEqual([{ kind: 'grass', start: 0, count: 3 }]);
  });

  it('refuses other files', () => expect(() => decodeMesh(new ArrayBuffer(16))).toThrow(/not a mesh/));
});

describe('building faces', () => {
  it.each([
    ['roof', [[0, 0, 5], [4, 0, 5], [4, 4, 5], [0, 4, 5]], [0, 0, 1]],
    ['south wall', [[0, 0, 0], [4, 0, 0], [4, 0, 3], [0, 0, 3]], [0, -1, 0]],
    ['west wall', [[0, 4, 0], [0, 0, 0], [0, 0, 3], [0, 4, 3]], [-1, 0, 0]],
  ] as const)('keeps the %s facing outwards', (_name, ring, normal) => {
    const t = triangulateFace([ring.map((p) => [...p] as [number, number, number])]);
    expect(t).toHaveLength(6);
    for (let i = 0; i < 6; i += 3) {
      const [u, v] = [1, 2].map((k) => t[i + k].map((c, n) => c - t[i][n]));
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      expect(n.map((c) => Math.sign(c) + 0)).toEqual(normal);
    }
  });
});
