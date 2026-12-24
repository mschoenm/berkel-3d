# Plan

## Decided by the owner

- Model the 200 m around the centre accurately in 3D; may be extended later.
- You can move around in it, and play with seasons and weather.
- Runs in the browser, hosted on GitHub Pages.
- Development happens in Claude cloud sessions.

## Assumed (change if the owner says otherwise)

- TypeScript, Three.js, Vite.
- Realistic look rather than a stylised scale model.
- Facades are generated from building year, height and type. The owner's own
  photos may refine specific houses later.

## Milestones

1. **Data pipeline.** (built) One command fetches the sources for the configured centre
   and radius and writes compact files for the viewer. Generated files are
   committed so the site builds without the geodata services. Tests cover
   paging, dropping historic features, and coordinate conversion.
2. **Base model.** (built) Terrain, ground surfaces, water, railway and buildings with
   real roof shapes. Fly and walk controls, collision with buildings, and touch
   controls for phones. There is no railway within 200 m: the nearest track is
   about 750 m away. The pipeline draws tracks once the area reaches them.
3. **Street detail.** (built) Generated facades, roofs, trees at the spot and height
   derived from the height data, hedges, fences, lamp posts, parked cars, bridges and quays.
4. **Seasons and weather.** (built) Leaf and grass colours, bare trees, snow cover; sun,
   cloud, rain, snow, fog, wind; time of day with the true sun position for the
   location and date, lamps lit at night.
5. **Performance.** (built) Simple plants further away, a resolution that adapts to
   the machine, and a lighter version on touch screens. Frame rate on a real laptop
   and phone still has to be checked.
6. **Growing the area.** (built) The model is split into tiles of 100 m that load
   around the visitor. Tried with a radius of 500 m; the published area stays 200 m.
