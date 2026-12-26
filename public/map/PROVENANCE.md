# UC Davis Vector Basemap Provenance

- **File:** `public/map/uc-davis.geojson`
- **Source:** OpenStreetMap via Overpass API (`https://overpass-api.de/api/interpreter`, `overpass-rust v.0.3.7`)
- **OSM Snapshot Timestamp (`timestamp_osm_base`):** `2026-12-26T11:22:36Z`
- **License:** Open Database License (ODbL) — © OpenStreetMap contributors (`https://www.openstreetmap.org/copyright`)
- **Runtime Tile Calls:** None. Bundled as a static local GeoJSON asset and rendered client-side with Leaflet Canvas.
- **Coordinate System:** WGS84 (`[lng, lat]` order per RFC 7946 GeoJSON specification), rounded to 5 decimal places (~1.1 m precision).
- **Clipped Bounds (`UC_DAVIS_DEFAULT_BOUNDS`):**
  - South: `38.526`
  - West: `-121.772`
  - North: `38.548`
  - East: `-121.734`

## Feature Summary

- **Total features:** 2,818 (0 out-of-bounds coordinates)
- **File size:** ~937.4 KB raw / ~118.2 KB gzipped
- **By layer:**
  - `park`: 178 polygons (parks, gardens, quads, lawns, athletic fields, plazas)
  - `water`: 7 polygons (Lake Spafford, Arboretum Waterway basins/ponds)
  - `waterway`: 12 linestrings (Putah Creek and channels)
  - `road`: 935 linestrings (highways, major/secondary roads, residential streets, bike paths/cycleways, named pedestrian/service ways)
  - `building`: 1,613 polygons (campus halls, libraries, garages, dining/support buildings; multipolygon relations stitched and inner courtyards preserved)
  - `landmark`: 73 points (named libraries, theatres, museums, parks, cafes, restaurants)
- **Label priority tiers:**
  - Tier 1 (`zoom <= 14`): 300 features (35 unique major roads and primary landmarks)
  - Tier 2 (`zoom 15–16`): 147 features (local campus streets/bikeways and principal halls)
  - Tier 3 (`zoom >= 17`): 552 features (individual buildings, dining spots, minor paths)

## Overpass QL Query

```overpassql
[out:json][timeout:45];
(
  way["natural"="water"](38.526,-121.772,38.548,-121.734);
  relation["natural"="water"](38.526,-121.772,38.548,-121.734);
  way["waterway"~"^(stream|river|canal)$"](38.526,-121.772,38.548,-121.734);
  way["leisure"~"^(park|garden|pitch|common|stadium|sports_centre)$"](38.526,-121.772,38.548,-121.734);
  relation["leisure"~"^(park|garden|common)$"](38.526,-121.772,38.548,-121.734);
  way["landuse"~"^(grass|meadow|recreation_ground|forest|village_green)$"](38.526,-121.772,38.548,-121.734);
  way["building"](38.526,-121.772,38.548,-121.734);
  relation["building"]["name"](38.526,-121.772,38.548,-121.734);
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|pedestrian|cycleway|living_street)$"](38.526,-121.772,38.548,-121.734);
  way["highway"~"^(footway|path|service)$"]["name"](38.526,-121.772,38.548,-121.734);
  node["name"]["amenity"~"^(library|university|restaurant|cafe|theatre|arts_centre|community_centre|student_centre)$"](38.526,-121.772,38.548,-121.734);
  node["name"]["tourism"~"^(attraction|museum)$"](38.526,-121.772,38.548,-121.734);
  node["name"]["leisure"~"^(park|garden|stadium|sports_centre)$"](38.526,-121.772,38.548,-121.734);
);
out geom;
```

## Post-Processing

1. Assembled OSM multipolygon relations (`outer` and `inner` rings) from member geometries.
2. Clipped all polygons using Sutherland–Hodgman clipping and all linestrings using Liang–Barsky segment clipping strictly to `UC_DAVIS_DEFAULT_BOUNDS`.
3. Filtered out point features outside bounds and degenerate zero-area rings.
4. Rounded coordinates to 5 decimal places and deduplicated consecutive identical vertices.
5. Mapped OSM tags to simplified `layer`, `kind`, `name`, and `tier` (`1 | 2 | 3`) properties, dropping extraneous tags.
6. Sorted features in painter's order (`park` -> `water` -> `waterway` -> `road` -> `building` -> `landmark`).
