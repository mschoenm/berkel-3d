# How it works

## From sources to files

`npm run data` runs `tools/build-data.ts`:

1. `sources.ts` downloads 3DBAG, BGT and AHN for the square around the centre in
   `area.config.json`. Downloads are kept in `data/raw/` (not committed).
2. `bgt.ts` drops historic objects and turns BGT attributes into surface kinds.
3. `heights.ts` derives the heights:
   - ground: AHN terrain, with gaps under buildings and cars filled in;
   - ramps and the underpass: their own height layer below the ground;
   - bridges: a plane through the measured surface, joined to the road ends;
   - water: one level per connected water body.
4. `ground.ts` cuts every BGT polygon along a 1 m grid and lays it on those
   heights. Borders stay exactly where the BGT has them.
5. `buildings.ts` converts the 3DBAG LoD 2.2 shapes.
6. `objects.ts` finds what stands on the ground:
   - trees and bushes (`vegetation.ts`): the surface height minus the ground,
     without buildings. Tops give place and height, the cells around them the
     crown. The result matches the aerial photo well; trees against a building
     can be missed, and dense woods come out as somewhat fewer, larger trees;
   - garden fences and hedges: cadastral boundaries along which something
     stands. Green in the aerial photo means hedge;
   - cars: bays from the BGT in which something car-high stood;
   - railings, canopies, sheds, transformer huts and jetties from the BGT.
7. `photo.ts` takes roof colours and the greenness of gardens from the aerial
   photo. The photo itself is not published.

   `addresses.ts` adds facts from the address and road registers: number of
   homes, use, which side faces the street in the address, and which houses were
   built together (same street and year, close by). Street names and house
   numbers are not published.
   `slant.ts` and `walls.ts` measure wall colours. Aerial photos are corrected
   for the ground only, so buildings lean and one side shows. Fourteen photos
   from 2016 to 2026 lean different ways. Per photo and building the lean is
   found by moving the roof edges of the model until they fall on edges in the
   photo; then sunlit places on free walls give the colour, after setting white
   paint to white and taking off haze. Houses built together share the middle
   value. A wall is only some 3 to 25 pixels high in these photos: good for a colour,
   too coarse for windows.
   `roofDetail.ts` finds small dormers and chimneys, where the height data
   stands out above the roofs of 3DBAG.

8. `src/invented/facades.ts` generates windows, doors and roof trim: one front
   door per home (two at most) on the street side, and the same layout for houses built together. This happens
   here because it needs the neighbouring houses, also those in the next tile.
9. `tiles.ts` cuts everything into tiles of 100 m, buildings at the exact border.
10. `overlay.ts` makes one picture per tile from the 8 cm aerial photo:
    - road markings: thin bright shapes on asphalt and cycleways. Worn or shaded
      markings can be missed, and a bright object on a road can show up as paint;
    - kerbs: the BGT border between a road and what lies beside it;
    - roofs: the colour compared with the rest of that roof side, which shows
      solar panels, skylights and stains.

The result is in `public/data/` and is committed. `src/shared/format.ts`
describes the files. Compared with AHN, half of the ground lies within 1 cm and
95 % within 5 cm.

## Viewer

`src/world/` draws the files. `src/player/` handles input and collisions, using
the same triangles that are drawn. A spot can be opened directly:
`?view=east,north,height,heading,pitch,walk` (metres from the centre, degrees;
leave out `walk` to fly).

Without `?view=` a visit starts on foot at `start` in `area.config.json` (RD
coordinates and compass heading).

On touch screens the left stick moves and the right stick turns the view. They
rest in the lower corners and move under the thumb; a finger above them drags
the view. Upright screens get a taller field of view
(`fieldOfView` in `main.ts`), so the picture is not a narrow slit.

iPhones only allow full screen for videos (checked December 2026, WebKit
bug 206854). There the full screen button explains how to put the page on the
Home Screen, where `app.webmanifest` opens it without browser bars.

`world/world.ts` loads the tiles around the visitor (450 m, on touch screens
260 m) and drops them once they are well out of reach. `solids.ts` does the same
for what you can bump into.

To keep it smooth, tiles further away get simple plants and no grass blades, and
`quality.ts` lowers the resolution when frames take too long. Touch screens also
get coarser shadows.

## Seasons, weather and time

`src/weather/conditions.ts` turns season, weather, hour and wind into plain
numbers: light, sky colours, snow cover, share of leaves. The viewer moves its
current numbers towards them, so everything changes smoothly.

- `sun.ts`: the true position of the sun for the centre of the area, on one
  typical day per season, by Dutch clock time. At night the light is a moon at a
  fixed place.
- `surface.ts`: `weathered(material)` adds snow, wetness, puddles, lamp light and
  plant movement to any material. All materials share one set of values. Lamp
  light comes from one map seen from above instead of real light sources.
- `sky.ts`, `precipitation.ts`, `panel.ts`: sky and shadows, rain and snow around
  the visitor, and the controls.

An address can hold the settings:
`?season=winter&weather=snow&time=17.5&wind=0.4`.

## Photo textures

`public/textures/` holds CC0 photos from Poly Haven with their relief, prepared
by `node tools/textures.ts` (behind a proxy: `NODE_USE_ENV_PROXY=1`). They are
made neutral in colour, so that measured roof colours still show. Patterns
without a photo are drawn in `src/invented/textures.ts`.

## What is not measured

- `src/invented/`: windows and doors, roof trim, wall colours where
  no photo shows the wall, how strong measured wall colours are (`clearer`), surface patterns, the shape
  and species of plants, the look of cars.
- The exact shape of small dormers and chimneys: the height data has cells of
  50 cm. Place and height are measured.
- Lamp posts: placed by the `LAMP` rule in `tools/objects.ts`.
- Which boundary has a fence and which a hedge is an estimate.
- `ASSUMED` in `tools/ground.ts`: thickness of bridge decks, free height in the
  underpass, how deep banks continue under water, rail profile.
- The width and colour of kerbs, and the relief of roofs under the photo detail.
- Which surface gets which photo texture, and its scale.
- What the seasons and the weather do to surfaces and plants, and which rooms
  have a light on. The light of the sun follows its true position.
- The plain land outside the square, and the sky.

## Checking

`npm test` walks through the committed model: against buildings, through the
underpass, over a footbridge. After a visual change also run `npm run build` and
`NODE_PATH=$(npm root -g) npm run screenshots -- <folder>`, and look at the
pictures.
