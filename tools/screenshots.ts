/**
 * Takes screenshots of the built site in headless Chromium.
 *
 *   npm run build && npm run screenshots -- <output folder> [name=view ...]
 *
 * A view is the value of `?view=`, or a full query such as
 * `view=0,0,40,0,-20&season=winter&weather=snow&time=17`.
 *
 * Needs Playwright with a browser on the machine; it is not a dependency.
 */
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { preview } from 'vite';

const VIEWS: Record<string, string> = {
  start: '',
  overview: '20,-144,62,-7,-24',
  north: '0,170,45,170,-22',
  roundabout: '60,-40,14,30,-18',
  canal: '100,30,0,45,-5,walk',
  street: '-70,-90,0,20,0,walk',
  underpass: '-68,3,-3,20,-3,walk',
  down: '0,0,300,0,-89',
};

const [out = 'screenshots', ...custom] = process.argv.slice(2);
const views: Record<string, string> = custom.length ? Object.fromEntries(custom.map((c) => c.split(/=(.*)/s).slice(0, 2))) : VIEWS;
const { chromium } = createRequire(import.meta.url)('playwright');
const server = await preview({ root: resolve(import.meta.dirname, '..'), preview: { port: 0 }, logLevel: 'warn' });
const base = server.resolvedUrls!.local[0];
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = false;
try {
  for (const [name, view] of Object.entries(views)) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('console', (m: any) => { if (m.type() === 'error') { failed = true; console.error(name, m.text()); } });
    page.on('pageerror', (e: Error) => { failed = true; console.error(name, e.message); });
    await page.goto(`${base}${view.includes('=') ? `?${view}` : view ? `?view=${view}` : ''}`);
    await page.waitForSelector('body[data-ready]', { timeout: 60_000 });
    await page.screenshot({ path: join(out, `${name}.png`) });
    console.log(name, await page.evaluate(() => document.body.dataset.place));
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
