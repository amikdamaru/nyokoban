# NYOKOBAN — Asset Manifest

Every file below exists in the repository and is loaded by the game; the end-to-end test checks this.

To regenerate the PNGs from `reference/`, run `npm run assets` (script: `tools/process-assets.mjs`).

## How the assets were made

- **No AI image generation was used.** No image-generation tool, MCP server, or API was available in the build environment.
- **Raster sprites** were cut from your reference images with a scripted pipeline (sharp):
  1. Background removal.
  2. Anti-aliased edge alpha.
  3. Crop to the measured alpha bounds.
  4. Uniform fit into a 128×128 tile.
  5. Optimised PNG.
- **Simple UI and effect assets** are hand-written SVG in the same style.
- **Wall tiles:** the panel boundaries were measured automatically by detecting the dark seam lines in `ref-board-walls.png`. They were not cropped by eye.

## Sprites

| File | Purpose | Size | Source / processing |
|---|---|---|---|
| `public/assets/player/bulldozer-north.png` | Player sprite. Base orientation north; rotated 0/90/180/270° in game | 128×128 RGBA, 15.5 KB | `ref-bulldozer.png`: background and drop shadow removed, **rotated 180°** (the reference faces south), fitted to 86 % height |
| `public/assets/boxes/crate.png` | Crate on plain floor | 128×128 RGBA, 17.0 KB | `ref-box.png`: background removed, fitted to 86 % |
| `public/assets/boxes/crate-on-target.png` | Crate standing on a target (dedicated sprite) | 128×128 RGBA, 15.7 KB | `ref-box-on-target.png`: background removed, fitted to 86 % (same footprint as the crate) |
| `public/assets/targets/target.png` | Bullseye target overlay on the floor | 128×128 RGBA, 12.8 KB | `ref-target.png`: grey background removed, fitted to 74 % |
| `public/assets/walls/wall-plate.png` | Wall: corner, junction, isolated, or thick (centre) | 128×128 RGB(A), 13.9 KB | `ref-board-walls.png` panel at x14 y15, 162×174, on a seam |
| `public/assets/walls/wall-horizontal.png` | Wall: horizontal run with hazard stripe | 128×128, 14.0 KB | `ref-board-walls.png` panel at x194 y15, 152×172 |
| `public/assets/walls/wall-vertical.png` | Wall: vertical run with hazard stripe | 128×128, 13.1 KB | `ref-board-walls.png` panel at x14 y208, 157×178 |

## UI, effects, decorations

| File | Purpose | Size | Source |
|---|---|---|---|
| `public/assets/ui/crown.svg` | Crown counter and victory reward | 64×54 vector, 0.9 KB | Hand-made SVG (pastel yellow, charcoal outline) |
| `public/assets/effects/sparkle.svg` | Sparkles in the victory animation | 32×32 vector, 0.3 KB | Hand-made SVG |
| `public/assets/decorations/hazard-stripe.svg` | Hazard band under the header | 40×20 vector, 0.2 KB | Hand-made SVG (colours from the wall reference) |
| `public/assets/ui/icon-192.png` | PWA icon (`any`) | 192×192, 30 KB | Composite: north-facing bulldozer sprite on floor grey with hazard bands |
| `public/assets/ui/icon-512.png` | PWA icon (`any`) | 512×512, 148 KB | Same composite |
| `public/assets/ui/icon-maskable-512.png` | PWA icon (`maskable`, full bleed, safe zone respected) | 512×512, 109 KB | Same composite |
| `public/assets/ui/apple-touch-icon.png` | iOS home-screen icon | 180×180, 19 KB | Same composite |
| `public/assets/ui/favicon-48.png` | Browser tab icon | 48×48, 3 KB | Same composite |

## Audio

| File / source | Purpose | Notes |
|---|---|---|
| `public/assets/audio/bgm.mp3` | Looping background music (volume 10.4 %) | Provided by the project owner (no licence required). About 3.0 MB, precached for offline play. Starts on the first tap or key press, because browsers block autoplay. Pauses when the app is hidden. |
| `src/audio.js` (Web Audio synthesis, no files) | Sound effects | Walk and push onto plain floor: the same low engine putt. Push onto a target: thud and two-note clink. Win: rising arpeggio and sparkle. Deadlock (only when one first appears): descending "uh-oh". Reset: downward whoosh. Undo: upward blip. |

A speaker button between UNDO and RESET mutes and unmutes all sound. The choice is saved in `localStorage` under `nyokoban.settings.v1`.

## Drawn in code (no bitmap)

| Element | Where | Notes |
|---|---|---|
| Floor and dashed grid | `src/render.js` → `drawStatic()` | `#A4A6B0`, translucent white dashes on every floor-cell edge, scaled to the real cell size |
| Deep wall fill / board frame | `src/render.js` | Seam colour `#2A1E1E` |
| D-pad, buttons, dialogs | `src/styles.css` | CSS only |

`public/assets/floor/README.md` explains why the floor folder has no image.

## Spec items not produced as separate bitmaps

| Spec item | Status |
|---|---|
| Wall junction | Uses `wall-plate.png`. The reference has no T or cross piece, and inventing one would break "do not redesign". |
| Wall centre | Uses `wall-plate.png` when the wall touches floor. Walls that touch no floor use the seam colour. |
| AI-generated variants | Not made. No image-generation integration was available. If you provide an image-generation tool, new variants can be generated from `reference/` and dropped in under the same names. |
