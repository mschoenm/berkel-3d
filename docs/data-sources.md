# Data sources

All tested on 2026-12-24 for the starting area. Coordinates are EPSG:28992
(RD New, metres) with heights in NAP, so 1 unit = 1 metre.

Centre: `92133, 445167`. Radius: 200 m.
Bounding box: `91933,444967,92333,445367`.

| What | Source | Found in the bounding box |
| --- | --- | --- |
| Buildings with roof shapes (LoD 2.2) | 3DBAG API | 392 |
| Roads, pavements, parking (`wegdeel`) | BGT | 320 surfaces |
| Verges (`ondersteunendwegdeel`) | BGT | 60 |
| Planted areas (`begroeidterreindeel`) | BGT | 184 |
| Yards and paving (`onbegroeidterreindeel`) | BGT | 62 |
| Water (`waterdeel`) | BGT | 17 |
| Bridges (`overbruggingsdeel`) | BGT | 13 |
| Bank protection, quays, fences (`scheiding_lijn`) | BGT | 54 |
| Canopies, transformer huts (`overigbouwwerk`) | BGT | 9 |
| Jetty and culvert (`kunstwerkdeel_vlak`) | BGT | 2 |
| Hedges (`vegetatieobject_vlak`) | BGT | 2 |
| Terrain and surface height, 0.5 m grid | AHN | full coverage |
| Aerial photo | PDOK | full coverage |

## Not available here: trees and lamp posts

The BGT has **no current** trees (`vegetatieobject_punt`), posts (`paal`) or
street furniture (`straatmeubilair`) in this area, only expired ones.

- **Trees:** derive them from AHN. Surface minus terrain, with buildings masked
  out, gives the canopy; local maxima give position, height and crown size.
  Checked against the aerial photo: this works well.
- **Lamp posts:** not measured. Place them along roads by rule and document them
  as generated. OpenStreetMap may have some; Overpass gave errors on every try.

## 3DBAG

`https://api.3dbag.nl/collections/pand/items?bbox=<bbox>&limit=100`

- Redirects to a versioned address; follow redirects.
- Returns CityJSON features. Follow `links[rel=next]` for more pages.
- Useful attributes: `oorspronkelijkbouwjaar` (building year), `b3_dak_type`
  (roof type), `b3_h_maaiveld` (ground height), `b3_h_dak_max`, `b3_bouwlagen`.
- Building years are mixed: 133 from 1994, 103 from 1985, 37 from 2019, and ten
  from 1936. Roofs: 242 slanted, 143 flat, 7 with several flat levels. The area
  also has large commercial halls, not only houses.

## BGT

`https://api.pdok.nl/lv/bgt/ogc/v1/collections/<name>/items?f=json&limit=1000&bbox=<bbox>&bbox-crs=<rd>&crs=<rd>`
with `<rd>` = `http://www.opengis.net/def/crs/EPSG/0/28992`

- **Contains history.** Keep only features where `eind_registratie` is null;
  otherwise more than half of what you draw no longer exists.
- Maximum 1000 per page; follow `links[rel=next]`.
- Surface material is in `fysiek_voorkomen`, road use in `functie`.

- The surfaces at `relatieve_hoogteligging` 0 cover the ground completely and
  without overlap. Bridges are at 1, the underpass at -1.
- The strip of wall above a tunnel mouth lies between the ramp and the tunnel,
  so those two polygons do not touch.
- Railway tracks are in `spoor`; there are none in the starting area.

## AHN

`https://service.pdok.nl/rws/ahn/wcs/v1_0?service=WCS&version=2.0.1&request=GetCoverage&CoverageId=dtm_05m&format=image/tiff&subset=x(91933,92333)&subset=y(444967,445367)`

- `dtm_05m` is bare ground, `dsm_05m` includes buildings and trees.
- Float32 GeoTIFF, deflate, 800 x 800 cells. Expect no-data cells: under
  buildings and on water in the terrain model.
- The big pond in the north-west was enlarged after the height survey: AHN still
  has land where the BGT and the aerial photo show water. The BGT decides where
  water is; AHN only gives its level.
- Water levels found: about -2.2 m NAP in the canals and -4.7 to -5.9 m in the
  polder ditches and ponds.

## Aerial photo

`https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0` (WMS 1.3.0), layer
`Actueel_orthoHR`, `crs=EPSG:28992`. Good for sampling roof and ground colours.

The photo has 8 cm pixels. The model asks for one picture of 1024 pixels per
100 m tile for road markings and roof detail; one coarse picture of the whole
area gives the colours. Tall buildings lean a little, so roofs can be off by some
decimetres.

Older years are layers of the same service: `2021_orthoHR` to `2026_orthoHR`
(8 cm) and `2016_ortho25` to `2025_ortho25` (25 cm). Roofs lean up to 0.4 m per
metre of height, in another direction per flight. `2026_quickortho25` was empty
here. No open oblique photos were found.

The service only delivers JPEG, at most 2500 pixels a side. CC BY 4.0.

## Addresses and streets

`https://api.pdok.nl/kadaster/bag/ogc/v2/collections/verblijfsobject/items` and
`.../pand/items`, same parameters as the BGT. An address links to buildings by
the feature `id` in `pand.href`, not by its BAG number. The point of an address
lies somewhere in the building, not at the door.

`https://api.pdok.nl/rws/nationaal-wegenbestand-wegen/ogc/v1/collections/wegvakken/items`
has the lines of streets. `bag_orl` is the street number that addresses use.

## Cadastral map

`https://api.pdok.nl/kadaster/brk-kadastrale-kaart/ogc/v1/collections/kadastralegrens/items`,
same parameters as the BGT. Boundary lines between plots. CC BY 4.0. Contains no
owners. Used to place garden fences and hedges.

## OpenStreetMap

Overpass API. Fallback for details missing above; answers can be slow or empty,
so retry. ODbL applies if it is used.

## Access from Claude cloud sessions

These hosts are not on the default network allowlist of a cloud environment.
Add them under "Allowed domains" of the environment the project uses:

```
api.pdok.nl
service.pdok.nl
api.3dbag.nl
archive.3dbag.nl
overpass-api.de
```

If they are blocked, say so and ask the owner to add them. Do not replace
measured data with invented data.
