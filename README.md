# AggieGuessr

A solo, desktop-first web game about locating the starting viewpoint of a photo or a short 360° walk on the UC Davis campus.

**Playable locally.** The fixture samples five of seven campus photos for timed rounds. It includes the expandable map, distance reveals, round review and replay. The production catalog is still pending.

- [Game brief and desktop interactions](docs/game-brief.md)
- [Architecture, decisions, setup and build milestones](docs/technical-scope.md)
- [Photo and 360° capture guide](docs/campus-content.md)

**Game flow** · Homepage → Start game → timed guess → distance and points → Next round → final breakdown after five rounds → Play again.

## Local setup

Use Node 24.19.0 and npm. With nvm installed, run these commands in the project root.

```sh
nvm install
npm ci
npm run dev
```

Open the local URL Vite prints. No credentials, Google API key or database are required.

## Verify the photo game

Use an available port 4173 for Playwright. The tests cover a deterministic single-round catalog and the five-round game.

```sh
npm run check
npm test
npm run build:fixture
CI=1 BUILD_PROFILE=fixture npm run test:e2e
```

Use `npm run preview:fixture` for manual testing of the local build.

## Before public release

- Assemble `content/catalog.release.json` and reviewed assets under `public/media/release/`. Current release rules require at least eight photo rounds and two navigable 360° walks. Each game draws four photos and one walk. A photo-only launch needs a deliberate change to the validator, sampler, tests and help text.
- Verify camera positions in person or against source evidence, check credits and permissions, and validate metadata and spoiler-free filenames using the [content guide](content/README.md).
- Run `npm run build` and `npm run preview`. Verify real panorama navigation, photo fallback, timer and recap on the intended devices. The fixture tests use a simulated walk fallback.
- On a staging host, check cold loads and repeat visits. Enable gzip or Brotli for GeoJSON, JavaScript and CSS. Revalidate the unversioned map and photo URLs when content changes. Map zooming and panning run locally after the map loads.

## Layout

- `src/screens/` holds the welcome screen, game controls and results views.
- `src/game/`, `src/map/` and `src/scenes/` separate game rules, Leaflet and photo or panorama rendering.
- `content/` holds reviewed source records. Keep private originals in the ignored `content/originals/` folder.
- `public/map/` and `public/media/` ship directly to browsers. Only use cleared assets.
- `scripts/` is for content tooling and `e2e/` is for Playwright.
