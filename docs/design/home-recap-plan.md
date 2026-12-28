# AggieGuessr title screen and results

Design proposal for the Home and Recap follow-up in [Campus Compass](campus-compass-spec.md). The current game still uses one playable photo. Keep the smooth local map, full-screen round reveal, scoring and replay rules.

## What to learn before choosing a design

1. A game designer would watch what players do after the last reveal. Can they pick out their closest guess, explain where they missed and start another game? The final screen needs to answer a question the last reveal could not answer.
2. Start with the original water tower cover, the local campus geometry, real guesses and the photographer's note. At 1024 by 600 the title crosses the tower. At 390 by 844 the cover crops its lettering and the results table extends 61 pixels beyond its container. The page itself fits, so checking page width alone misses this.
3. Prototype the alternatives below in the existing React app. Use the same inputs for each. Compare Playwright captures, keyboard navigation and first clicks. Use a test-only five-round dataset alongside the real one-round fixture.
4. Ask five first-time players to start unaided, identify their closest guess across five rounds, find the photographer and replay. Record first clicks and errors. Aim for four of five to start within five seconds and find the closest guess within ten. Treat this as a small usability check. Report failures and leave untested claims open.

## Direction

[Winnie Situ's Cattlelog case study](https://winniesitu.com/cattlelog) shows how a detail from its cow logo repeats across its posters. Borrow that technique. Use the ring of a Davis bike circle around the compass, then repeat it on the selected round and its map marker. [UC Davis Transportation](https://transportation.ucdavis.edu/news/peace-love-and-bicycles-staying-friendly-bikes) shows the campus bike circle. Keep the mark original.

## Implementation brief for the next pass

Design an original UC Davis guessing game title screen and final score screen. Keep one click to start. Carry the same compass, numbered pins, type and gold action buttons through both screens. Use local assets. Keep the current reveal separate.

1. **Home.** Give the tower the left side of the photograph. Put one bold AggieGuessr wordmark in the open sky on the right. Replace the full navy wash with local contrast behind the text. Try "Where on campus are you?" with "Pin where you started." Show the real round count and duration beside a prominent gold "Start game" button with a short pressed state. On phones, frame the whole tower above the controls. Preserve loading errors and Retry. Compare this with a second crop that puts the title below the tower. Choose by landmark visibility, contrast and first clicks. Keep all round imagery and answers off Home.
2. **Results.** Show the total and "Play again" immediately. Give the local map most of the desktop width. Pair numbered starting points with distinctly shaped guesses. Draw a line only between a guess and its own start. Keep round rows in play order with place, distance and points. Selecting a row by mouse or keyboard highlights the pair and opens the note and byline. Compare showing every line with showing only the selected line on a crowded five-round map. Choose by how accurately players match guesses to places. On phones, put score and replay above a shallow map and stacked rows. No sideways scrolling.
3. **Edge cases.** Open the only round by default in the fixture. Skip comparisons for a single round. Show one combined marker for coincident pins. For a missing guess show only the start, "No guess" and zero points. Preserve timed guesses. Use actual totals and maxima. Keep a readable text equivalent, visible map attribution, focus indicators and reduced motion support.
4. **Photo stories.** Use the existing optional revealNote after the answer. For the fixture, show "Photo by KMashian" next to the view across Lake Spafford. Omit empty notes. Associate credits by stable asset or round ID, never by parsing display names. Keep "Credits & attributions" with all source, license, edit, verification, cover and map details.
5. **Verify.** Update the brief, design spec and copy assertions together when a direction is approved. Run the existing checks and gameplay tests. Run the baseline below and turn the observed table overflow into a failing regression check once fixed. Verify close guesses, no guesses, long names, missing notes and replay with the five-round test data. Recommend the layout supported by the observations. Leave illustration style and community publishing decisions to the owner.

## Repeatable baseline

Run these commands in the integration checkout with dependencies and Playwright Chromium installed. Use a free port 4173 or stop any stale preview there first.

```sh
npm run build:fixture
BUILD_PROFILE=fixture npm run test:e2e -- design-baseline --output=test-results/design-review
```

The test captures Home and Recap at 1440 by 900, 1024 by 600 and 390 by 844. It checks the primary buttons, page width and credits. It logs internal overflow separately. Save baseline captures before rerunning because Playwright clears the output directory.

## Later decision

Try a curated daily photo with a byline and one short campus memory or sourced historical fact. Decide whether everyone plays the same photo each day. Public submissions need a separate plan for permission, metadata removal, location checks, moderation and takedowns. Do not add upload controls or accounts in this pass.
