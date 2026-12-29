# AggieGuessr daily statistics on Firebase

Proposed design for the first shared challenge. The current random solo game becomes Practice. This proposal assumes no player-facing registration, one daily attempt per anonymous browser identity, and a comparison against completed daily games. Confirm those defaults before enabling data collection.

## What a player sees

1. Choose **Daily challenge** or **Practice**. Everyone gets the same ordered five locations for the Pacific calendar day. Practice uses the existing local sampler and has unlimited replays. Exclude today's five from practice when enough other locations exist. With seven photos, practice can reveal daily locations, so describe this as casual play.
2. Daily starts on the first ready photo and map. Each round has 120 seconds. Show the existing distance and score reveal after each guess. A timeout uses the last pin, or zero without a pin.
3. The fifth accepted guess counts the game, even if the player closes the tab before opening the recap. Show the approved chart above the personal total and five photos. Show how many points above or below the day's mean the player scored. Include their score in the comparison.
4. Reopening Daily resumes the current attempt or shows its completed recap with refreshed statistics. Offer Practice after completion. No public names, rankings, streaks or cross-device sync in this version.

## Backend boundary

Keep Firebase Hosting for the Vite build. Use TypeScript callable Cloud Functions, Firestore Standard and Firebase Anonymous Auth. The Firebase SDK sends credentials directly to callables. The current Hosting catch-all can continue to serve the app. The local Firebase configuration currently covers Hosting only. Add Auth, Functions and Firestore emulators before testing. [Callable functions](https://firebase.google.com/docs/functions/callable)

**Identity decision.** Anonymous Auth creates a technical account silently. Obtain it only when the player selects Daily. Reuse the persisted UID and derive ownership from the verified token. Clearing site data, private windows and other browsers can create fresh identities. Several people sharing a browser share one attempt. If even anonymous accounts are out of scope, use a random local identifier and describe the limit as browser-based and self-enforced. [Anonymous authentication](https://firebase.google.com/docs/auth/web/anonymous-auth)

**Integrity decision.** The browser currently loads answer coordinates. For Daily, keep the answer catalog and scoring authority in Functions. Return safe media metadata, then release a round's answer after submission. Audit the Vite catalog import, filenames, metadata and practice pool for answer leaks before claiming competitive integrity. The same public practice images can still be recognized. Casual comparisons are the target.

## Firestore documents

| Path | Fields and invariants |
| --- | --- |
| `days/{day}` | Pacific YYYY-MM-DD, catalog revision, scoring version, five distinct ordered round IDs, immutable camera coordinates and reveal data. One frozen challenge per day. |
| `days/{day}/attempts/{uid}` | Active round, phase, server deadline, last accepted operation ID per round, up to five submitted pins or null values, server results, total, completion time and expiry. One document per identity per day. |
| `days/{day}/stats/summary` | Completed count, sum, sum of squares and 25 integer bucket counts. Zero-initialize on first completion. No player IDs. |

Use the server clock and America/Los_Angeles with calendar dates, including daylight saving changes. Create the challenge lazily on first access with a transaction. Pick the five IDs once before retryable writes and reuse the winning document on concurrent starts. Use the approved catalog for the selected release profile. Preserve old media URLs for active games across deployments.

A game started before midnight keeps its original challenge and gets a 15-minute grace period after midnight. The next date opens independently. Reject new starts for prior days and reject unfinished submissions after grace. Preserve completed receipts for retries. Pending attempts never enter the distribution.

## Callable contracts

Every operation authenticates the caller. Reject unexpected fields, invalid dates, stale rounds and out-of-bounds or nonfinite coordinates. The client never supplies a UID, an answer, elapsed time or points.

| Operation | Inputs | Server behavior |
| --- | --- | --- |
| `getDaily` | Optional prior day for resuming an existing attempt | Return day, revision, current phase, safe photo references, deadline if running and previously earned results. Return today's summary only to a completed caller. No attempt consumed by opening the menu. |
| `beginRound` | day, round index, revision | After media readiness, create the first attempt or advance from the preceding reveal. Set deadline once. Duplicate calls return the same deadline. |
| `submitRound` | day, index, operation ID, pin or null | Read challenge and caller's attempt. Validate phase and deadline, calculate distance and score, record result and return reveal. On round five atomically update the summary and mark complete. Return the committed recap and distribution. |

Use indices 0–4. A repeated submission returns the stored result. For a conflicting second pin, keep the first committed result and return a conflict with the canonical state. On page reload, fetch server state before enabling controls. Keep the same operation ID through retries. If the first response is lost, the transaction still counts exactly once. Firestore may rerun a transaction, so keep network calls and UI effects outside it. [Transactions](https://firebase.google.com/docs/firestore/manage-data/transactions)

**Timer trade-off.** For casual play, submit the last local pin at expiry and accept up to five seconds of network delay based on server receipt time. Beyond that window, finalize as no guess on the next request. A disconnected browser can lose a pin. A player could use the grace period or inspect media before readiness. Strict enforcement would require recording pin changes and managing media delivery server-side. Avoid those extra writes for the first version. If the service is unavailable, preserve the pending submission for retry, explain the deadline and offer a separate Practice game. Never present sample statistics as live.

## Statistics and chart

Use the existing score function in src/game/scoring.ts. Share one distance implementation across the game and backend, with parity checks against the current Leaflet results. Round meters once. Award 1,000 points within 20 m, then subtract one point per additional meter down to zero. Walk answers use the starting camera. Five rounds yield an integer total from 0 through 5,000.

For each newly completed total x, increment N, S by x, Q by x² and bucket min(24, floor(x / 200)). The final bucket includes 5,000. Compute the following before rounding for display.

- Mean = S / N.
- Population standard deviation = √max(0, Q / N − mean²).
- Personal difference = x − mean. Optionally show standard deviations from the mean in a tooltip when deviation is positive.
- Bars show actual counts. For a fitted line on the count axis use expected counts per 200-point interval from the fitted normal distribution. Label it as a fit. Keep the observed histogram visible even when scores are skewed. Highlight the player's bucket in gold.
- At zero completions show an empty state. Below ten completions show count and mean with an early-results message. At ten or more show the histogram and deviation, adding the line only for nonzero spread. Ten is a proposed presentation threshold, not a statistical guarantee. Suppress tiny-group details if stronger privacy is needed.

Use a snapshot on completion and refresh on recap reopen. Avoid continuous listeners. The mean and spread come from S and Q so the display stays exact even with coarse bars. The summary cannot provide exact percentiles. Defer them.

**Reference check.** Scores 0, 2,500 and 5,000 give a mean of 2,500 and population deviation of 2,041.24. Buckets 0, 12 and 24 each have one entry. A retry of the last game must leave N at three.

## Access, cost and deployment

- Deny direct browser reads and writes to all three collections. Functions use a dedicated service identity with limited access. Require Auth and enforce App Check after checking staging traffic. Bound request sizes, per-identity request rates and function instance count. Discard raw pins and attempt records after a proposed seven days using an expiry policy. Retain aggregate totals. Review anonymous identity cleanup separately. [App Check enforcement](https://firebase.google.com/docs/app-check/cloud-functions)
- Start with one summary document per day. Load-test simultaneous finishes and monitor transaction retries. If contention becomes material, assign each attempt to one stable summary shard and combine the small set of shards on reads.
- For one full game budget one initial lookup, five starts and five submissions. Assuming two document reads per call plus one summary read on completion, that is about 23 reads, 11 writes and 11 calls. At 1,000 games/day this is about 23,000 reads, 11,000 writes and 330,000 calls per 30 days. Excludes challenge creation, reopens, retries, cleanup, abuse, compute, bandwidth and storage.
- Firebase lists 50,000 Firestore Standard reads/day, 20,000 writes/day and 2 million Functions invocations/month at no charge within the applicable allowances. Functions deployment requires Blaze billing. Check actual hosting traffic, compute and paid services separately. Configure budget alerts before staging. [Pricing](https://firebase.google.com/pricing) · [Functions deployment](https://firebase.google.com/docs/functions/get-started) · [Cost controls](https://firebase.google.com/docs/projects/billing/avoid-surprise-bills)
- Use an isolated staging project with explicit project selection. Hosting preview URLs can use real project backends. The local default project alias points to aggieguessr. Keep emulator builds wired to local services and test that a staging game cannot populate production. [Hosting previews](https://firebase.google.com/docs/hosting/test-preview-deploy)

## Implementation sequence and acceptance

1. **Contracts and math.** Extract a pure shared scoring module and daily summary reducer. Test bin boundaries, zero spread, all-timeout games, rounding and Pacific rollover. Reuse cases from feat/daily-recap-map, whose SQLite prototype accepts client totals, counts replays and uses ten bins.
2. **First complete flow in emulators.** Add Functions, rules and explicit local SDK connections. Complete one five-photo daily game from the existing UI through the three calls. Verify one attempt, one summary increment and the correct personal total. Keep Practice available with Firebase offline.
3. **Recovery and concurrency.** Run two browsers against the same challenge. Test refresh, simultaneous tabs, late submits, old revisions, lost responses, concurrent finishes, midnight and direct database access. Assert the sum of bins equals the number of distinct completed attempts. Compare stored totals with a full recomputation in the test database.
4. **Results UI.** Port the gallery and chart from feat/fullscreen-results onto current main, replacing example data and midpoint calculations. Keep the split map, zoom changes and round review. Test the early, unavailable, identical-score and populated chart states at desktop and mobile widths.
5. **Staging gate.** Run type checks, existing unit and browser suites, emulator integration tests and a concurrent completion test. Verify access rules, billing alerts, retention and production content. Release behind a Daily feature flag. Turning it off routes new games to Practice while allowing active daily attempts to finish.

The release build currently expects eight photos and two walks. The local fixture has seven photos. The emulator milestone can use those fixtures. Before public launch either supply the release catalog or approve a photo-only release and adjust the validation, sampler and help copy together.
