# AggieGuessr · technical scope

Planning draft · 26 December 2026 · React and Vite starter installed

## Product boundary

Give someone familiar with UC Davis a short solo challenge they can open in a desktop browser between classes. A visiting student should also learn the name and position of an unfamiliar spot from the reveal. Every playable location belongs to the Davis campus. A restaurant entrance, hall, road crossing, bike path and unmarked stretch of the Arboretum are all valid subjects.

Use one public route with distinct home, game, reveal and final results screens. Each new tab or refresh opens the homepage with no active run. No sign-in, cookies for gameplay, saved runs, account database, PvP, leaderboard, daily schedule, location permission, tracking, submission form or admin UI. Phone interaction design is a later pass on the same web app. No native app or second codebase.

The existing checkout at `3a77ba7` provides the project name and an icon. There is no app, content library, package manifest, test harness, deployment configuration or Git remote to integrate with.

## Binding decisions

The player wants **both still photos and navigable 360° scenes**. Both use the same map, original-camera answer, submission and reveal. The [game brief](game-brief.md) defines the proposed defaults. The [capture guide](campus-content.md) describes how to create a route and what to do if imagery is unavailable.

| Round format | First working slice | Content dependency | Tradeoff |
| --- | --- | --- | --- |
| Still photograph and map pin | One real image, editable pin, distance reveal | Verified camera coordinate and map | Works for unnamed spots. The prompt must distinguish the camera from the subject. |
| Panorama and map pin | One rotatable scene, editable pin, distance reveal | Licensed panorama, viewer, camera coordinate and map | More context to explore. Coverage of pedestrian paths has to be established before committing. |
| Still photograph and name choice | One image, plausible alternatives, named reveal | Verified labels and distractors | Fastest UI. An unnamed path needs an artificial label and a recognisable building can have multiple names. |

Combine the first two rows. Drop the third. Build the still loop first and add a panorama viewer only where the catalog calls for one. No mode selector or parallel scoring paths.

## Technical baseline

- Use a static Vite application with React, strict TypeScript and plain CSS. Use npm with a committed lockfile. The planning machine has Node 24.19.0. Pin the chosen Node 24 patch when scaffolding and use the same one in CI.
- Build-time content validation reads a versioned local catalog and checks its referenced media. Ship a generated public catalog plus compressed assets from the same release. No runtime CMS, server functions, database, geocoder, API credentials or per-player writes. A browser user can inspect answers. That is acceptable for casual solo play.
- Keep one owner of game state. The app chooses the round order once per run, outside render and outside the [pure reducer](https://react.dev/reference/react/useReducer). Render the challenge, submitted result and recap from the same in-memory record. Only the current round can accept input. A stale load event or a double click must never advance two rounds.
- Publish the [Vite build output](https://vite.dev/guide/static-deploy.html) as one static release. Use a short cache lifetime for the entry document and content hashes for immutable assets. Retain the last good release so a broken catalog and its media can be rolled back together. Hosting and publication are separate from planning.

## Source investigation

These are candidate inputs, not approved rounds. Verify the actual image and viewpoint before using either. No media has been imported.

| Candidate | Evidence | Check before use |
| --- | --- | --- |
| [Mrak Hall across Lake Spafford](https://commons.wikimedia.org/wiki/File:Mrak_Hall_(UC_Davis)_Across_Lake_Spafford.jpg) | KMashian, April 2025, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Source reports camera at 38.537628, −121.747589 facing 156°. | Excellent ambiguity check. The building and the camera are on different sides of the water. Verify the bank, direction and path against the map. |
| [Water tower and solar panels](https://commons.wikimedia.org/wiki/File:UC_Davis_-_University_of_California,_Davis_(25707342720).jpg) | Tony Webster, March 2016, [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/). Source reports 38.531622, −121.749856. | Check for changes since 2016 and verify campus coverage. Retain attribution and share-alike terms for adaptations. |

Use the [UC Davis GIS site](https://campustomorrow.ucdavis.edu/gis) and [campus map](https://campusmap.ucdavis.edu/) for human cross-checks. A publicly viewable campus map does not establish redistribution rights to its imagery. Prefer original campus photography or explicitly reusable, credited files. Keep the original source URL, creator, license link, edits and verification date with each entry. Keep unpublished originals and private permission records out of the public build.

Use [Leaflet](https://leafletjs.com/reference.html#latlng-distanceto) for geographic distances in meters and GeoJSON overlays. A clipped, locally served [OpenStreetMap data extract](https://www.openstreetmap.org/copyright) can show paths, buildings, water, roads and lawns without a tile API. Keep its attribution visible, distribute the derived data separately with its ODbL notice and source, and follow the [attribution guidance](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines). Do not download a tile pyramid from the [public tile service](https://operations.osmfoundation.org/policies/tiles/).

## Architecture

```text
Reviewed content + map extract → validator → public catalog and static media
                                               ↓
                                  App / in-memory game state
                                   ↙          ↓           ↘
                            Scene viewer   Campus map   Result / recap
                            step, reset    place pin    next, replay
                                   ↘          ↓           ↙
                                    guarded game actions
```

| Proposed module | Owns | Boundary |
| --- | --- | --- |
| `src/game.ts` | Draw order, legal transitions, scoring, recap | No browser calls or media loading. Accept shuffled IDs and a distance function. |
| `src/App.tsx` | Boot, loading, progress, keyboard focus and result presentation | Dispatch actions. Derive totals from results. Keep one page at `/`. |
| `src/CampusMap.tsx` | One Leaflet instance, viewport, editable guess and locked comparison | Emit only valid geographic pins. Never receive the answer before reveal. |
| `src/Scene.tsx` | Flat image zoom, fallback, reset, loading states | Load the panorama adapter on demand. Scene changes cannot modify the target. |
| `src/Walk.tsx` | One [Pannellum tour](https://pannellum.org/documentation/examples/tour/) with authored links | Translate viewer events to navigation status. Remove handlers and [destroy](https://pannellum.org/documentation/api/) the viewer when leaving. |
| `content/`, `scripts/validate-content.ts` | Authoring records, media, map provenance and build checks | Emit only reviewed assets. Use a discriminated schema shared with the app, e.g. Zod, to avoid duplicate types. |

**Decision.** Client-side catalog and scoring fit anonymous play. A server issuing round IDs and scoring submissions would hide answers better at the cost of a service, storage and retry handling. Reconsider only if competitive integrity becomes a requirement. For movement, use [Pannellum scene links](https://pannellum.org/documentation/reference/) instead of a bespoke WebGL engine. The [Photo Sphere Viewer tour plugin](https://photo-sphere-viewer.js.org/plugins/virtual-tour.html) is an alternative if manual arrow placement becomes a content bottleneck. Do not include both.

## Catalog and state contracts

| Record | Required fields and invariants |
| --- | --- |
| Catalog | Schema version, map revision, playable bounds, published rounds and asset registry. Fail build on unknown versions or missing files. |
| Point | Named finite `lat` and `lng` in WGS84 degrees. GeoJSON arrays alone use longitude first. Convert only at the import boundary. |
| Asset | Opaque ID, URL, kind, dimensions, accessible description and credit including source, creator, license and edits. Keep internal review notes private. |
| Photo round | Unique ID, reveal label, photo asset, verified camera point. |
| Walk round | Unique ID, reveal label, fixed start node ID, initial yaw/pitch, flat fallback from that start and nodes. Resolve the target from the start node once. Never duplicate its coordinates in the authored round. |
| Node | Unique local ID, sphere asset, camera point and links. Each link names a destination, yaw, pitch, arrival yaw and neutral accessible label. |
| Run | Ordered round IDs, current index, phase, optional guess and accepted results. Each result stores round ID, initial point, submission reason, nullable submitted point and meters, and points. An unpinned timeout has no distance. |
| Viewer | Current and pending node IDs, request generation and look direction. Discard on round exit. No score, mutable target or map state. |

Reject duplicate starts, invalid points, missing credits, unknown or self links, unreachable nodes and links without a return path. Require a distinct fallback and a real navigable route for each published walk. A single sphere can be previewed during development. Validate full-sphere aspect ratio, sensible angles and file existence. Reject missing map attribution, empty layers or starts outside the playable extent. Human review still needs to catch mislabeled paths and plausible but wrong coordinates.

## Map preparation

1. Select a contiguous campus play area covering the reviewed starts and routes. Use the official campus map to check membership. Define a padded rectangular play extent in geographic coordinates, independent of screen pixels. The rectangle is a viewing and guessing aid. Only reviewed on-campus points can be answers.
2. Clip a licensed raw OSM extract in QGIS to that extent, retain essential geometry, simplify at a tolerance below the scoring radius, export WGS84 GeoJSON and record source date, settings, license and boundaries. Preserve fine paths and corners. Inspect against known landmarks at both zoom extremes. Do not ship the full regional file.
3. Draw local layers in Leaflet with the Canvas renderer, subdued fills and a zoom-dependent label layer for roads, buildings, landmarks and dining. Fit the same initial bounds every round. Restrict panning, reject pins outside the extent with feedback and retain the previous valid pin. Recalculate size on layout changes. Never center the initial view on the correct answer.
4. At submission calculate `round(guess.distanceTo(start))` using geographic LatLng objects. Render both labels and a connecting line, cap reveal zoom and use a combined marker at coincident positions. A known-point fixture should catch swapped coordinates and pixel-based scoring.

## Campus Compass controls and clock

- Keep one mounted Leaflet map. Toggle a viewport-filling CSS layer, call invalidateSize after layout settles, preserve the geographic center and zoom, and restore focus on collapse. Keep attribution, timer and submit reachable in either layout. Size the compact map to avoid obscuring the central clue.
- Retain named features during export. Use road midpoints and building interior points for label anchors. Start with major roads and landmarks at zoom 14 and below, local streets and principal halls at 15–16, then individual buildings, restaurants and paths at 17+. Tune against actual campus density. Recompute visible labels after pan, zoom and resize, using priority and collision checks. Labels must pass pointer events through to the map.
- Store a fixed deadline 120,000 ms after the first playable frame. Render remaining seconds rounded up from the deadline. Check expiry on every input and visibility change, including when returning from a throttled tab. A round-scoped expiry action wins at or after the deadline. It scores the latest valid pin even during navigation, or records zero with no invented pin or distance. Cancel outstanding transitions on reveal. A retry never grants a fresh timer. Only an initial load blocks clock start.
- Verify 2:00 start after loading, 0:01 boundary, timeout with and without a pin, simultaneous submit and expiry, backgrounding, reset during loading, and expanded map state across reveal. Check that close and reopen preserve pin and zoom and that labels remain legible without blocking clicks.

## State transitions and failure handling

| State | Accepted event | Outcome |
| --- | --- | --- |
| Home | Start game | Create one run, draw the order once and enter loading. Ignore repeated starts. No clock runs on the homepage. |
| Loading | Current map and initial scene ready | Enter guessing with no pin. Ignore stale events from another run or round. |
| Guessing | Place or replace pin | Only the latest valid pin counts. Keep controls active while exploring. |
| Guessing | Step or reset | Load only an authored neighbor or the fixed start. Block overlapping steps. Preserve the pin and prior view until success. |
| Guessing | Submit with pin, map and scene ready | Compute once against the original point, append a result and lock interactions. Suppress duplicate clicks and keyboard repeats. |
| Revealed | Next round or See results | Wait for the player. Rounds 1–4 load a clean map on Next round. The last reveal opens the final breakdown on See results. |
| Recap | Replay | Generate a new order and run ID. Clear results, viewer and pin. Enter first-round loading directly. |
| Recoverable error | Retry | Reload the failed resource for the same round. Never deduct points or consume a round. |

- If panorama rendering fails, load the starting still, hide walk controls and say “360° unavailable. You can still guess from this photo.” Keep the same answer. If a step fails, restore the last valid view and offer retry or reset. If that also fails, show the fallback.
- If the map, required still or catalog fails, disable submission and surface retry. An unavailable required asset must never look like a blank clue. Give long loads an error path after a proposed 12 seconds. Ignore responses superseded by reset, retry or a new round.
- Keep viewer yaw changes local to the renderer. Do not rerender the map for each frame. Prefer loading one scene at a time. A 4096 × 2048 RGBA buffer alone takes 32 MiB before extra GPU copies. Release textures on unmount and check repeated runs for retained canvases.
- Proposed transfer budgets, unmeasured: ≤500 KB compressed initial JS, ≤1 MB compressed map, ≤600 KB per still and ≤3 MB per sphere. Measure a production build on a throttled laptop. If panoramas stall, reduce export size or use Pannellum multiresolution tiles before adding prefetching.

## Implementation tasks and exit criteria

Keep each milestone independently reviewable. Begin field capture alongside M1. Avoid parallel edits to the game state until the first full round establishes its contract.

| Milestone | Build | Evidence required to move on |
| --- | --- | --- |
| M1 · One real photo | Build the homepage and Start game action, validate one development fixture, render the labeled expandable map, start the timer, place or change a pin, submit or expire, reveal, show a one-row result and replay. | At the Lake Spafford candidate or another verified viewpoint, an exact pin earns 1,000 and a distant pin earns less. A second submit cannot rescore. |
| M2 · One walk | Add lazy viewer, three real positions, four directed links, keyboard steps, reset and still fallback. | Pin once, walk both directions and reset. Submit from another node. Compare with the same pin submitted without moving. Scores and original markers must match. |
| M3 · Mixed run | Add the release inventory, sampler, five-round progress, summary, replay, credits and recovery. | Run has four distinct photos and one walk. Total matches the rows. Refresh clears state. Missing GPU still allows completion. |
| M4 · Desktop readiness | Check visual fidelity, keyboard flow, short screens, asset budgets, browser compatibility and clean static build. | Record walkthrough evidence, review findings and resolutions. Publish only after a real route passes and the content has been checked. |

## Verification plan

| Level | Cases to cover when building |
| --- | --- |
| Game logic | Seeded draws, distinct starts, insufficient catalog, scoring at 0/20/21/1,019/1,020 m, rounding, invalid actions, duplicate submit, last round, replay and stale events. |
| Content | Corrupt media, lat/lng inversion, incorrect sphere shape, dangling or one-way links, unreachable stops, missing credits, accidental draft inclusion and omitted fallback. |
| Browser | Idle homepage, double-click Start game, full mixed run, untimed reveals, final row sum including no guess, replay, map drag versus click, zoom then pin, keyboard-only guess, path navigation, reset during load, resize, reveal overlap, refresh and second game. Simulate missing WebGL, failed step, missing photo and map retry. |
| Human review | Inspect actual geometry, nearby viewpoints, directional continuity, visual spoilers and media rights. Compare the chosen layout in desktop Chrome, Safari and Firefox. Verify a physical trackpad, narrow laptop, large monitor and reduced motion. |

## Development versus release

Use a build-time fixture profile for M1 and M2. It accepts one complete playable round, shows “Round 1 of 1” and returns to that round on replay. It relaxes only the inventory count and mix. Real asset, credit, geometry and route checks still apply. Keep simulated movement fixtures in the test harness. No URL parameter can enable fixture mode in a deployed build.

The production profile requires at least eight approved photo starts and two approved walks and selects four photos and one walk per game. Start the release checks at M3. Prior to that, exercise the fixture bundle locally without publishing it. An incomplete production catalog must fail the release build.

## Setup and verification contract

The README lists working setup commands. The table below describes the milestone targets. Fixture builds, content checks, automated test cases and release gates are still planned.

| Command | Expected result |
| --- | --- |
| `npm ci` | Reproduce the lockfile on a clean checkout. |
| `npm run dev` | Serve the local game with the development catalog. |
| `npm run build:fixture` | Build the small fixture into a separate local output directory for M1 and M2. |
| `npm run check` | Typecheck, lint and validate content, assets and credits. |
| `npm test` | Run deterministic game and content checks with Vitest. |
| `npm run build` | Revalidate release content, build into `dist/` and exclude drafts. |
| `npm run preview` | Serve that exact build locally. |
| `npm run test:e2e` | Start a preview of the build and exercise the public flow in Playwright. |

Before shipping, review the diff, run the checks above and perform a fresh desktop walkthrough. Record commit, viewport, browser, screenshots, failures and retest results here. No checks have run during planning.
