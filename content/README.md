# Campus Content Authoring Guide

This directory stores versioned catalogs validated at build time before any round reaches the game.

- `catalog.fixture.json`: development fixture (`profile: "fixture"`), requires ≥1 playable round.
- `catalog.release.json`: production release catalog (`profile: "release"`), requires ≥8 distinct photo rounds and ≥2 navigable walk rounds.

Public media files live under `public/media/<profile>/` and are referenced with `/media/...` URLs. Keep raw originals, GPS/EXIF backups, and private permissions out of the repository.

## Adding a photo round

1. Place the optimized image under `public/media/<profile>/` using an **opaque filename** (e.g. `round-02.jpg`, never the answer name). Target ≤600 KB per still (hard limit 2 MB).
2. Strip EXIF/GPS/XMP metadata before committing (see below).
3. Add an asset record under `catalog.assets` with:
   - `id` matching its object key
   - `kind`: `"photo"` (or `"cover"` for `homepageCoverAssetId`, which must never be reused by a round)
   - exact pixel `width` and `height`
   - spoiler-free `alt` text describing what is visible without naming the location
   - complete `credit` (`sourceUrl`, `creator`, `license`, optional `licenseUrl`, `edits`, `verifiedAt`)
4. Add a `{ "kind": "photo", ... }` entry to `catalog.rounds` with a unique `id`, human-readable reveal `label`, optional `revealNote`, `assetId`, and verified camera coordinate `{ lat, lng }`.

## Adding a 3-node walk round

Record three stops `A — B — C` along a public path with the start node in the middle (`B`) so players have two choices:

1. Export three **full 360 × 180° equirectangular** spheres with **2:1 aspect ratio** (tolerance ±2%, e.g. `4096 × 2048`). Target ≤3 MB per sphere (hard limit 8 MB). Do not stretch partial phone panoramas.
2. Export one separate flat fallback photo (`kind: "photo"`) from the starting position `B` facing `initialYaw`. It must NOT reuse any node's `sphereAssetId`.
3. Add the four assets (3 `"sphere"` + 1 `"photo"`) to `catalog.assets` with complete credits and spoiler-free `alt` text.
4. Add a `{ "kind": "walk", ... }` entry to `catalog.rounds`:
   - `startNodeId`: `"node-b"` (the camera target is resolved from this node automatically — never duplicate it)
   - `initialYaw`, `initialPitch`, and `fallbackAssetId`
   - `nodes`: at least 2 nodes with unique `id`, `sphereAssetId`, verified `camera`, and directed `links` (`targetNodeId`, `yaw`, `pitch`, `arrivalYaw`, neutral accessible `label`)
   - Link rules enforced by the validator: no dangling targets, no self links, every node reachable from `startNodeId`, every link has a return path back to `startNodeId`, and every directed link has a reverse link back to its origin.

## Stripping EXIF/GPS metadata

Verify and remove metadata from public copies before committing:

```sh
# Using exiftool (recommended)
exiftool -all= -overwrite_original public/media/fixture/round-02.jpg

# Verify no GPS or EXIF tags remain
exiftool -G -a public/media/fixture/round-02.jpg | grep -iE 'gps|exif|comment'
```

If `exiftool` is unavailable, inspect output with `file public/media/<profile>/<file>.jpg` and strip `APP1` (EXIF/XMP), `APP13` (IPTC), and `COM` JPEG segments before committing.

## Verifying coordinates

- Catalog points always use **WGS84 `{ lat, lng }`** (latitude first, ~`38.53` for UC Davis; longitude second, ~`-121.75` for UC Davis). GeoJSON uses `[lng, lat]` — convert only at import boundaries.
- Record where the **camera stood**, not the centroid of the building being photographed.
- Every camera point must sit strictly inside `catalog.bounds`.
- Distinct rounds must be separated by at least 1 meter.

## Validating

```sh
npm run check:content:fixture
npm run check:content:release
```

Note: fixture files may trigger non-fatal warnings (for example, `mrak-lake-spafford.jpg` in the M1 fixture). Release validation treats spoiler-leaking filenames and alt text as errors.
