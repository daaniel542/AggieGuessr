# AggieGuessr · Daily challenge implementation plan

## Release contract

- One shared challenge per calendar day in America/Los_Angeles. Everyone sees the same five distinct starting locations in the same order. Randomize once when publishing a day. Freeze media revisions, cameras and scoring for that day.
- One attempt per persisted anonymous Firebase UID per day. One submitted guess per round, five rounds, 120 seconds each, 1,000 points per round. A player can move a pin until submission. Refresh, a second tab or a lost response must resume the same attempt.
- Daily only. Home offers Start, Resume or View results according to server state. Remove random draws, replay actions and the old reset-on-refresh behavior from the production path. No practice, leaderboard or sign-up screen.
- Pacific midnight is a hard reset, including daylight saving transitions. Compute the next local calendar midnight on the server. Return that instant and server time. Show a warning when fewer than ten minutes remain. A late start may give the player less time. Unfinished attempts expire at the cutoff and do not enter the statistics. A request received before the cutoff can commit to its original day. Reject stale writes to the new day.
- After each guess, show distance, correct location and points. After the fifth reveal, open the full-screen recap automatically after five seconds or immediately via See results. A gallery click reopens that round's map. Sharing includes scores only. Show the next reset time.
- Anonymous Auth creates a technical account silently. Clearing browser data or switching browsers can yield a new UID. This is a browser-level limit. Stronger person-level enforcement requires an identity decision. [Anonymous Auth](https://firebase.google.com/docs/auth/web/anonymous-auth)

## Current integration boundary

Use feat/fullscreen-results as the integration branch. It contains the latest split view, zoom fixes and approved gallery. The curve is labeled sample data. The local build still draws random games and can restart on refresh. The SQLite experiment on feat/daily-recap-map provides test ideas only. Keep the existing local Firebase setup edits intact while reviewing the configuration with its owner.

## Server contract and storage

Use Firebase Hosting, TypeScript callable Functions, Firebase Anonymous Auth, App Check and Firestore Standard. Use the callable SDK directly. Enforce Auth, validate App Check and derive ownership from the verified UID. Firestore rules deny client access to challenge, attempt and aggregate documents. Use least-privilege service identities. [Callables](https://firebase.google.com/docs/functions/callable) · [App Check](https://firebase.google.com/docs/app-check/cloud-functions)

| Path | Fields and invariant |
| --- | --- |
| `days/{YYYY-MM-DD}` | Immutable revision, ordered five IDs, scoring version, safe media descriptors, private camera coordinates and reveal metadata. Publish several days ahead with a create-only script. Alert when fewer than seven days remain. |
| `days/{date}/attempts/{uid}` | Status, index, revision, deadline, accepted operation IDs, five or fewer pins and canonical results, total and expiry. One document per browser identity per day. |
| `days/{date}/stats/summary` | Only completed count N, sum S, sum of squared totals Q and updatedAt. One transaction updates this and completes the attempt. |

Use UTC timestamps for deadlines and a Pacific date key. Pin operations to the challenge revision. Keep versioned media available for the attempt lifetime. Exclude the private catalog, geotags, filenames revealing answers and answer-bearing metadata from public build artifacts. Fetch each round's safe media only as needed. Never send future answers. A missing challenge shows a retry state and triggers an operator alert.

| Function | Input | Response and invariants |
| --- | --- | --- |
| `getDaily` | Current authenticated session | Server time, day, resetAt, revision, status, safe current media, accepted results and active deadline. Completed callers also receive the summary. Opening the page consumes no guess. |
| `beginRound` | day, revision, index 0–4 | After media and map readiness, create or advance the attempt. Deadline is the earlier of server time + 120 seconds and resetAt. Repeated calls return the original deadline. |
| `submitRound` | day, revision, index, operationId, pin or null | Accept one finite in-bounds pin or timeout. Return canonical result, next safe media or completed recap with summary. Reject client-supplied scores and identity fields. |

- Server owns sequence, time and scoring. Share the existing pure distance and scoring logic with the client and verify parity with Leaflet. Round to whole meters. Through 20 m award 1,000, then subtract one per additional meter to zero. Use the starting camera for walks.
- Pending pins stay local. At timeout send the last pin or null. Proposed allowance for network delay is five seconds for ordinary timeouts only, capped at midnight. This permits a small amount of late editing. After that, finalize a missed round as zero on the next same-day request. Start the next timer only after readiness. A disconnected client can lose its last unsent pin.
- Store operation ID and payload locally before sending. Retry the same operation with capped backoff. Within a Firestore transaction read the attempt, validate order, read the summary when finalizing and write both together. Repeated operations return their stored result. Conflicting submissions return the already accepted state. A retry of an already completed final operation after midnight can read its receipt without adding a score. Treat transaction callbacks as repeatable and keep external effects outside. [Transactions](https://firebase.google.com/docs/firestore/manage-data/transactions)
- On reconnect, focus after the deadline, or midnight, reconcile with server state. Share completion signals across tabs. Keep active media and the current guess available during transient errors. If the backend is unavailable, display cached results with their timestamp or a retry prompt. Never issue a fresh local game.

## Curve and caching

For total x, increment N by one, S by x and Q by x². Calculate mean = S/N and population deviation = √max(0, Q/N − mean²). Include the current finish. Use full precision for comparisons and round only for display. A check with 0, 2,500 and 5,000 should yield mean 2,500 and deviation 2,041.24.

Draw a **fitted normal curve** on the 0–5,000 axis with a subtle mean line and gold marker at the exact score. Use relative height exp(−0.5 × ((x − mean)/deviation)²). Include the mean in the sampled points for narrow curves. This describes a model of the spread. Avoid percentile claims, observed frequency labels, bins and histogram storage. Proposed early-day policy follows.

| Condition | Display |
| --- | --- |
| Zero or unavailable | Personal results and a pending or retry message |
| 1–9 completions | Count and mean, with an early-results note |
| 10+ with zero spread | Single common score marker and zero deviation |
| 10+ with positive spread | Curve, count, mean, deviation, and signed personal difference |

| Cache | Policy |
| --- | --- |
| Hosting | Hash JS, CSS, fonts, campus GeoJSON and reviewed media. Cache versioned assets for one year with immutable. Revalidate HTML and unversioned paths. Use compression and verify response headers. Prefetch only the next safe photo. |
| Function memory | Cache immutable day documents by date and environment per warm instance. Deduplicate simultaneous loads, expire at reset, evict old keys and retry failed loads. A cold instance loads from Firestore. |
| Browser | Cache completed personal results per project, UID, date and revision through reset. Retain a timestamped aggregate snapshot for five minutes, capped at reset. Use the fifth response immediately. Reopen within that window makes zero additional stats calls. After expiry refresh once on reopen. Collapse concurrent requests. On failure display the timestamp. |
| Live attempts | Use local timer ticks and pin movement. Reconcile on resume and enforce deadlines and deduplication in transactions. Never serve personal responses through a shared CDN. No per-second polling, live listeners or scheduled midnight reset writes. |

## Cost model

A successful fresh game makes one lookup, five starts and five submissions. With warm challenge caches, each call reads one attempt and the final submission reads one summary. Each start and submission writes one attempt, plus one summary write. The following estimates exclude retries, cold challenge reads, reopens, cleanup, authentication, storage, bandwidth and compute.

| Completed games/day | Reads/day | Writes/day | Calls/30 days |
| ---: | ---: | ---: | ---: |
| 100 | 1,200 | 1,100 | 33,000 |
| 1,000 | 12,000 | 11,000 | 330,000 |
| 2,000 | 24,000 | 22,000 | 660,000 |

The published allowances include 50,000 Firestore Standard reads/day, 20,000 writes/day and 2 million function invocations/month. Deployment of Functions requires Blaze. At 2,000 daily completions the modeled writes exceed the allowance. Profile actual cold starts, abandoned games, image transfer and transaction retries in staging. Set budget alerts and instance limits, rate-limit repeated calls and keep a single summary document until measured contention warrants shards. Proposed retention is seven days for attempts and pins, with separate anonymous identity cleanup and longer aggregate retention. Account for deletion costs. [Pricing](https://firebase.google.com/pricing) · [Blaze requirement](https://firebase.google.com/docs/functions/get-started) · [Cost controls](https://firebase.google.com/docs/projects/billing/avoid-surprise-bills)

## Agent briefs and delivery order

The lead approves contracts, owns shared configuration and integrates focused commits. Every worker reads project instructions, states file ownership and reports PASS, ISSUES or BLOCKED with commands and evidence. Each capability owner delivers its handler, storage operations, tests and documentation together.

| Owner | Exclusive files | Acceptance |
| --- | --- | --- |
| Lead / architect | shared/daily.ts, src/contracts/, package manifests, lockfiles, firebase.json, integration and release record | Freeze request types, codes, clock and version semantics. Connect all emulators. Verify build artifacts and branch integration. |
| Firebase foundation | functions/src/platform/, functions/src/index.ts, firestore.rules, tests/rules/ | Validate Auth, App Check and input limits. Deny direct access. Establish staging isolation and cost controls. |
| Challenge publishing | functions/src/challenge/, scripts/publish-daily.ts, scripts/export-public-media.ts | Create-only dates, fixed order, safe media, warm cache and expiry. Two clients receive identical questions across regions. |
| Attempts and scoring | functions/src/attempts/, shared/scoring.ts | Own all three callables, attempt transaction and timeout recovery. Prove race, retry, stale-date and refresh behavior. |
| Statistics | functions/src/statistics/ | Supply pure aggregate math and a transaction helper called by attempts. Verify exact moments, edge cases and concurrent completion counts. |
| Gameplay frontend | src/App.tsx, src/game/, src/daily/, src/screens/Home.tsx | Replace random start and replay with server state. Preserve split map and timer. Implement local caching, resume and next-day transitions. |
| Results design and frontend | src/screens/Results.tsx, results.css, Recap.tsx, RevealPanel.tsx and component tests | Replace sample data with the snapshot. Cover all curve states, accessible chart text, gallery, sharing and return to results. |
| Verification / QA | e2e/, tests/integration/, load-test scripts | Verify real emulator traffic, responsive gameplay, concurrent tabs, midnight, retries, cache counts and absence of answer data in the public bundle. |

Dependency graph

```text
Lead contracts + emulator setup
  ├─ Foundation + publishing + aggregate math (parallel)
  ├─ Gameplay and results against typed fixtures (parallel)
  └─ Attempts integrate publishing, platform and aggregate helper
        ↓
One real five-round emulator game → failure and cost tests → staging → release
```

1. **Contract checkpoint.** Freeze ownership and use demo project IDs for local Auth, Functions, Firestore and Hosting. Verify local traffic cannot hit production. Review existing uncommitted Firebase files before adoption.
2. **Vertical slice.** Two emulator browsers play the same five photos. Finish once, review, refresh and confirm one completion. A second UID produces a second completion. Confirm the chart uses the server response.
3. **Hardening.** Test simultaneous starts, duplicate final requests, loss of the final response, out-of-order guesses, expired media, timer and tab suspension, Pacific daylight saving boundaries, stale caches, invalid credentials and direct Firestore access. Simulate 100 simultaneous finishes. Compare N, S and Q with a recomputation, measure retries and record actual reads/writes. Verify ten reopenings inside the cache window trigger zero extra stats calls.
4. **Release gate.** Run type checks, unit tests, browser tests, emulator integration and load tests. Use a distinct staging Firebase project because Hosting preview URLs can reach real services. Verify billing alerts, headers and app integrity. Resolve the existing release catalog gate of eight photos and two walks or explicitly approve a five-photo-only release profile. Roll back by pausing new starts, preserving receipts and allowing existing games to finish before midnight. [Hosting previews](https://firebase.google.com/docs/hosting/test-preview-deploy)
