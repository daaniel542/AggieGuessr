# Campus content · from a photo to a walk

**Start with a short stretch of one path.** A spherical image lets a player turn their head. A second capture lets them move. For the first pilot, record three positions with a shared sightline. Put the start in the middle so there are two real choices. No continuous video, 3D mesh or campus-wide survey is required.

## How to get the imagery

| Source | How it would work | Decision |
| --- | --- | --- |
| Original photos and 360° captures | Use a regular camera or phone for stills. Borrow or rent a 360° camera for a short shoot. Export stitched full spheres, retain originals and serve optimized copies. | Preferred. Controls the routes, initial direction, credits, and lifespan of every clue. Requires somebody on campus with equipment. |
| Licensed contributions | Ask a campus photographer or organization for a matched sequence, original coordinates and permission to host, resize and redact. Apply the same checks as original captures. | Best fallback if a camera is unavailable. Single spheres can prove rotation, but cannot prove walking. |
| [Google Maps JavaScript Street View](https://developers.google.com/maps/documentation/javascript/streetview) | In a separate feasibility check, resolve candidate coordinates with StreetViewService, verify the actual returned position, inspect the available links in both directions and reject unusable starts. Use the official viewer. | Conditional alternative. Coverage at the chosen campus paths is unverified. Dynamic imagery is [metered](https://developers.google.com/maps/documentation/javascript/usage-and-billing). Review [terms](https://cloud.google.com/maps-platform/terms/maps-service-terms), [display requirements](https://developers.google.com/maps/documentation/javascript/policies), map compatibility, attribution and possible location spoilers before adoption. |

For a hosted pilot, require two viable short paths with accurate starts, usable navigation, no unintended exits and no disqualifying answer labels. Check panorama positions afresh rather than binding the catalog to long-lived viewer IDs. Constrain navigation to reviewed links. If the provider cannot support that experience, use self-hosted imagery. Do not scrape, export or rehost provider imagery. Restrict any browser key by site and API and set quotas before a public trial. No paid integration belongs in the initial build.

If neither spherical source is available, shoot three ordinary stills at the same stops and exercise the movement and scoring logic in development. Clearly mark that fixture as a sequence of photos. Keep the real 360° release criterion open.

## First field session

Scout a public stretch of path at the edge of the Quad, with an intersection on one side and recognizable architecture on the other. This is a proposed route, not a claim of current access or verified coordinates.

| Stop | What to capture | Links |
| --- | --- | --- |
| A | A path approach with a visible landmark or distinctive junction | Toward B |
| B · start | A less obvious view with both directions visible. Capture a normal fallback photo from the same spot and initial heading. | Toward A and C |
| C | A second visual clue that can be reached without crossing a barrier | Toward B |

1. Start about 10–20 m apart. Shorten the spacing at a bend or add a stop if the next position is not visible. Use consistent camera height, light and capture time. Avoid busy junctions, faces and license plates. Review the entire sphere, including behind the initial view.
2. Record each camera's WGS84 latitude and longitude, date, facing direction, path side, creator and permission. Verify against the path geometry and a recognizable fixed feature. Reject a start if the error could plausibly exceed the 20 m scoring tolerance. Do not fill in coordinates from a building centroid.
3. Export stitched, level, full 360 × 180° equirectangular JPEGs. Start with 4096 × 2048 for desktop. A normal phone panorama may cover only an arc. Do not stretch it around a sphere. Keep raw files offline, remove GPS/EXIF from public copies, blur identifiable bystanders and review seams and tripod artifacts.
4. Measure the direction from each viewpoint toward its neighbor in the viewer. Record yaw and pitch in degrees, plus the arrival yaw for each directed link. Reverse links require their own measurements. Set the initial view toward a clue, away from obvious full address signs.
5. Walk A → B → C → B → A and reset from each end. Verify floor arrows, direction after each step, stable horizon, no surprise reversals, focus and readable fallback. Check that pinning B always gives full credit even when looking from C.

## Proposed starter inventory

Eight different photo starts and two independent walks yield ten playable starts. With three panoramas and one fallback per walk, budget for **six spheres and ten flat images**. None of these are collected yet. These are shot ideas, subject to scouting.

| Kind | Candidate subjects | Selection rule |
| --- | --- | --- |
| Building and hall | Shields Library approach, exterior of a teaching hall | Show one oblique and one recognizable approach. |
| Food | Coffee House approach, another campus dining entrance | Distinct sites. Check current signs and avoid close-ups of people. |
| Street and junction | A campus street crossing, a bike circle | Include path layout or directional context. |
| Informal spots | Lake Spafford viewpoint, shaded bike racks away from the walks | Include enough context to distinguish each from similar spots. |
| Walks | Quad edge, a second public path in a different campus area | Each route must reveal a useful clue and allow a return. Avoid reusing photo starts. |

## Publishing checklist

For every item record an opaque ID, file, dimensions, source, creator, license or permission reference, edits, date and reviewer. Keep the player's answer and human-readable place name out of filenames, initial captions, hotspot text and alt text. Provide attribution through an accessible credits view and on reveal. If required credit would disclose the answer before play, pick another source. Never use a generated mockup as geographic evidence.

Verify that the location is genuinely on campus, the pin sits where the camera stood and the whole route is within the playable map. Check at minimum and maximum zoom. Retire stale, ambiguous, disputed or unavailable entries and rebuild the catalog. Preserve enough approved replacement content to meet the run selection rule.
