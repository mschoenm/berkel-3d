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

The result is in `public/data/` and is committed. `src/shared/format.ts`
describes the files. Compared with AHN, half of the ground lies within 1 cm and
95 % within 5 cm.

## Viewer

`src/world/` draws the files. `src/player/` handles input and collisions, using
the same triangles that are drawn. A spot can be opened directly:
`?view=east,north,height,heading,pitch,walk` (metres from the centre, degrees;
leave out `walk` to fly).

## What is not measured

- `src/invented/`: windows and doors, wall colours, surface patterns, the shape
  and species of plants, the look of cars.
- Lamp posts: placed by the `LAMP` rule in `tools/objects.ts`.
- Which boundary has a fence and which a hedge is an estimate.
- `ASSUMED` in `tools/ground.ts`: thickness of bridge decks, free height in the
  underpass, how deep banks continue under water, rail profile.
- The plain land outside the square, and the sky.

## Checking

`npm test` walks through the committed model: against buildings, through the
underpass, over a footbridge. After a visual change also run `npm run build` and
`NODE_PATH=$(npm root -g) npm run screenshots -- <folder>`, and look at the
pictures.
