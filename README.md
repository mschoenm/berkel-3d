# Berkel 3D

A walkable 3D model of a neighbourhood in Berkel en Rodenrijs, the Netherlands, built from
Dutch open geodata. It runs in the browser, with changing seasons and weather.

**Status:** terrain, ground surfaces, water, bridges, the underpass and all buildings with
their real roof shapes are in, with trees, hedges, fences, road markings and generated
facades. You can walk and fly through them, and choose the season, weather and time.

See [docs/plan.md](docs/plan.md) for the plan and
[docs/data-sources.md](docs/data-sources.md) for the data.

Every push to `main` is published with GitHub Pages.

## Commands

Needs Node 22.18 or newer.

```
npm ci
npm run dev        # viewer on this machine
npm test           # pipeline and collision tests
npm run build      # site in dist/
npm run data       # rebuild public/data from the sources (--refresh downloads again)
```

To move or enlarge the area, change `area.config.json` and run `npm run data`.
How it works: [docs/architecture.md](docs/architecture.md).

## Data credits

- 3DBAG, by tudelft3d and 3DGI (CC BY 4.0)
- BGT and AHN, via PDOK (CC0)
- Aerial photo, Beeldmateriaal via PDOK (CC BY 4.0)
- Cadastral map, Kadaster via PDOK (CC BY 4.0)
- OpenStreetMap contributors (ODbL), where used
- Surface textures, Poly Haven (CC0)
