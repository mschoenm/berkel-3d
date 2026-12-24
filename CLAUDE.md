# Berkel 3D

Browser app (TypeScript, Three.js, Vite) that models a neighbourhood
in Berkel en Rodenrijs accurately in 3D (200 m around a centre point). You can move around in it and change season and
weather. Hosted as static files on GitHub Pages.

Read `docs/plan.md` (scope, decisions, milestones) and `docs/data-sources.md`
(tested endpoints and their quirks) before starting work.

## Rules

- **Privacy.** Repository and site are public. Never add a person's name or link
  the centre point to a person or company, in the site, the data, page metadata,
  commit messages or PR texts. Never commit photos that show faces, licence
  plates or interiors.
- **Extensible area.** Centre and radius live in one config file. Enlarging the
  area must only take a config change and a data rebuild. No hard-coded extents.
- **Accuracy first.** Building shapes, heights, terrain, roads, water and trees
  come from measured data. Anything invented (windows, doors, brick
  colour) is generated in separate code and documented as such.
- **No Google Street View or Google Maps content**, not as texture, reference or
  input: their terms do not allow deriving a model from it.
- **Static hosting.** No server and no API keys. The site loads only files built
  from this repository; geodata is fetched at build time, not by visitors.
- Pages serves from a subpath: use relative URLs (`base: './'` in Vite).
- Check visual changes with a real screenshot (headless Chromium with software
  WebGL works), not only with a passing build.

## Deployment

`.github/workflows/pages.yml` publishes on every push to `main`. With a
`package.json` present it runs `npm ci && npm run build` and publishes `dist/`;
until then it publishes `site/`.
