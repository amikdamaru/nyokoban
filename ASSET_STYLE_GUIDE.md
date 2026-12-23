# NYOKOBAN — Asset Style Guide

The visual standard for every NYOKOBAN asset. It comes from the five reference images in `reference/`. Those originals are never modified.

| Reference file | Content |
|---|---|
| `reference/ref-bulldozer.png` (220×333) | Player bulldozer |
| `reference/ref-box.png` (369×359) | Wooden crate |
| `reference/ref-box-on-target.png` (1254×1254) | Crate in the "on target" state |
| `reference/ref-target.png` (1254×1254) | Bullseye target on grey floor |
| `reference/ref-board-walls.png` (1161×1354) | Sample board: walls, floor grid, objects |

## 1. Colour palette

Hex values were sampled from the reference pixels.

| Role | Hex | Notes |
|---|---|---|
| Floor | `#A4A6B0` | Flat industrial grey |
| Grid line | `rgba(255,255,255,.55)` | Thin, dashed, translucent |
| Wall panel (metal) | `#C9C8CE` / `#B9B8C0` | Light metal plates |
| Wall band (dark metal) | `#5A5A66` | Behind the hazard stripes |
| Hazard yellow | `#F5C518` | Industrial yellow |
| Seam / board frame | `#2A1E1E` (sampled `rgb(40,25,24)`) | Gaps between wall panels, deep wall fill |
| Outline | `#2E2626` (sprites `rgb(52,36,34)`) | Charcoal / dark brown |
| Bulldozer body | `#F7D55C` | Pastel yellow |
| Bulldozer tracks | `#6A6A72` | Dark grey |
| Glass | `#7CC3EA` | Light blue |
| Beacon | `#F08A3C` | Orange rotator |
| Direction marker | `#E23B2E` | Red triangle on the blade |
| Crate wood | `#F2B276` / `#E9A060` | Light pastel wood |
| Crate-on-target frame | `#F2675A` | Red-coral frame and corners |
| Target | `#E8463C` + `#FBF3F0` | Red / white concentric rings |
| Page background | `#F3EEE7` | Warm cream |
| Main text | `#2E2A2A` | Dark charcoal |

Do not add new saturated colours. UI accents may use only the hazard yellow, the bulldozer yellow, the target red, and a soft green for "completed" (`#CDEBD6`).

## 2. Outline thickness

- **Sprites:** a dark outline of about 4–5 % of the object's width. On a 128 px tile that is about 5–6 px, or about 3 px at 64 px.
- **Wall tiles:** each panel sits on a dark seam. The seam takes 5 px of each 128 px tile edge (10 px between two neighbouring tiles), which matches the reference's 14–17 px gaps at its scale.
- **UI:** buttons and dialogs use a 2.5–3 px charcoal border and a 3 px solid bottom "drop" shadow (`0 3px 0 #2E2626`).

## 3. Shading style

- Flat colour fills plus one lighter highlight band and one darker band per surface.
- No gradients, glows, or realistic lighting. No texture noise.
- Every object uses the same shading depth. If one asset is flat, none may be realistic.

## 4. Top-down perspective rules

- Everything is viewed straight down at 90°. No side faces, isometric angle, or vanishing point.
- **Bulldozer:** shows the roof, tracks on both sides, and the blade. No cab sides are visible.
- **Crates, target, and walls:** drawn as plan views.
- **Rotation:** the base bulldozer sprite faces **north**. Directions are made by rotating it: N 0°, E 90°, S 180°, W 270°.
  - The reference faced south (blade and red triangle at the bottom), so the processed sprite was rotated 180°. This is noted in the manifest.

## 5. Object proportions (inside one cell)

| Object | Footprint in cell | Notes |
|---|---|---|
| Bulldozer | 86 % of cell height, about 59 % of width | Keeps the reference aspect ratio (no stretching) |
| Crate / crate on target | 86 % of the cell, square | Both states are exactly the same size, so swapping them never shifts the crate |
| Target | 74 % diameter | Smaller than the crate, so a crate fully covers it |
| Wall tile | 100 % of the cell | 5 px seam on every edge of a 128 px tile |

## 6. Tile dimensions

- **Logical tile:** 64×64 px. Files are stored at **128×128 px (@2x)** so they stay sharp on high-DPI phones.
- **Rendered cell size:** `min(64, fit to screen)`. Maps of 12–24 cells are scaled proportionally. Square cells and aspect ratios are always kept.
- **Floor:** not a bitmap. It is drawn on the board canvas: a `#A4A6B0` fill plus a dashed grid, with dash length cell/10 and line width max(1 px, cell/36).

## 7. Naming convention

`public/assets/<category>/<object>[-<state|variant>].png`, all lowercase kebab-case. Examples:

- `player/bulldozer-north.png`
- `boxes/crate.png`, `boxes/crate-on-target.png`
- `walls/wall-plate.png`, `walls/wall-horizontal.png`, `walls/wall-vertical.png`
- `ui/icon-192.png`, `ui/icon-maskable-512.png`

## 8. Transparency and background

- **Transparent (RGBA) backgrounds:** the bulldozer, crates, target, and crown.
  - The reference backgrounds and the bulldozer's soft drop shadow were removed with a flood fill from the image border, bounded by the dark outline.
  - The edge pixels get alpha from their darkness, so outlines stay anti-aliased with no white or grey halo.
- **Opaque:** wall tiles, because the seam colour is part of the tile. They are square and edge-to-edge.
- **Not flood-filled:** a pixel enclosed inside an outline is never treated as background.

## 9. Visual consistency rules

1. Never redesign an object. Change size only by uniform scaling. Rotation is used only for the bulldozer's facing.
2. Every sprite has the same outline colour and similar outline weight.
3. Wall tiles use only the three measured reference panels:
   - **Plate:** corners, junctions, isolated walls, and thick walls.
   - **Horizontal hazard panel:** horizontal runs.
   - **Vertical hazard panel:** vertical runs.

   Deep walls that touch no floor are filled with the seam colour, so the board does not become noisy.
4. The wall panels are 152–162 × 172–178 px in the reference. Making them square stretches them by 6–13 %. This was preferred to cropping, which would cut off the panels' top and bottom strips.
5. A crate on a target uses the dedicated `crate-on-target.png` sprite, never a CSS filter.
6. The target lives on the static layer, so it never disappears when objects move.
7. Layer order: floor → grid → target → walls → crates → bulldozer.
8. New UI icons (crown, sparkle, hazard band) follow the same rules: flat pastel fill, charcoal outline, no gradients.
