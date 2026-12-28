<!-- /autoplan restore point: "/Users/yangshuoning/.t3/projects/aggieguessr/.gstack/tmp/autoplan/remaining-build-restore.md" -->
# AggieGuessr remaining build

## Implementation plan

### 1. Implement the approved screens on feat/m1-integration

Use the full-photo Home A, the round reveal with the distance in the bottom panel, and the final results with selectable rounds on the right. Use the credited Tony Webster cover and the actual round media. Recreate the bicycle mark and small cow accent as standalone local assets. Keep the warm panels, navy type and yellow actions. Use responsive type and a separate photo crop on phones so the tower and controls stay visible. Show the loaded round count and time. Keep Start game, loading errors and Retry. Make How to play a short keyboard-accessible disclosure that explains pinning the starting viewpoint.

Update Home, RevealPanel, Recap and their styles. Keep the current local basemap, geometry, zoom controls and attribution. Keep automatic full-screen reveal after submit or timeout, and keep Escape and Collapse map. Keep Next round or See results visible on short screens. Put distance first, then points, place and photographer. Show No guess when no pin exists. Keep the live announcement and focus target.

Reuse CampusMap for the recap with the selected completed result as its only reveal input. Keep selection local to Recap, open the first completed round by default and reset on replay. Fit the selected pair clear of the score panel. Refit on selection and layout change. Keep map interaction read-only for guessing while retaining pan and zoom. Use the score panel's keyboard-operable round rows to switch rounds. On phones stack the score, map and rows without horizontal scrolling. Keep replay and photo/map attribution available. If the recap map cannot load, keep round selection, distance, score, credits and replay usable.

Resolve recap thumbnail and credit by round ID through the existing catalog. For walk rounds use the credited fallback still. Keep the short optional location note after reveal and hide it when absent. Keep the full credits section. Preserve score, timers, replay and spoiler boundaries. Share only the small brand and action styles needed across screens.

### 2. Verify the redesign on the fixture

Run check, unit tests, fixture validation, fixture build and Playwright. Reuse the screenshot test at 1440 × 900, 1024 × 600 and 390 × 844. Assert that the results rows fit their container and primary actions remain reachable. Cover keyboard round selection and replay with five test-only results. Check that switching rounds removes stale pins and that missing and coincident guesses render correctly. Check automatic reveal and Escape, expired rounds, map-load failure, long place names, reduced motion and credits. Review screenshots against the approved mockups.

### 3. Finish M2 through M4

- M2 needs a verified three-position 360° walk with four directed links and a credited fallback photo. Validate real assets, test bidirectional movement and prove walking doesn't change the scoring origin. Test unavailable WebGL, local panorama load failure and keyboard navigation.
- M3 needs a release catalog with at least eight approved photo rounds and two approved walks. Verify camera coordinates, media rights and fallback files. Confirm a run draws four unique photo rounds and one walk and the results sum matches displayed points. Wire release validation before the production build and verify fixture content is excluded.
- M4 needs a verified static release build with browser and keyboard QA, asset budget checks and a full real-content walkthrough. Record the validated catalog revision with the build.

Daily photos and community uploads are future scope. Curated notes and bylines use existing metadata. Public submissions need their own design for permissions, metadata removal and moderation.

## Review record

### Scope review

- The redesign and real media acquisition can proceed independently. Use the one-round fixture for normal play and completed test results for the five-round recap.
- M2 exit requires walking both directions, resetting, and submitting the same pin once from the start and once after movement. Compare exact score and answer marker.
- M3 exit includes refresh, replay and a playable WebGL fallback.
- M4 includes Chrome, Safari and Firefox, plus a physical trackpad walkthrough. Check compressed transfer targets of 500 KB initial JS, 1 MB map, 600 KB per still and 3 MB per sphere.
- Preserve cover source, license and edit history. Keep the build local until real routes and release content pass.

### Design review

- At 1024 × 600 and on phones, keep pins, map controls, attribution, distance and advance action visible. The photo card must clear the selected pins. Let long row labels wrap. Keep total and replay together on phones.
- Give selection a visible cue beyond color, announce the selected round and distance, and keep focus on the control that changed the selection. Treat the cow as decorative. Omit missing thumbnails and notes cleanly. Preserve the timed status for guesses submitted at expiry.

### Developer workflow review

- Use the existing fixture profile and commands. Run `npm run build:fixture` before `BUILD_PROFILE=fixture npm run test:e2e`. Keep screenshots in ignored test-results. Test the five-round recap with test-only data, without a new public fixture or build mode.
- Preserve the validator's actionable messages for missing release media and catalog data. Verify the production command exits before bundling when release validation fails. Check both the bundled catalog and copied public media for fixture content.

### Engineering review

- Add an explicit review case to the map contract for completed recap results. Keep the existing phase guards for gameplay. Keep a single map instance and a stable lifecycle token when changing round selection. Pass only the selected completed result and no live guess point. Clear the result layer before drawing the new pair.
- Fit markers within the visible map area on initial load, selection and layout changes. Keep recap sizing independent of expanded gameplay sizing. Cover the single-marker branches as well as the two-marker branch. Keep failures local to recap so map errors cannot restart or invalidate a completed run.
- Verify both catalog and media exclusion in the release artifact. Vite copies public files even when their catalog is absent from the JavaScript bundle.
- Baseline at 9dc9fd3 passed type checking, lint, 49 unit tests, fixture validation and build, and all 17 Playwright checks. The 390 px screenshot check records 61 px of internal results overflow. The main JavaScript chunk was 157.35 kB gzip. Vite warned at 526.62 kB minified.

### Decision trail

| Decision | Reason |
|---|---|
| Build the approved screens before the release catalog is ready | The playable fixture and test-only completed rounds cover the UI. |
| Reuse the map with one selected result | Keeps the approved map style and avoids overlapping guesses from other rounds. |
| Keep photo notes and bylines in the existing catalog | Ships the requested story and credit treatment before public submissions. |
| Keep release validation separate from the UI changes | The release gate requires verified catalog data and media. |

The scope, design, developer workflow and engineering passes above are a focused review. The full Autoplan reviewer and gate artifacts were not completed.
