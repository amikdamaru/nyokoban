# NYOKOBAN

**Industrial Warehouse Puzzle.** Classic Sokoban: drive a little pastel-yellow bulldozer, seen from straight above, and push every crate onto a bullseye target.

- 1,000 tight stages made by NYOKOBAN's own generator, in 10 tiers of 100. Rooms are cramped, so many pushes are fatal, and every stage is verified solvable.
- Unlimited undo, reset, and crowns for each stage you complete.
- Installable PWA that plays fully offline.

There is no backend, no login, and no external requests while you play. Plain HTML, CSS, and ES modules, with no build step. Node is used only for the dev tools.

## Run it

**XAMPP (already set up):** start Apache and open **http://localhost/nyokoban/**.

**Without XAMPP:**

```bash
npm install          # dev tools only (sharp, puppeteer-core)
npm run serve        # http://localhost:8080/
```

## Install on Android

Installing a PWA, and offline mode, need a **secure origin**: HTTPS or `localhost`. Plain `http://192.168.x.x/...` on your LAN will load the game, but Chrome will not install it or cache it offline. Pick one option:

1. **USB port forwarding (quick, no hosting):**
   1. Enable USB debugging on the phone and connect it to the PC.
   2. On the PC, open Chrome at `chrome://inspect/#devices` → **Port forwarding** → add `8080` → `localhost:80` and tick "Enable port forwarding".
   3. On the phone, open Chrome at **http://localhost:8080/nyokoban/** (with `npm run serve`, forward to `localhost:8080` and open `http://localhost:8080/`).
   4. Wait a few seconds so the service worker can cache everything (about 0.6 MB).
   5. Chrome menu ⋮ → **Install app** (or *Add to Home screen*).

   After installing, the phone no longer needs the PC. The game runs offline from the home screen in standalone mode.
2. **Any HTTPS static host** (GitHub Pages, Netlify, Cloudflare Pages, and so on): upload `index.html`, `manifest.webmanifest`, `sw.js`, `src/` and `public/`. Open the HTTPS URL on the phone, then ⋮ → **Install app**.
3. *(Testing only)* On the phone, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure` and add your LAN URL.

## Controls

| | |
|---|---|
| Swipe on the board | The only touch control: one move per swipe, however long the swipe |
| Arrow keys / WASD | Move |
| `Z` or `Ctrl+Z` | Undo |
| UNDO / RESET (under the board) | Unlimited undo; reset asks for confirmation |
| Speaker button (between UNDO and RESET) | Mute or unmute the music and sound effects |
| Crowns (left) / "Stage N" (right), under the title | Crown count / opens the stage picker |
| Status panel (above the board) | `MOVES` · `TIER n · k KOTAK` · `⏱ mm:ss`. The timer starts when the stage opens, restarts on reset, stops at victory and pauses while the app is hidden. On a deadlock the panel turns into the warning, so the layout never moves |
| "Lihat Kunci Jawaban" (bottom of the screen) | Asks for confirmation, then resets the stage and reveals the verified solution. The next instruction is highlighted in bold and moves along as you follow it; undo moves it back; RESET hides the key again; any deviating move turns the whole key red until you close and reopen it. The box is always shown, so the board never moves |

## How crowns and progress are saved

Progress is stored in `localStorage` under the versioned key **`nyokoban.save.v2`**. (v1 belonged to the old Emulated stage set; it is removed automatically.)

```json
{ "v": 1,
  "completed": ["nyk:NYK-0001", "nyk:NYK-0002"],
  "highestUnlocked": 3,
  "lastPlayed": 3,
  "inProgress": { "key": "nyk:NYK-0003", "history": "llUrdD" } }
```

**Crowns**
- The crown count is **the number of unique stage keys in `completed`**. It is computed from that list, never stored as a separate counter.
- Replaying a stage you already completed finds the key already present, so it adds no crown.
- Undo and Reset never touch the store.

**Unlocking**
- Completing stage *N* sets `highestUnlocked = max(highestUnlocked, N+1)`.
- Stages up to `highestUnlocked` can be played. Later stages are locked.

**Resuming**
- After every move, the current stage's move history is saved as a compact string: lowercase letters for walks, uppercase for pushes.
- When you reopen the app, that stage is replayed from the original map, so you continue exactly where you left off, with undo still available.

**Robustness**
- Corrupt or invalid data is sanitised. If it cannot be read, the app falls back to a fresh save, so it always opens.
- Clearing the browser or site data erases progress.

## Level data: tight, verified-solvable stages

The first version used the Emulated dataset, but measurements showed it could not deliver tight puzzles:
- Every level in a tier had exactly the same floor area.
- Higher tiers were *roomier* (9 → 15 floor cells per crate).
- 0 of 4,200 levels were cramped.

So the game now ships its own generated set.

**How a stage is made** (`tools/generate-levels.mjs`, `tools/lib/`):
1. **Room.** A small, cramped room (7–10 cells per side, about 4.5–8 floor cells per crate), dug either as a twisting random walk or as a "warehouse" rectangle filled with wall blocks.
2. **Targets.** Several target placements are tried; the one giving the longest puzzle is kept.
3. **Exhaustive reverse search.** Crates are pulled backwards from the solved position until every solvable configuration has been visited. The start position is one of the states furthest from the solution, which makes it solvable by construction. Rooms where the search cannot finish are discarded.
4. **Independent forward solve.** A separate search solves the start position. It must reach the same optimal push count.
5. **Engine replay.** That solution is replayed in the real game engine and must end solved.
6. **Risk.** Along the optimal line, it counts how many of the available pushes would make the stage unsolvable.
7. **Selection.** The 1,000 hardest of about 9,500 candidates are kept, ranked by optimal pushes × (0.6 + risk) + crate switches, and ordered easiest → hardest.

**Final validation** (`npm run validate`, re-run on the shipped files): 1000/1000 pass all of these:
- structure;
- the stored solution solves the stage in the engine;
- a fresh solver run solves it again with the same optimal push count;
- no false deadlock warning along the solution;
- no duplicate maps.

**Stats**
- 3–6 crates per stage.
- 20–61 optimal pushes (median 28).
- Median 5.6 floor cells per crate.
- Along the optimal line, a median of about 47% of available pushes are fatal.

The maps (`tier-<n>.json`) contain no solutions. The answer keys are shipped in separate files (`solutions-<n>.json`) and are only downloaded when the player taps **Lihat Kunci Jawaban**. `npm run validate` checks that every shipped key matches the verified solution.

The raw Emulated dataset and its old scripts are kept in `dataset/raw/` and `tools/legacy/` for reference. They are not shipped.

## Project layout

```
index.html               app shell
manifest.webmanifest     PWA manifest
sw.js                    service worker (generated: precache + content-hash version)
.htaccess                Apache MIME types, no-cache for sw.js, hides dev folders
src/
  main.js                bootstrap + SW registration
  app.js                 controller: stages, victory, crowns, HUD, dialogs
  render.js              canvas static layer + animated DOM sprites
  input.js               keyboard + swipe
  storage.js             localStorage progress (versioned, sanitised)
  levels.js              local level loader
  version.js             generated build id
  styles.css
  core/engine.js         Sokoban rules, undo, deadlock detection (pure, also runs in Node)
  core/level.js          Boxoban parser / validator
public/
  assets/{player,boxes,targets,walls,floor,decorations,ui,effects}/
  levels/index.json, tier-1..10.json
reference/               your original reference images (untouched)
dataset/generated/       generated levels + solutions (dev only, not served)
dataset/raw/             old Emulated dataset (legacy, not shipped)
tools/                   asset pipeline, level build/validate, tests, SW builder, dev server
ASSET_STYLE_GUIDE.md, ASSET_MANIFEST.md
```

## Developer commands

```bash
npm run assets     # reference/ -> public/assets (sprites, wall tiles, icons)
npm run generate   # generate tight levels (10 min on 8 cores) -> dataset/generated/levels.json
npm run levels     # dataset/generated -> public/levels (+ dev-only solutions.txt)
npm run validate   # every stage: engine replay + fresh independent solve + optimal-push match
npm test           # engine / storage / parser unit tests
npm run sw         # regenerate sw.js precache list + version  (run after ANY app file change)
npm run e2e        # headless Chrome end-to-end test against http://localhost/nyokoban/
npm run build      # all of the above except e2e
```

**Updates:** `sw.js` embeds a hash of every app file. After changing anything, run `npm run sw`. Installed copies then download the new version on their next online launch, delete the old cache, and reload once.
