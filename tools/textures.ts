/**
 * Prepares the photo textures in `public/textures/` (run by hand, not part of
 * the data build): `node tools/textures.ts`.
 *
 * The photos are CC0 from Poly Haven. Each is divided by its own blurred copy,
 * which removes stains that would show the repetition, and brought to a light
 * neutral colour, so that the measured or chosen colour can tint it.
 *
 * Needs Playwright with a browser on the machine; it is not a dependency.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

interface Recipe { from: string; size: number; saturation: number; contrast: number }

const RECIPES: Record<string, Recipe> = {
  bricks: { from: 'red_brick', size: 512, saturation: 0.45, contrast: 1.1 },
  roofTiles: { from: 'roof_tiles_14', size: 512, saturation: 0.3, contrast: 0.9 },
  pavers: { from: 'herringbone_pavement', size: 512, saturation: 0.6, contrast: 0.9 },
  tiles: { from: 'concrete_pavement_02', size: 512, saturation: 0.7, contrast: 0.9 },
  asphalt: { from: 'asphalt_floor', size: 512, saturation: 0.3, contrast: 1 },
  gravel: { from: 'gravel_floor_02', size: 512, saturation: 0.5, contrast: 0.9 },
  concrete: { from: 'concrete_floor_02', size: 512, saturation: 0.4, contrast: 0.6 },
  grass: { from: 'leafy_grass', size: 1024, saturation: 0.55, contrast: 1 },
  leaves: { from: 'brown_mud_leaves_01', size: 512, saturation: 0.35, contrast: 1 },
  planks: { from: 'wood_planks_grey', size: 512, saturation: 0.6, contrast: 1 },
  bark: { from: 'bark_brown_02', size: 512, saturation: 0.6, contrast: 1 },
};

const out = join(import.meta.dirname, '..', 'public', 'textures');
await mkdir(out, { recursive: true });
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const page = await browser.newPage();

const download = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return Buffer.from(await r.arrayBuffer());
};

for (const [name, recipe] of Object.entries(RECIPES)) {
  const files = JSON.parse((await download(`https://api.polyhaven.com/files/${recipe.from}`)).toString());
  const [colour, relief] = await Promise.all(['Diffuse', 'nor_gl'].map(async (k) => (await download(files[k]['1k'].jpg.url)).toString('base64')));
  const made: string[] = await page.evaluate(async ({ colour, relief, r }: { colour: string; relief: string; r: Recipe }) => {
    const draw = async (data: string, size: number) => {
      const image = new Image();
      image.src = `data:image/jpeg;base64,${data}`;
      await image.decode();
      const c = Object.assign(document.createElement('canvas'), { width: size, height: size });
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.imageSmoothingQuality = 'high';
      g.drawImage(image, 0, 0, size, size);
      return { c, g };
    };
    const { c, g } = await draw(colour, r.size);
    // A small wrapped copy, blurred, holds the stains.
    const n = 16;
    const small = (await draw(colour, n)).g.getImageData(0, 0, n, n).data;
    const soft = new Float32Array(n * n * 3);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let k = 0; k < 3; k++) {
      let sum = 0; let weight = 0;
      for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) {
        const w = Math.exp(-(i * i + j * j) / 3);
        sum += w * small[(((y + j + n) % n) * n + ((x + i + n) % n)) * 4 + k];
        weight += w;
      }
      soft[(y * n + x) * 3 + k] = sum / weight;
    }
    const at = (x: number, y: number, k: number) => {
      const [u, v] = [(x / r.size) * n - 0.5 + n, (y / r.size) * n - 0.5 + n];
      const [i, j] = [Math.floor(u), Math.floor(v)];
      const [fu, fv] = [u - i, v - j];
      const s = (a: number, b: number) => soft[((b % n) * n + (a % n)) * 3 + k];
      return (s(i, j) * (1 - fu) + s(i + 1, j) * fu) * (1 - fv) + (s(i, j + 1) * (1 - fu) + s(i + 1, j + 1) * fu) * fv;
    };
    const image = g.getImageData(0, 0, r.size, r.size);
    const d = image.data;
    for (let y = 0; y < r.size; y++) for (let x = 0; x < r.size; x++) {
      const i = (y * r.size + x) * 4;
      const v = [0, 1, 2].map((k) => d[i + k] / Math.max(1, at(x, y, k)));
      const grey = v[0] * 0.3 + v[1] * 0.59 + v[2] * 0.11;
      for (let k = 0; k < 3; k++) d[i + k] = 205 * Math.max(0, 1 + (grey + (v[k] - grey) * r.saturation - 1) * r.contrast);
    }
    g.putImageData(image, 0, 0);
    const bumps = await draw(relief, r.size);
    return [c.toDataURL('image/webp', 0.8), bumps.c.toDataURL('image/webp', 0.8)].map((u) => u.split(',')[1]);
  }, { colour, relief, r: recipe });
  const bytes = made.map((m) => Buffer.from(m, 'base64'));
  await writeFile(join(out, `${name}.webp`), bytes[0]);
  await writeFile(join(out, `${name}-relief.webp`), bytes[1]);
  console.log(name, ...bytes.map((b) => `${Math.round(b.length / 1024)} KB`));
}
await browser.close();
