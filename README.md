<img src="assets/icon.svg" width="64" height="64" alt="">

# AggieGuessr

A solo, desktop-first web game about locating the starting viewpoint of a photo or a short 360° walk on the UC Davis campus.

**Status · Runnable starter.** The welcome screen is in place. Gameplay is planned. The [Campus Compass layout](docs/concepts/campus-compass.png), expandable map and two-minute rounds are selected. Real media and map alignment still need confirmation.

- [Game brief and desktop interactions](docs/game-brief.md)
- [Architecture, decisions, setup and build milestones](docs/technical-scope.md)
- [Photo and 360° capture guide](docs/campus-content.md)

**Game flow** · Homepage → Start game → timed guess → distance and points → Next round → final breakdown after five rounds → Play again.

Start with one real photo and play the entire flow with a one-round development fixture. Then prove movement on a single three-position walk before collecting the rest of the campus set. Keep these records current as each milestone lands.

## Local setup

Use Node 24.19.0 and npm. With nvm installed, run these commands in the project root.

```sh
nvm install
npm ci
npm run dev
```

Open the local URL Vite prints. No credentials, Google API key or database are required.

- `npm run check` runs TypeScript and Oxlint.
- `npm run build` produces the static app in `dist/`.
- `npm run preview` serves the last production build locally.
- Vitest and Playwright are installed for future tests. No test cases exist yet.

## Layout

- `src/screens/` holds the welcome screen and future round and results views.
- `src/game/`, `src/map/` and `src/scenes/` separate game rules, Leaflet and photo or panorama rendering.
- `content/` holds reviewed source records. Keep private originals in the ignored `content/originals/` folder.
- `public/map/` and `public/media/` ship directly to browsers. Only use cleared assets.
- `scripts/` is for content tooling and `e2e/` is for Playwright.
