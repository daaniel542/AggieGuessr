# AggieGuessr · game brief

26 December 2026 · Product direction confirmed for stills and explorable 360° scenes. Round length, scoring, content targets and screen details below are proposed defaults.

## The experience

A student who cycles through campus every day sees a familiar turn but cannot quite place it. They follow the path one step, recognize the corner of a hall, then try to place the **original** viewpoint. The reveal tells them they were 32 m away and shows which side of the junction they started on. A newcomer gets the same payoff through the place name and map.

The question on every round is **“Where did you start?”** The target is where the camera stood at the beginning. A hall across a lake, the center of a street or the last panorama visited never substitutes for that point. Use both stills and short walks in one run. No mode selection or knowledge of official place names needed.

## One run

1. **Homepage** · Open on a full-screen UC Davis photograph with the compass mark, AggieGuessr title, “How well do you know UC Davis?” and “5 rounds · 2 minutes each · Pin where you started.” Give the player one primary button, **Start game**. Use a separate cover photo so the homepage never gives away the first answer. No timer or login here.
   After Start game, show “Round 1 of 5”, “Pin where you started” and the campus map. Start the 2:00 countdown once both the scene and map are ready.
2. **Photo** · Inspect the full frame. Enlarge it, zoom and pan within its actual edges, then reset the view. Never show a direction arrow or imply that unseen surroundings exist.
3. **360° walk** · Drag to look around. Click a ground arrow or use its keyboard equivalent to step to another photographed position. “Back to start” restores the original scene and heading in one action. A single panorama can support looking around without arrows. Indicate this as “360° view”. On the first walk show “Explore nearby. Guess your starting spot.” No GPS dot, address, coordinates or live trail on the guessing map.
4. Click the map to place a pin. Click elsewhere to correct it. Pan and zoom independently of the scene. Map drag, wheel, zoom buttons and scene navigation never place a pin. Preserve the guess while exploring, expanding, resizing and resetting the scene. Enable **Submit guess** only for a valid pin and playable scene.
5. Lock the first submission. Lead with the distance and points, for example “32 m away · 988 / 1,000 points”. Name the starting place and stop the timer. Fit the guess and starting position with padding, a connector and distinct labeled symbols. For overlapping markers show one combined label. Preserve access to the initial image. Advance only on **Next round**.
6. On the fifth reveal use **See results**. Open a dedicated final screen. Lead with the total out of 5,000, then show five rows with round number, starting place, distance and points in play order. Show “No guess” and zero points for an unpinned timeout. Sum the displayed points. **Play again** clears the previous run and reshuffles. No requirement that subsequent runs be disjoint.

## Scoring and selection

Use five unique starts per run. Proposed first release inventory is ten verified starts, eight photos and two walks. Draw one walk and four photos without replacement, then shuffle those five together. This guarantees exposure to movement without requiring campus-wide panoramas. Each walk counts as one start regardless of its length. During development, a separate one-round fixture exercises the same flow. The shipping build rejects an undersized catalog.

Use the geographic distance between the pin and the start, rounded to the nearest whole meter once. Award full credit through 20 m to tolerate minor capture and pointing error. Then subtract one point per meter until zero. **Points = max(0, 1000 − max(0, meters − 20)).** Examples below are proposed tuning values, not estimates of location accuracy.

| Error | 0 m | 20 m | 32 m | 120 m | 520 m | 1,020 m or more |
| --- | --- | --- | --- | --- | --- | --- |
| Points | 1,000 | 1,000 | 988 | 900 | 500 | 0 |

No speed, movement or zoom penalties. If the first playtest shows that nearby guesses feel indistinguishable, change the slope in one scoring function and update these examples.

## Desktop design brief

**Selected direction · [Campus Compass](concepts/campus-compass.png)**. Use the original full-bleed scene, white compass and AggieGuessr wordmark at top left, round count and timer at top right, quiet scene controls at bottom left and a floating lower-right map with a blue primary button. Replace the reference's route task with “Pin where you started” and “Submit guess”. Keep the photo and map illustrative only. The earlier split, overlay and wide alternatives are superseded.

**Map** · Add a labeled expand button to the mini-map. Open the same map across the entire game viewport with a restore button and Escape. Keep the pin, center, zoom, timer, round and submission controls available. Restore focus to the expand button on close. Keep the player’s latest edits. At campus scale show major roads and landmarks, then add local streets, paths and prominent halls, then individual buildings, dining spots and smaller place names. Suppress overlapping labels. Use the same labels for every round. Never highlight the target before reveal.

**Two minutes per guess** · Show 2:00 down to 0:00. Give a visible and accessible cue at 30 and 10 seconds. Moving, resetting the camera, switching tabs or expanding the map never pauses the clock. Proposed timeout behavior: automatically submit the last valid pin. If none exists, award zero and reveal the start with “Time’s up · No guess”. Stop at submission and give the player unlimited time to review. The next round gets a fresh two minutes.

**Visual hierarchy** · Prioritize the scene over ornament. Use a high-contrast action color, quiet map fills, and separate shapes for “You” and “Start”. Retain road names and selected orientation landmarks. Avoid a searchable POI layer or a prominent label for each possible answer. Show attribution even in the expanded map. The active screen needs no navigation menu, profile or secondary dashboard.

**Input** · Use native buttons and visible focus. Label each region. Arrow keys pan a focused map, +/− zoom and a “Pin map center” action commits the crosshair. Keyboard look controls and individual step buttons complement dragging in 360°. Scope keys to the focused region. Avoid scroll traps. Announce distance, name and score as text on reveal and focus the next action. Give each round a useful, non-spoiling scene description. Respect reduced motion and offer instant scene changes.

**Later phone pass** · Reuse the same round, score and catalog. Use one primary pane at a time with an explicit Map / Scene switch. Preserve orientation, viewport and pin across switches. Confirm touch sizing, browser chrome changes and GPU memory on real phones before promising mobile support.

## Release boundary

Include UC Davis buildings, halls, restaurants, streets, intersections and incidental outdoor spots. Use exterior viewpoints accessible to the public. A compact walk has real photographed stops. Free roaming between arbitrary points, continuous 3D reconstruction, citywide geography, indoor scanning, user submissions, accounts, history, multiplayer and native apps are outside this release.

## Acceptance

- A visitor can stay on the homepage indefinitely, start once, review each reveal at their own pace, finish five unique rounds and immediately replay without credentials or saved data.
- In a walkthrough with five campus players, aim for at least four to submit their first pin unaided and identify the original viewpoint as the target after moving. If they pin the last stop, revise the prompt and return control before adding more routes.
- The same pin earns the same score before and after any walk. Every reveal can be checked against the initial photo and map. Network or graphics failures never fabricate a result.
- Release content includes at least one example of each requested setting. Check two consecutive runs for duplicate starts within a run, incorrect credits and accidental spoilers.

## Decisions still open

Establish who can supply original 360° imagery or identify a compatible reusable sequence. Verify the first route, legal media provenance and map alignment before collecting more. No vendor or paid API is assumed. See the [content guide](campus-content.md) for the fallback and the [engineering plan](technical-scope.md) for the implementation order.
