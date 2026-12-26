# AggieGuessr — Campus Compass Design Specification

- **Status:** Ready for Frontend Screens implementation (`src/screens/`, `src/styles.css`)
- **Base commit:** `107cf92d08c61360d0695e722185fd387efa9868` (`feat/m1-integration`)
- **Reference concept:** [campus-compass.png](../concepts/campus-compass.png)
- **Source contracts:** [components.ts](../../src/contracts/components.ts), [game.ts](../../src/contracts/game.ts), [catalog.ts](../../src/contracts/catalog.ts)
- **Product brief:** [game-brief.md](../game-brief.md)

This document defines the exact visual tokens, responsive desktop layouts, state behaviors, accessibility rules, reduced-motion behavior, and copy replacements needed to implement the AggieGuessr UI cleanly against the frozen TypeScript contracts.

---

## 1. Design Tokens

All tokens live in `:root` in `src/styles.css`. Colors evolve the starter's UC Davis navy (`#082443`) and gold (`#FFCF56`) with the Campus Compass concept's crisp white wordmark, warm cream prompt card, dark translucent HUD controls, and saturated royal-blue primary action button.

### 1.1 Exact CSS Custom Properties

```css
:root {
  /* ── Brand & Surface Palette ───────────────────────────────────── */
  --color-navy-950: #082443;           /* App backdrop, Home/Recap base, brand anchor */
  --color-navy-900: #0e345e;           /* Elevated dark card / table header surface */
  --color-hud-surface: rgba(15, 27, 41, 0.88);   /* HUD pills, scene controls, badges */
  --color-hud-surface-solid: #0f1b29;  /* Solid fallback & forced-colors anchor */
  --color-hud-surface-hover: rgba(30, 41, 59, 0.94);
  --color-hud-border: rgba(255, 255, 255, 0.22);
  --color-scrim-top: linear-gradient(
    to bottom,
    rgba(8, 36, 67, 0.72) 0%,
    rgba(8, 36, 67, 0.36) 55%,
    rgba(8, 36, 67, 0) 100%
  );
  --color-scrim-bottom: linear-gradient(
    to top,
    rgba(8, 36, 67, 0.68) 0%,
    rgba(8, 36, 67, 0.25) 55%,
    rgba(8, 36, 67, 0) 100%
  );
  --color-home-scrim: linear-gradient(
    to right,
    rgba(8, 36, 67, 0.90) 0%,
    rgba(8, 36, 67, 0.78) 48%,
    rgba(8, 36, 67, 0.24) 100%
  );

  /* Light floating surfaces (prompt card, reveal card, map attribution) */
  --color-white: #ffffff;
  --color-prompt-cream: #f7f6f0;       /* Concept prompt card surface */
  --color-prompt-border: rgba(8, 36, 67, 0.14);
  --color-attribution-bg: rgba(255, 255, 255, 0.94);
  --color-tint-ice: #e8eef5;           /* Subtle row stripe / pill surface */
  --color-tint-blue: #d5e4ff;          /* Photo/walk info tint */

  /* ── Text Colors ───────────────────────────────────────────────── */
  --color-text-on-dark: #ffffff;
  --color-text-on-dark-muted: #c6d4e4; /* Secondary labels on navy-950 / navy-900 */
  --color-text-on-hud-muted: #d8e2ee;  /* Secondary labels on hud-surface */
  --color-text-on-light: #101b29;      /* Primary ink on cream & white cards */
  --color-text-on-light-muted: #3b4c63;/* Secondary ink on cream & white cards */

  /* ── Brand & Action Colors ─────────────────────────────────────── */
  --color-gold: #ffcf56;               /* Aggie gold accent, focus inner ring, eyebrow */
  --color-action: #0b57d0;             /* Primary CTA ("Start game", "Submit guess", "Next round", "Play again") */
  --color-action-hover: #0844a6;
  --color-action-active: #063380;
  --color-action-text: #ffffff;
  --color-action-disabled-bg: #2a394a;
  --color-action-disabled-text: #e2e8f0;
  --color-action-disabled-border: rgba(255, 255, 255, 0.18);

  /* ── Semantic / Status Colors ──────────────────────────────────── */
  --color-warning-on-dark: #ffd97d;    /* Timer <= 30s text/icon on dark HUD */
  --color-warning-bg: #fff4d6;         /* Light warning pill / banner fill */
  --color-warning-ink: #9a5b00;        /* Light warning pill / banner text */
  --color-warning-border: #d9a026;

  --color-critical-on-dark: #ffb4ab;   /* Timer <= 10s text/icon on dark HUD */
  --color-critical-bg: #fee4e2;        /* Light error / critical banner fill */
  --color-critical-ink: #b42318;       /* Light error / timeout text */
  --color-critical-solid: #b42318;     /* Solid destructive / timeout badge fill */
  --color-critical-border: #d92d20;

  --color-success-bg: #d1fae5;         /* High-score / exact-zone subtle badge */
  --color-success-ink: #065f46;

  /* ── Map Markers (reference for CampusMap coordination) ────────── */
  --color-marker-you: #0b57d0;         /* Solid circle pin + white stroke */
  --color-marker-start: #b42318;       /* Compass diamond pin + white stroke + gold dot */
  --color-marker-line: #082443;        /* Dashed connector line on reveal */

  /* ── Focus Indicator (dual-ring: visible on dark, light, & photo) ─ */
  --focus-ring-color: #ffcf56;
  --focus-ring-outer: #082443;
  --focus-ring-on-light: #0b57d0;
  --focus-ring-width: 3px;
  --focus-ring-offset: 2px;

  /* ── Typography ────────────────────────────────────────────────── */
  --font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont,
    "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji",
    sans-serif;

  --text-xs: 0.75rem;      /* 12px — attribution, scale notes, compact badges */
  --text-sm: 0.875rem;     /* 14px — secondary metadata, rules line sub-items, credits */
  --text-base: 1rem;       /* 16px — prompt copy, buttons, table body */
  --text-lg: 1.125rem;     /* 18px — timer readout, reveal place name */
  --text-xl: 1.375rem;     /* 22px — reveal lead score/distance */
  --text-2xl: 1.75rem;     /* 28px — section headings */
  --text-hero-score: clamp(2.5rem, 6vw, 4rem);
  --text-home-title: clamp(2.5rem, 6vw, 4.75rem);

  --leading-tight: 1.05;
  --leading-snug: 1.25;
  --leading-normal: 1.45;

  --tracking-tight: -0.04em;
  --tracking-normal: 0;
  --tracking-wide: 0.08em;     /* Wordmark & button uppercase eyebrows */
  --tracking-wordmark: 0.14em; /* "AGGIEGUESSR" top-left wordmark */

  /* ── Spacing Scale (4px base grid) ─────────────────────────────── */
  --space-1: 0.25rem;  /*  4px */
  --space-2: 0.5rem;   /*  8px */
  --space-3: 0.75rem;  /* 12px */
  --space-4: 1rem;     /* 16px */
  --space-5: 1.25rem;  /* 20px */
  --space-6: 1.5rem;   /* 24px */
  --space-8: 2rem;     /* 32px */
  --space-10: 2.5rem;  /* 40px */
  --space-12: 3rem;    /* 48px */

  /* ── Layout Anchors ────────────────────────────────────────────── */
  --hud-edge: 1.25rem;         /* 20px outer margin at 1440×900 */
  --map-compact-width: 21.5rem;/* 344px default compact map width */
  --map-compact-height: 15.5rem;/* 248px default compact map height */
  --control-size: 2.75rem;     /* 44px minimum hit target for icon buttons */
  --cta-height: 3.125rem;      /* 50px primary button height */

  /* ── Radii ─────────────────────────────────────────────────────── */
  --radius-sm: 0.5rem;    /*  8px — inline badges, attribution chip */
  --radius-md: 0.75rem;   /* 12px — icon controls, prompt card, banners */
  --radius-lg: 1rem;      /* 16px — map frame, reveal panel, recap card */
  --radius-pill: 9999px;  /* Full pill — round/timer header capsule */

  /* ── Elevation / Shadows ───────────────────────────────────────── */
  --shadow-hud: 0 4px 16px rgba(4, 14, 28, 0.36);
  --shadow-map: 0 12px 32px rgba(4, 14, 28, 0.42), 0 2px 6px rgba(4, 14, 28, 0.24);
  --shadow-panel: 0 16px 40px rgba(4, 14, 28, 0.45);
  --shadow-cta: 0 6px 18px rgba(11, 87, 208, 0.38);

  /* ── Z-Index Layers ────────────────────────────────────────────── */
  --z-scene: 0;            /* Full-bleed photo / Pannellum canvas */
  --z-scene-scrim: 10;     /* Non-interactive gradient scrims */
  --z-hud: 20;             /* Top bar, bottom-left controls, hint chips */
  --z-map-compact: 30;     /* Floating lower-right dock (map + prompt + submit) */
  --z-map-expanded: 40;    /* Fullscreen expanded map layer */
  --z-hud-over-map: 50;    /* Header, timer, prompt, submit kept reachable when expanded */
  --z-reveal-panel: 60;    /* Reveal summary card */
  --z-banner: 70;          /* Recoverable error / step error / fallback alerts */
  --z-focus-skip: 80;      /* Skip link (if added) / live announcements overlay */

  /* ── Motion ────────────────────────────────────────────────────── */
  --duration-fast: 120ms;
  --duration-base: 200ms;
  --ease-out: cubic-bezier(0.2, 0, 0, 1);
}
```

### 1.2 WCAG AA Contrast Verification

Every foreground/background pair used for text meets **WCAG 2.1 AA (≥ 4.5:1)**, and non-text UI indicators (focus rings, map markers) meet **≥ 3.0:1**. Translucent surfaces are verified composited over **worst-case pure `#FFFFFF` (for dark glass)** and **pure `#000000` (for light chips)**.

| Pair | Foreground | Background (worst-case composite) | Ratio | Standard |
| --- | --- | --- | ---: | --- |
| Primary text on Home/Recap | `#FFFFFF` | `#082443` | **15.63:1** | AA ✓ |
| Muted text on Home/Recap | `#C6D4E4` | `#082443` | **10.37:1** | AA ✓ |
| Gold accent on navy | `#FFCF56` | `#082443` | **10.65:1** | AA ✓ |
| Primary text on elevated card | `#FFFFFF` | `#0E345E` | **12.56:1** | AA ✓ |
| Muted text on elevated card | `#C6D4E4` | `#0E345E` | **8.34:1** | AA ✓ |
| Primary CTA button label | `#FFFFFF` | `#0B57D0` | **6.39:1** | AA ✓ |
| Primary CTA hover | `#FFFFFF` | `#0844A6` | **8.79:1** | AA ✓ |
| Primary CTA active | `#FFFFFF` | `#063380` | **11.71:1** | AA ✓ |
| Disabled CTA label | `#E2E8F0` | `#2A394A` | **9.56:1** | AA ✓ |
| Prompt card primary text | `#101B29` | `#F7F6F0` | **16.02:1** | AA ✓ |
| Prompt card secondary text | `#3B4C63` | `#F7F6F0` | **8.08:1** | AA ✓ |
| Reveal/white card primary text | `#101B29` | `#FFFFFF` | **17.34:1** | AA ✓ |
| Reveal/white card muted text | `#3B4C63` | `#FFFFFF` | **8.75:1** | AA ✓ |
| Link text on white card | `#0B57D0` | `#FFFFFF` | **6.39:1** | AA ✓ |
| Attribution chip over black | `#101B29` | `rgba(255,255,255,0.94)` → `#F0F0F0` | **15.22:1** | AA ✓ |
| HUD label over pure white | `#FFFFFF` | `rgba(15,27,41,0.88)` → `#2C3643` | **12.24:1** | AA ✓ |
| HUD muted text over pure white | `#D8E2EE` | `rgba(15,27,41,0.88)` → `#2C3643` | **9.34:1** | AA ✓ |
| Timer warning (≤ 30 s) on HUD | `#FDE08D` | `rgba(15,27,41,0.88)` → `#2C3643` | **9.46:1** | AA ✓ |
| Timer critical (≤ 10 s) on HUD | `#FCA5A5` | `rgba(15,27,41,0.88)` → `#2C3643` | **6.45:1** | AA ✓ |
| Warning banner light | `#9A5B00` | `#FFF4D6` | **4.95:1** | AA ✓ |
| Error / timeout banner light | `#B42318` | `#FEE4E2` | **5.45:1** | AA ✓ |
| Timeout badge solid | `#FFFFFF` | `#B42318` | **6.57:1** | AA ✓ |
| Exact-zone / success badge | `#065F46` | `#D1FAE5` | **6.78:1** | AA ✓ |
| Top scrim white text over white | `#FFFFFF` | `rgba(8,36,67,0.72)` → `#4D6178` | **6.37:1** | AA ✓ |
| Home scrim gold rules (48% stop) | `#FFCF56` | `rgba(8,36,67,0.78)` → `#3E546C` | **5.32:1** | AA ✓ |
| Home scrim white copy (48% stop) | `#FFFFFF` | `rgba(8,36,67,0.78)` → `#3E546C` | **7.81:1** | AA ✓ |
| Focus ring on dark navy | `#FFCF56` | `#082443` | **10.65:1** | 3:1 ✓ |
| Focus ring on blue CTA | `#FFCF56` | `#0B57D0` | **4.35:1** | 3:1 ✓ |
| Focus ring on light cream/white | `#0B57D0` | `#F7F6F0` | **5.90:1** | 3:1 ✓ |
| "You" marker on map lawn/water | `#0B57D0` | `#D9E7D4` / `#CBDFF0` | **4.97 / 4.67:1** | 3:1 ✓ |
| "Start" marker on map lawn/water | `#B42318` | `#D9E7D4` / `#CBDFF0` | **5.11 / 4.81:1** | 3:1 ✓ |

> **Typography rule:** All timers (`M:SS`), round counters (`1 of 5`), distances (`32 m`), and scores (`988 / 1,000`, `4,120 / 5,000`) MUST use `font-variant-numeric: tabular-nums;` so digits never jitter horizontally while counting down or aligning in the Recap table.

---

## 2. Layout Specifications

No page scroll trap is permitted. The game stage fills `100svh` (with `100vh` fallback) while Home, Recap, and short-viewport layouts gracefully allow vertical scroll (`min-height: 100svh; overflow-y: auto`) so **attribution, timer, and submit are always reachable**.

The HUD overlay container MUST use `pointer-events: none` with `pointer-events: auto` only on interactive islands (top bar pills if interactive, bottom-left controls, lower-right map dock, reveal card, error banner), so dragging and scrolling the full-bleed scene always work outside those islands.

### 2.1 Primary Desktop: `1440 × 900`

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ [⊕ AGGIEGUESSR]                                      [Round 1 of 5 | 2:00] │  ← top: 20px, inset: 20px
│                                                                            │
│                        FULL-BLEED CAMPUS SCENE                             │
│                      (Photo or 360° Walk viewer)                           │
│                                                                            │
│                                          ┌──────────────────────────────┐  │
│                                          │ [Expand map ⤢]          N ↑  │  │
│                                          │                              │  │
│                                          │     Compact Campus Map       │  │  344 × 248px
│                                          │       (interactive)          │  │
│                                          │                              │  │
│  [360° view · Explore nearby…]           │ [© OSM contributors]  scale  │  │
│  [+]                                     └──────────────────────────────┘  │
│  [−] [⌖ Reset view]                      ┌──────────────────────────────┐  │
│                                          │ Pin where you started        │  │  cream card
│                                          └──────────────────────────────┘  │
│                                          ┌──────────────────────────────┐  │
│                                          │         Submit guess         │  │  50px blue CTA
│                                          └──────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────────────┘
```

- **Outer inset (`--hud-edge`):** `20px`
- **Top bar:** single row, `space-between`, centered vertically. Top-left brand mark + wordmark (`32px` SVG compass mark, `14px` bold uppercase `AGGIEGUESSR`). Top-right single dark glass pill containing `Round X of Y` + divider + timer `M:SS` (`tabular-nums`). Height `~44px`.
- **Bottom-left scene controls:** vertical `+` / `−` zoom button group (`44×44px` each, `1px` divider, rounded `12px`) beside a horizontal `Reset view` (photo) or `Back to start` (walk) button (`min-height: 44px`, icon + label for walk or clear `aria-label` + tooltip for photo). Optional quiet hint chip above the cluster (`"360° view"` or first-walk `"Explore nearby. Guess your starting spot."`).
- **Bottom-right dock:** vertical flex column, `gap: 8px`, width `344px` (`clamp(272px, 24vw, 360px)`).
  1. Compact map frame: `height: 248px` (`clamp(180px, 27vh, 260px)`), `border: 2px solid #fff`, `border-radius: 16px`, `box-shadow: var(--shadow-map)`, `overflow: hidden`. Contains Expand button (top-left inside map), compass `N` (top-right), OSM attribution chip (bottom-left, `font-size: 11px–12px`, `background: var(--color-attribution-bg)`).
  2. Prompt card: `--color-prompt-cream`, `padding: 12px 16px`, `border-radius: 12px`, text `"Pin where you started"`. Also hosts transient `pinFeedback` right beneath or replacing subline.
  3. Primary CTA: full dock width, `height: 50px`, `--radius-md`, `--color-action`, bold `16px` `"Submit guess"`.

### 2.2 Compact Desktop / Laptop: `1024 × 600`

- **Outer inset (`--hud-edge`):** `12px` (`0.75rem`)
- **Top bar:** brand mark `28px`, wordmark `13px`, status pill padding `8px 12px` (`Round 1 of 5 | 2:00`).
- **Compact map dock:**
  - Width: `296px` (`clamp(260px, 29vw, 320px)`)
  - Map height: `196px` (`clamp(160px, 33vh, 220px)`)
  - Gap between map, prompt card, and submit: `8px`
  - Prompt padding: `10px 12px`, `font-size: 15px`
  - Submit height: `44px`
  - Total dock height: `~300px` (leaves `~230px+` clear vertical breathing room above dock and `~680px` clear horizontal width for the scene).
- **Bottom-left scene controls:** `44×44px` touch-safe targets preserved; hint chip capped at `max-width: 280px` so it never collides with the map dock (`12 + 280 + gap + 296 + 12 = 600px < 1024px`).

### 2.3 Expanded Map Mode (All Desktop Viewports)

When `mapExpanded === true`:
- The **same mounted `CampusMap`** switches to a full-viewport layer (`position: fixed; inset: 0; z-index: var(--z-map-expanded)`). Never unmount or remount Leaflet; let CSS resize it and notify Leaflet `invalidateSize()`.
- **Header & Timer** (`z-index: var(--z-hud-over-map)`) remain anchored at top (`top: var(--hud-edge); left/right: var(--hud-edge)`) so `Round X of Y` and `M:SS` stay visible over the expanded map. Top-left brand mark can hide or keep its dark glass pill so it stays legible over light map tiles.
- **Restore button** replaces the expand button at the top-left of the map dock (below the header, clear of top-left brand pill — e.g. `top: calc(var(--hud-edge) + 56px); left: var(--hud-edge)`), labeled `"Collapse map"` (or `"Back to scene"`) with `Esc` hint badge.
- **Prompt + Submit dock** floats at bottom-right (`bottom: var(--hud-edge); right: var(--hud-edge)`), same width as compact dock (or `max-width: 344px`, compact horizontal pair at very short heights).
- **Map attribution** stays pinned at bottom-left (`bottom: var(--hud-edge); left: var(--hud-edge)`), clear of the right-side submit dock and never clipped.
- **Reveal panel** (if `phase === 'revealed'` while `mapExpanded === true`) floats cleanly at bottom-right or bottom-left without covering the fitted pin+start bounds (see §3.4).

### 2.4 200% Zoom / Short Viewports (e.g., `720 × 450` or `640 × 360` CSS px)

At `@media (max-height: 520px), (max-width: 760px)`:
- Allow the stage container to switch from locked `height: 100svh; overflow: hidden` to `min-height: 100svh; overflow-y: auto` when expanded or when HUD stacks would overlap. Never clip the bottom of the Submit button, Reveal Next button, or map attribution.
- Top bar compresses padding (`6px 10px`), wordmark text hides (`aria-label` retained on compass mark) below `640px` so `Round X of Y | 2:00` never wraps awkwardly over the compass.
- Compact map dock tightens:
  - Width: `min(272px, calc(100vw - 24px))`
  - Map height: `clamp(136px, 34vh, 180px)`
  - Prompt card and Submit button stay stacked directly underneath with `6px` gap; Submit button minimum height `44px`.
- When `max-width: 640px` and both bottom-left scene controls and bottom-right map dock would collide horizontally, reposition scene controls above the map dock or as a compact vertical rail on the middle-left edge (`top: 50%; transform: translateY(-50%)`, clamped below header) so neither overlaps the other or hides the attribution chip.
- Attribution chip wraps up to 2 lines with `max-width: calc(100% - 16px)` and `font-size: 11px` rather than overflowing horizontally or vanishing behind the Submit button.
- Error / fallback banners use `max-width: min(520px, calc(100vw - 24px))` and stack icon + message + Retry button cleanly when narrow.
- Home and Recap pages flow vertically as normal document blocks with `padding: var(--space-5)` so buttons remain reachable by standard scroll at 200% zoom.

---

## 3. Screen & State Specifications

Every prop referenced below comes directly from [src/contracts/components.ts](../../src/contracts/components.ts) and [src/contracts/game.ts](../../src/contracts/game.ts).

### 3.1 Brand Mark (Shared SVG)

Use a crisp inline `<svg>` (no external file request, inherits `currentColor`) matching the 4-point compass inside a circle from [campus-compass.png](../concepts/campus-compass.png):

```tsx
<svg
  width="32"
  height="32"
  viewBox="0 0 32 32"
  fill="none"
  aria-hidden="true"
>
  <circle cx="16" cy="16" r="12.5" stroke="currentColor" strokeWidth="2" />
  <path
    d="M16 1.5L18.8 13.2L30.5 16L18.8 18.8L16 30.5L13.2 18.8L1.5 16L13.2 13.2L16 1.5Z"
    fill="currentColor"
  />
  <circle cx="16" cy="16" r="2.2" fill="var(--color-navy-950)" />
</svg>
```

### 3.2 Home (`HomeProps`)

- **Props:** `coverImageUrl`, `coverImageAlt`, `roundCount`, `roundDurationSeconds`, `onStart`, `loadError?`, `onRetry?`.
- **Layout:** Full-bleed cover image (`<img>` with `object-fit: cover; width: 100%; height: 100%; position: absolute; inset: 0; alt={coverImageAlt}`) layered behind `--color-home-scrim` so the photograph stays vivid on the right while white typography sits comfortably on the left (`max-width: 36rem`, vertically centered, `padding: clamp(1.5rem, 6vw, 5rem)`).
- **Content (exact order):**
  1. Brand lockup: compass SVG mark (`36px`) + `AGGIEGUESSR` tracked uppercase label (`--text-sm`, white) or integrated with hero heading.
  2. Title (`<h1>`): **`AggieGuessr`** (`--text-home-title`, weight `800`, `--tracking-tight`, `--leading-tight`, white).
  3. Tagline (`<p>`): **`How well do you know UC Davis?`** (`--text-xl`, `--color-text-on-dark`, weight `450`).
  4. Rules line (`<p>`): Formatted dynamically from `roundCount` and `roundDurationSeconds` in `--color-gold`:
     - Release (`5`, `120`): **`5 rounds · 2 minutes each · Pin where you started.`**
     - Fixture (`1`, `120`): **`1 round · 2 minutes · Pin where you started.`**
     - General helper: pluralize `round`/`rounds`; if `roundDurationSeconds % 60 === 0` display minutes (`1 minute` / `{n} minutes`), else `{n} seconds`; append `each` only when `roundCount > 1`.
  5. Primary CTA (`<button type="button">`): **`Start game`** (`--color-action`, height `52px`, horizontal padding `28px`, bold `16px`, `--radius-md`, trailing right arrow icon `aria-hidden="true"`). Guard against repeated clicks while transitioning to `loading` (disable immediately if start is in-flight).
  6. Optional load error (`loadError` truthy): light error alert box (`role="alert"`, `--color-critical-bg`, `--color-critical-ink`, `border: 1px solid var(--color-critical-border)`) displayed directly below or replacing the primary action with message `loadError` and a **`Retry`** button (`onRetry` if provided). Disable **`Start game`** while `loadError` is present.
- **Explicit exclusions:** No timer, no navigation bar, no login, no mode selector, no leaderboard. Do **not** disclose any playable round location or credit the cover inside a spoilable badge on Home.

### 3.3 Loading (`phase === 'loading'`)

- **Driven by:** `GameHudProps` (`phase: 'loading'`, `roundNumber`, `totalRounds`, `remainingSeconds: null`, `canSubmit: false`). `SceneViewer` and `CampusMap` remain **mounted** behind/in the dock so both can load and invoke `onReady(roundToken)`.
- **Visuals:**
  - Deep navy placeholder canvas (`--color-navy-950`) with a subtle centered status card (`--color-hud-surface`, `--radius-lg`, `padding: var(--space-5) var(--space-6)`):
    - Spinner icon (static compass icon under reduced motion)
    - Heading: **`Round {roundNumber} of {totalRounds}`**
    - Status message: **`Loading photo and campus map…`** (or **`Loading round {roundNumber}…`**)
  - Top-right HUD pill shows **`Round {roundNumber} of {totalRounds}`** and timer placeholder **`—:—`** (with `aria-label="Timer starts when ready"`). Never show a ticking `2:00` countdown while loading.
  - Bottom-left scene controls: rendered disabled (`aria-disabled="true"` / `disabled`) so layout does not jump when entering `guessing`.
  - Bottom-right dock: map frame shows calm navy/ice loading shimmer (static when reduced motion) with attribution space preserved; prompt card reads **`Pin where you started`**; submit button is **`Submit guess`** in disabled state (`disabled`, `--color-action-disabled-bg`).
- **Behavior:** No countdown runs. If loading fails or hits `LOAD_TIMEOUT_MS` (12 s), transition to the recoverable error banner (§3.7).

### 3.4 Guessing (`phase === 'guessing'`)

- **Driven by:** `GameHudProps` (`roundNumber`, `totalRounds`, `remainingSeconds`, `isWarning`, `isCritical`, `isWalk`, `isFallback`, `canResetScene`, `hasPin`, `mapExpanded`, `canSubmit`, `fallbackMessage`, `stepError`, `pinFeedback`, `error`).
- **Top header:**
  - Left: Compass mark + `AGGIEGUESSR` (with subtle top gradient scrim `--color-scrim-top` behind).
  - Right: Pill capsule (`--color-hud-surface`, `--radius-pill`, `border: 1px solid var(--color-hud-border)`, `--shadow-hud`):
    - Round readout: **`Round {roundNumber} of {totalRounds}`**
    - Vertical hairline divider
    - Timer readout: formatted `M:SS` (`Math.max(0, Math.ceil(remainingSeconds))` — e.g. `2:00`, `1:59`, …, `0:01`, `0:00`), `tabular-nums`, clock icon (`aria-hidden="true"`).
    - **Default state (`> 30 s`):** `#FFFFFF` text.
    - **Warning state (`isWarning === true`, `≤ 30 s` and `> 10 s`):** `#FDE08D` text, `1.5px solid var(--color-warning-border)` pill border, warning triangle icon.
    - **Critical state (`isCritical === true`, `≤ 10 s`):** `#FCA5A5` text, `1.5px solid var(--color-critical-border)` pill border, subtle border/opacity pulse (disabled under `prefers-reduced-motion: reduce`).
    - **Once-only announcements:** Track a per-round announced ref (`{ roundNumber, warned: boolean, critical: boolean }`) inside the HUD screen so screen readers announce:
      - At first render with `isWarning && !isCritical`: `"30 seconds remaining."` (polite live region)
      - At first render with `isCritical`: `"10 seconds remaining."` (assertive or polite live region)
      - Reset flags whenever `roundNumber` changes (or on new run). Never re-announce every second tick.
- **Bottom-left scene controls:**
  - **Scene hint chip** (above controls, compact `--color-hud-surface` pill, `font-size: var(--text-sm)`):
    - When `isWalk && !isFallback`: show **`360° view`** badge; on the player's first walk in the run, show **`Explore nearby. Guess your starting spot.`** (can remain visible or dismiss gently after movement).
    - When `isFallback`: hide walk controls and display the fallback notice banner (**`360° unavailable. You can still guess from this photo.`** or `fallbackMessage` if provided).
  - **Control cluster:**
    - `+` button (`aria-label="Zoom in scene"`) and `−` button (`aria-label="Zoom out scene"`) in a joined vertical pill/rounded card (`44×44px` each).
    - Reset button (`disabled={!canResetScene}`, `onClick={onResetView}`):
      - For photos or fallback: crosshair icon, `aria-label="Reset view"` (title/tooltip `"Reset view"`).
      - For active walks (`isWalk && !isFallback`): compass/return icon + short label **`Back to start`** (`padding: 0 14px`, `min-height: 44px`).
  - **Step error** (`stepError` non-null): compact warning alert above bottom-left controls (`role="alert"`, `--color-warning-bg`, `--color-warning-ink`, border `--color-warning-border`), displaying `stepError` verbatim without hiding the scene or discarding the pin.
- **Bottom-right map dock:**
  - `CampusMap` sits inside the map frame; expand/collapse control button receives `ref={expandButtonRef}` and calls `onToggleMapExpanded`.
    - Compact label: **`Expand map`** (expand icon + text or compact icon with `aria-label="Expand map"` — prefer visible short label `"Expand"` with full `aria-label="Expand map"`).
    - Expanded label: **`Collapse map`** with subtle `Esc` chip (`aria-label="Collapse map, Escape"`).
  - **Prompt card** (`--color-prompt-cream`, `--color-text-on-light`):
    - Primary line: **`Pin where you started`** (bold `15px–16px`).
    - Optional helper/feedback line (`pinFeedback`): e.g. out-of-bounds rejection warning in `--color-critical-ink` (`role="status"`), or subtle confirmation `"Pin placed · Click map to adjust"` when `hasPin`.
  - **Submit button:**
    - Label: **`Submit guess`**
    - Enabled iff `canSubmit === true` (and `error === null` for blocking errors).
    - Disabled styling: `--color-action-disabled-bg` (`#2A394A`), `--color-action-disabled-text` (`#E2E8F0`), `cursor: not-allowed`, no shadow. Pair with `title` / helper copy (`"Place a pin on the map to submit"` when `!hasPin`) so players understand why it is disabled.
    - Enabled styling: `--color-action` (`#0B57D0`), `--color-action-text` (`#FFFFFF`), `--shadow-cta`, hover `--color-action-hover`, active `--color-action-active`.

### 3.5 Reveal (`RevealPanelProps` + `phase === 'revealed'`)

- **Map & layout continuity:**
  - Keep `mapExpanded` **exactly as it was** when the round ended (do **not** auto-collapse or auto-expand).
  - Lock guessing interactions: `CampusMap` receives `revealResult={result}` and renders:
    - **You** marker (if `result.guessPoint !== null`): solid blue circle (`#0B57D0`, white ring)
    - **Start** marker: crimson 4-point compass diamond (`#B42318`, white ring, `#FFCF56` core dot)
    - Connector line (`#082443`, dashed) fitted with padding
    - Single combined label when both markers overlap
  - Timer displays the stopped value (frozen remaining time on `manual`, or `0:00` on timeout). Add subtle label `"Stopped"` or `aria-label="Timer stopped"` — no warning/critical pulsing.
  - Scene controls remain usable only to inspect/reset back to the original starting view (`canResetScene`); walk steps are locked or non-destructive (per viewer contract).
- **Reveal card placement:**
  - Compact map mode: docked at the lower-right column directly replacing the prompt + submit stack beneath the map frame (keeping the map visible right above it!). If the viewport is too short (`max-height: 600px`), allow the dock to stay scrolled or place the reveal card cleanly to the left of the map so **both markers on the map and the Next round button stay visible**.
  - Expanded map mode: floating card at bottom-right (`width: min(380px, calc(100vw - 2 * var(--hud-edge)))`, `bottom: var(--hud-edge); right: var(--hud-edge); z-index: var(--z-reveal-panel)`), white surface (`#FFFFFF`), `--shadow-panel`, `--radius-lg`, `border: 1px solid rgba(8,36,67,0.12)`.
- **Reveal card content (`RevealPanelProps`):**
  1. **Submission reason badge** (distinguishes all three `SubmissionReason` values):
     - `manual`: subtle slate/navy eyebrow **`Round {result.roundNumber} result`** (no error badge).
     - `timeout_with_pin`: warning badge (`--color-warning-bg`, `--color-warning-ink`) **`Time’s up · Submitted your last pin`**.
     - `timeout_no_pin`: critical badge (`--color-critical-solid`, `#FFFFFF`) **`Time’s up · No guess`**.
  2. **Lead readout (`<h2>`, `tabular-nums`, `--text-xl`, weight `750`, `--color-text-on-light`):**
     - When `result.distanceMeters !== null` (`manual` or `timeout_with_pin`):
       **`{fmt(result.distanceMeters)} m away · {fmt(result.points)} / 1,000 points`**
       (e.g. `32 m away · 988 / 1,000 points`)
     - When `result.reason === 'timeout_no_pin'` (or `result.distanceMeters === null`):
       **`0 / 1,000 points`** (paired directly beneath the **`Time’s up · No guess`** headline badge).
  3. **Starting place name:** **`{result.label}`** (`--text-lg`, weight `650`, `--color-text-on-light`). Prefix with quiet micro-label **`Started at`** (`--text-xs`, `--color-text-on-light-muted`) to reinforce camera-location scoring.
  4. **Marker legend (inline compact key):**
     - Blue circle dot + `You` (omitted if `guessPoint === null`) · Crimson diamond + `Start`
  5. **Optional camera-vs-subject note (`result.revealNote`):**
     - When present, tinted left-border callout (`border-left: 3px solid var(--color-navy-950)`, `--color-tint-ice`, `padding: 8px 12px`, `--text-sm`, `--color-text-on-light`). Explains e.g. camera bank vs. building across the water.
  6. **Optional asset credit (`assetCredit`):**
     - Small muted line (`--text-xs`, `--color-text-on-light-muted`):
       `Photo: {creator} · {license} · {edits}` with clickable links to `sourceUrl` (and `licenseUrl` if present), opening with `target="_blank" rel="noopener noreferrer"`.
  7. **Single primary action button (`<button type="button">`):**
     - Label: **`Next round`** when `!isLastRound`, **`See results`** when `isLastRound`.
     - **MUST receive programmatic focus on entry** (`useEffect` focusing button ref when reveal mounts / `result.roundId` changes).
     - Styled with `--color-action`, full card width, height `48px`, `--radius-md`.
     - Player has unlimited time to inspect; clicking calls `onAdvance()`.

### 3.6 Recap (`RecapProps`)

- **Props:** `results`, `totalScore`, `maxScore`, `credits`, `onReplay`.
- **Backdrop:** Full-viewport `--color-navy-950` (with subtle radial navy gradient lift at top). Document scrolls naturally if content exceeds viewport height.
- **Container:** Centered card column, `max-width: 50rem` (`800px`), `margin: 0 auto`, `padding: clamp(1.5rem, 4vw, 3rem) var(--space-5)`.
- **Content (exact order):**
  1. **Header:** Compass mark (`28px`) + `AGGIEGUESSR` wordmark + eyebrow **`Run complete`**.
  2. **Hero score block:**
     - Label: **`Total score`**
     - Score (`<h1>`, `--text-hero-score`, weight `800`, `tabular-nums`, white):
       **`{fmt(totalScore)}`** with muted suffix **`/ {fmt(maxScore)}`** (`--color-gold` highlight or `--color-text-on-dark-muted`).
     - Subtitle: `"{results.length} rounds completed"` (singular `"1 round completed"` for fixture mode).
  3. **Round breakdown table (`<table aria-label="Round results">`):**
     - Placed inside an elevated card (`#FFFFFF`, `--radius-lg`, `--shadow-panel`, `overflow-x: auto` wrapper for narrow zoom).
     - Rows **strictly in play order** (`results` array order, matching `result.roundNumber`).
     - Columns:
       - **Round** (`result.roundNumber`)
       - **Starting place** (`result.label` + subtle `Photo` / `360° walk` tag)
       - **Distance** (`"{fmt(result.distanceMeters)} m"`, or **`No guess`** when `result.reason === 'timeout_no_pin'` or `result.distanceMeters === null`; optionally append `(time’s up)` muted sub-tag for `timeout_with_pin`)
       - **Points** (right-aligned, `tabular-nums`, bold: `"{fmt(result.points)} pts"`, **`0 pts`** for unpinned timeout)
     - Footer row (`<tfoot>`): `Total` | — | — | **`{fmt(totalScore)} / {fmt(maxScore)}`** (bold, top border `2px solid var(--color-tint-ice)`).
  4. **Primary action:** Single prominent **`Play again`** button (`onClick={onReplay}`, `--color-action`, height `50px`, `min-width: 200px`, `--radius-md`). Placed clearly above or alongside the credits disclosure so the player does not have to scroll past long credits to replay.
  5. **Credits & attribution section (`<section aria-label="Photo and map credits">`):**
     - Heading: **`Credits & attribution`**
     - Lists every entry in `credits` (`CreditEntry`): `label`, `credit.creator`, `credit.license` (linked to `credit.licenseUrl` when present), `sourceUrl` link (`Source`), `credit.edits`, and `verifiedAt` date in muted text (`--text-sm`, `--color-text-on-dark-muted` on navy or inside a subtle dark-elevated card `--color-navy-900`).
     - Include map attribution reminder line (`Map data © OpenStreetMap contributors (ODbL)`).

### 3.7 Recoverable Error Banner (`error: AppError | null` & `phase === 'error'`)

- **Non-blocking degradation** (`scene_fallback`, `stepError`, `pinFeedback`):
  - `scene_fallback` / `fallbackMessage`: top-left below header or above bottom-left controls, `--color-warning-bg` / `--color-warning-ink`, icon + message (**`"360° unavailable. You can still guess from this photo."`**), no Retry required (player can still guess and submit!).
  - `stepError`: inline warning card above bottom-left walk controls, `role="alert"`, displays `stepError` verbatim + `Back to start` remains accessible.
  - `pinFeedback`: subtle line inside the prompt card (`role="status"`).
- **Blocking round/resource error** (`error` non-null with `phase === 'error'` or `asset_load` / `map_load` / `catalog_load` / `timeout_load`):
  - Positioned as a high-visibility floating card centered vertically/horizontally (`z-index: var(--z-banner)`, `max-width: min(480px, calc(100vw - 2 * var(--hud-edge)))`) when the scene/map cannot render, or top-center banner if part of the screen remains usable.
  - Surface: `--color-critical-bg`, border `1.5px solid var(--color-critical-border)`, ink `--color-critical-ink`, `--shadow-panel`, `--radius-lg`, `padding: var(--space-5)`.
  - `role="alert"` so screen readers announce immediately.
  - Icon (alert circle, `aria-hidden="true"`), bold title (`"Couldn’t load this round"` or code-specific title), body text (`error.message`).
  - **`Retry`** button (`onClick={onRetry}`, `--color-action`, `height: 44px`, `padding: 0 20px`) rendered whenever `error.retryable === true`.
  - Keep `Submit guess` disabled while a blocking error is active. Never show fabricated score or blank clue without explanation.

---

## 4. Keyboard Navigation, Focus Order & ARIA Specification

### 4.1 Visible Focus Rings

All interactive elements use `:focus-visible` with a **dual-ring** so focus stays unmistakably visible over dark navy, bright skies, white cards, and royal-blue CTAs:

```css
/* Dark, photo, or royal-blue surfaces */
button:focus-visible,
a:focus-visible,
[tabindex]:focus-visible {
  outline: var(--focus-ring-width) solid var(--focus-ring-color);
  outline-offset: var(--focus-ring-offset);
  box-shadow: 0 0 0 5px var(--focus-ring-outer);
}

/* Light card surfaces (prompt card, reveal panel, recap table) */
.surface-light button:focus-visible,
.surface-light a:focus-visible,
.surface-light [tabindex]:focus-visible {
  outline: var(--focus-ring-width) solid var(--focus-ring-on-light);
  outline-offset: var(--focus-ring-offset);
  box-shadow: 0 0 0 2px var(--color-white);
}
```

### 4.2 Tab Order by State

1. **Home:** `Start game` button → (if `loadError` present) `Retry` button.
2. **Loading:** Only non-disabled controls (none normally, or `Expand map` / `Retry` on error). Do not strand focus on a hidden element.
3. **Guessing (compact map):**
   1. Scene region / viewer controls (for 360° walk: navigable look controls and ground step buttons)
   2. Bottom-left scene controls: `Zoom in scene` (`+`) → `Zoom out scene` (`−`) → `Reset view` / `Back to start`
   3. `Expand map` button (`expandButtonRef`)
   4. Interactive map region (arrow keys pan, `+`/`−` zoom, `Pin map center` commits crosshair)
   5. Map attribution links
   6. `Submit guess` button (when enabled)
   7. `Retry` button (only if an error banner is visible)
4. **Guessing (expanded map):**
   - Keep the expanded overlay as a labeled landmark `<section aria-label="Expanded campus map">` (not a strict `aria-modal` trap that hides header/timer/submit).
   - Tab order: `Collapse map` button → Interactive map region + `Pin map center` → Map attribution links → `Submit guess` button.
   - Pressing **`Escape`** while `mapExpanded === true` collapses the map and **restores keyboard focus directly to `expandButtonRef.current`**.
   - **Shortcut scoping:** Arrow keys and `+`/`−` act on whichever region (`SceneViewer` or `CampusMap`) currently holds focus; global handlers MUST ignore keys when focus is inside an input, button (for Space/Enter), or link.
5. **Reveal:**
   - **On entry:** move focus immediately to **`Next round`** / **`See results`** button inside `RevealPanel`.
   - Remaining tab stops: asset credit link(s) (if present) → `Reset view` / `Expand map` / `Collapse map` → map region (read-only pan/zoom) → attribution links.
   - `Escape` still collapses an expanded map and returns focus to `expandButtonRef`.
6. **Recap:**
   - `Play again` button → Credit source/license links (in table/list order).
7. **Error Banner (blocking):**
   - Move focus to **`Retry`** (or the alert heading if not retryable) when a blocking error appears during loading so keyboard users can recover without hunting.

### 4.3 Live Regions (`aria-live`)

Keep live regions minimal and deterministic. Place visually hidden (`.sr-only`) announcement slots outside rapidly re-rendering subtrees:

| Event | Politeness | Exact Announcement | Frequency |
| --- | --- | --- | --- |
| Round enters `loading` | `polite` | `"Loading round {roundNumber} of {totalRounds}."` | Once per round load |
| Round becomes playable (`guessing`) | `polite` | `"Round {roundNumber} of {totalRounds} ready. 2 minutes remaining. Pin where you started."` | Once per round start |
| Timer hits `≤ 30 s` (`isWarning`) | `polite` | `"30 seconds remaining."` | **Once per round** |
| Timer hits `≤ 10 s` (`isCritical`) | `assertive` | `"10 seconds remaining."` | **Once per round** |
| Pin placed / moved | `polite` | `"Pin placed on map."` (or `pinFeedback`) | On user pin action |
| Pin rejected (out of bounds) | `polite` | `pinFeedback` verbatim | On rejected pin |
| Reveal (`manual`) | `polite` | `"{distanceMeters} meters away. {points} out of 1,000 points. Started at {label}."` | Once on reveal entry |
| Reveal (`timeout_with_pin`) | `polite` | `"Time’s up. Submitted your last pin. {distanceMeters} meters away. {points} out of 1,000 points. Started at {label}."` | Once on reveal entry |
| Reveal (`timeout_no_pin`) | `polite` | `"Time’s up. No guess. 0 out of 1,000 points. Started at {label}."` | Once on reveal entry |
| Blocking error / step error / fallback | `role="alert"` | Error message verbatim | Once on appearance |

### 4.4 Region Landmarks & Accessible Labels

- **Game screen root:** `<main aria-label="AggieGuessr round">`
- **Top bar:** `<header aria-label="Game status">`
- **Scene viewport:** `<section aria-label={sceneDescription}>` (uses round's non-spoiling asset `alt`!)
- **Scene controls:** `<div role="group" aria-label="Scene controls">`
- **Map dock:** `<section aria-label="Campus map">` (or `"Expanded campus map"` when expanded)
- **Reveal card:** `<section aria-label="Round result">`
- **Home root:** `<main aria-label="AggieGuessr welcome">`
- **Recap root:** `<main aria-label="Final results">`
- All decorative icons (compass SVG, clock icon, arrows, warning triangle) use `aria-hidden="true"`.
- Every button explicitly uses `type="button"`.

---

## 5. Reduced-Motion Rules (`prefers-reduced-motion: reduce`)

Add this block to `src/styles.css`:

```css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }

  .timer-pill--critical {
    animation: none;
    border-color: var(--color-critical-border);
    border-width: 2px;
  }

  .loading-spinner {
    animation: none;
    border-style: dashed;
  }
}
```

Behavioral requirements when `prefers-reduced-motion: reduce` matches:
- **Critical timer cue:** Rely on static high-contrast color (`#FCA5A5`), thicker crimson pill border (`2px`), and alert icon — never rely on flashing or pulsing to communicate urgency.
- **Map expand/collapse & Reveal panel:** Snap instantly with no slide, scale, or fade transition.
- **Button hover/active states:** Change background color instantly (`translateY` transforms disabled).
- **Loading state:** Replace spinning loader animation with static icon + text status.
- **Cross-module coordination:** Notify map/scene workers to check `window.matchMedia('(prefers-reduced-motion: reduce)').matches` and pass `animate: false` to Leaflet `fitBounds`/`panTo` and instant cuts in Pannellum transitions.

---

## 6. Concept Image → Real AggieGuessr Copy Replacements

The concept image ([campus-compass.png](../concepts/campus-compass.png)) is **illustrative only**. Replace every sample element, wording, and count with real AggieGuessr content and contract-driven values:

| Element in Concept Image | Concept Placeholder | Real AggieGuessr Copy / Behavior |
| --- | --- | --- |
| Top-left wordmark | `CAMPUS COMPASS` | **`AGGIEGUESSR`** (exact compass mark style retained) |
| Top-right circular badge | `14 / 32` | **`Round {roundNumber} of {totalRounds}`** + **`{M:SS}`** timer capsule (`Round 1 of 5 \| 2:00` in release; `Round 1 of 1 \| 2:00` in fixture) |
| Background photograph | Generic Gothic collegiate quad | Verified UC Davis outdoor photo or lazy-loaded 360° walk (cover photo on Home is separate from all playable rounds) |
| Bottom-left controls | `+` / `−` / target icon (unlabeled) | Labeled `+` (`Zoom in scene`), `−` (`Zoom out scene`), `Reset view` (photo) or `Back to start` (walk), plus `360° view` / first-walk hint chip |
| Lower-right map | Generic illustrated campus with single blue dot & no controls/credits | Real clipped local OSM GeoJSON Leaflet map, UC Davis campus labels (no target highlight before reveal), **`Expand map`** / **`Collapse map`** button, OSM attribution chip |
| Map scale bar | `0 100 500 ft` | Leaflet metric/campus-accurate scale bar matching scoring meters (`m`) if enabled |
| Warm cream prompt card | `Find the library and head there.` | **`Pin where you started`** (plus optional `pinFeedback` line) |
| Primary blue button | `SHOW ROUTE →` | **`Submit guess`** (disabled until valid pin + ready; changes to Reveal card with **`Next round`** / **`See results`** after submit/timeout) |
| Missing in concept | (absent) | Home screen, Loading screen, Reveal card, Recap table + credits list, Recoverable error banner, Timer warning/critical states, Focus rings |

---

## 7. Handoff Notes for the Frontend Screens Worker

1. **Keep `CampusMap` mounted across `loading` → `guessing` → `revealed` and compact ↔ expanded toggles.** Conditional unmounting breaks `onReady(roundToken)`, loses Leaflet zoom/pan/pin state, and triggers extra tile/GeoJSON reloads. Use CSS classes (`data-expanded="true"`) to transition between floating dock and fullscreen overlay.
2. **Use `Intl.NumberFormat('en-US')` for all counts, distances, and scores** (`1,000`, `5,000`, `1,020 m`) so Reveal and Recap stay consistent.
3. **Never hardcode `5` rounds or `2:00` in component copy.** Derive Home rules text from `roundCount` and `roundDurationSeconds`, and round counters from `roundNumber` / `totalRounds` (`1 of 1` must read naturally in fixture mode).
4. **Once-only timer threshold announcements.** Gate the 30 s and 10 s `aria-live` messages with a per-round ref (`roundNumber` keyed) — do not let React re-renders on every `remainingSeconds` tick spam assistive tech.
5. **Focus management:** Focus `Next round` / `See results` on reveal entry; restore focus to `expandButtonRef` when closing the expanded map (via button or `Escape`). Do not steal focus on routine timer ticks or pin drags.
6. **External credit links:** Always include `target="_blank" rel="noopener noreferrer"` on `credit.sourceUrl` and `credit.licenseUrl`.
7. **Overlay click passthrough:** Set `pointer-events: none` on the root HUD wrapper and `pointer-events: auto` on individual HUD cards/buttons so scene dragging and zooming work everywhere outside UI chrome.
8. **Zero external fonts or CDN assets:** Use `--font-sans` system stack so `npm run build` ships a fully self-contained static bundle.

---

## 8. Open Design Follow-Ups

- **Redesign Landing Page (`Home`) and Results Page (`Recap`)** *(deferred — flagged during M1 testing on 2026-12-26)*: Both screens currently feel too generic / "AI slop" visually. Plan a dedicated design pass to give them stronger character, typography, and layout tailored to UC Davis and AggieGuessr while keeping the existing contracts (`HomeProps`, `RecapProps`), accessibility, and zero-external-asset constraints.
