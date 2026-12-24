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

The result is in `public/data/` and is committed. `src/shared/format.ts`
describes the files. Compared with AHN, half of the ground lies within 1 cm and
95 % within 5 cm.

## Viewer

`src/world/` draws the files. `src/player/` handles input and collisions, using
the same triangles that are drawn. A spot can be opened directly:
`?view=east,north,height,heading,pitch,walk` (metres from the centre, degrees;
leave out `walk` to fly).

## What is not measured

- `src/invented/`: all colours and surface patterns, including walls and roofs.
- `ASSUMED` in `tools/ground.ts`: thickness of bridge decks, free height in the
  underpass, how deep banks continue under water, rail profile.
- The plain land outside the square, and the sky.

## Checking

`npm test` walks through the committed model: against buildings, through the
underpass, over a footbridge. After a visual change also run `npm run build` and
`NODE_PATH=$(npm root -g) npm run screenshots -- <folder>`, and look at the
pictures.
