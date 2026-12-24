# Performance log

Numbers against the budgets in `CLAUDE.md` §8, measured once per phase. Release builds only; debug numbers are not
representative.

## 2026-12-21: Phase 1A (MacBook Air, Apple silicon, macOS 27)

| Metric | Budget | Measured | Status |
|---|---|---|---|
| Installer size (`.dmg`) | < 20 MB | **2.3 MB** (app bundle 5.3 MB, binary 5.4 MB) | ✅ |
| PTY pipeline throughput (headless, `cat` 100 MB through PTY + reader + batcher + flow control) | no UI freeze | **188 MB/s**: 106 MB in 0.56 s, 1,602 batches of ~64 KB | ✅ core is not the bottleneck |
| Batcher alone (criterion, 100 MB in 64 KB reads) | — | 1.55 ms per 100 MB (~63 GiB/s) | ✅ |
| Key press → echo parsed (bench overlay, release build) | < 10 ms | p50 **8 ms** over 4 keystrokes (window in background: noisy) | ⚠️ re-measure frontmost |
| Cold start → first prompt on screen | < 300 ms | first PTY output parsed **177 ms** after webview load (process start → webview load not yet measured) | ⚠️ partial |
| Frame time while scrolling / during 100 MB `cat` | < 16 ms | **not measured**: WebKit pauses animation frames for a window that is not frontmost, and the window could not be kept in front without taking over your screen | ❓ see `docs/QUESTIONS.md` |
| Idle memory, one tab | < 80 MB | **157–228 MB** with WebGL, **140–142 MB** with xterm's DOM renderer (window visible, 3 runs each; Lumen's own process 28–32 MB) | ❌ see below |

### Idle memory: the budget conflicts with the WebView architecture

Physical footprint (`footprint -p`) 12 s after launch, one idle zsh tab, release build, three runs per variant:

| Variant | Window | Total | lumen | WebKit GPU | WebKit WebContent | WebKit Networking |
|---|---|---|---|---|---|---|
| WebGL (shipped) | visible | 157, 159, 228 MB | 30–32 | 27, 27, 108 | 83–93 | 6–7 |
| DOM renderer | visible | 140, 140, 142 MB | 30–31 | 59 | 45–46 | 6 |
| WebGL | launched hidden (never drawn) | 99–106 MB | 28–29 | 14–16 | 51–54 | 6–7 |
| DOM renderer | launched hidden | 74 MB | 28 | 10 | 30 | 6 |

- Lumen's own Rust process stays around 30 MB. The rest is WebKit's helper processes, which every Tauri app on macOS
  pays for.
- WebGL's GPU process varies a lot between runs (27 vs 108 MB), so the WebGL-vs-DOM saving is between about 15 and
  85 MB, not a fixed number.
- Even a window that has never been drawn costs about 74 MB, so < 80 MB for a visible window isn't reachable with
  a WebView UI. Rule 6 in §10 says not to weaken a budget quietly, so this is reported as a trade-off:

1. Keep WebGL: fastest rendering, ~160–230 MB.
2. Start with the DOM renderer and switch to WebGL only under heavy output: ~140 MB idle, more code.
3. Change the budget to "Lumen's own process < 80 MB" and track WebView memory separately.

Recommendation: 3 now, with 2 tried in Phase 6. Windows (WebView2) idle memory is logged by CI (report only). First reading (CI run 50743558632,
debug build, `windows-latest`): **511 MB working set** in total. `lumen.exe` is 34 MB; the rest is six
`msedgewebview2.exe` processes (109 + 110 + 87 + 37 + 19 + 9 MB). Working set counts pages that are shared
between those processes, so it overstates the real cost; private bytes will be logged once there is a
release build in CI (Phase 6). Either way, WebView2 alone is over the 80 MB budget.

How measured: throughput with `cargo run --release -p lumen-pty --example cat_bench -- <file>`; batcher with
`cargo bench -p lumen-pty`; memory with the steps above.


## 2026-12-21: Phase 1B (same Mac, release build)

| Metric | Budget | Measured | Status |
|---|---|---|---|
| Installer size (`.dmg`) | < 20 MB | **3.5 MB** (app bundle 7.5 MB; +1.2 MB from bundled SQLite, fonts, Radix) | ✅ |
| Launch → first shell running | < 300 ms to a usable prompt | **410–470 ms** warm via `open` (5 runs after the first; first run 820 ms with a cold disk). Run directly (no LaunchServices): 340–470 ms. Includes restoring a 2-pane session | ❌ over budget |
| Session save, serialize | < 16 ms frame | **≈4 ms** per pane of 1,000 coloured lines; only panes whose output changed are re-serialized, each in its own task | ✅ |
| UI bundle | — | 864 KB JS (246 KB gzip) at startup + 65 KB settings sheet loaded on demand | — |

Measured as time from launch until the first shell process exists (`pgrep`), so it excludes the shell's own
startup and the first paint. Phase 1A only measured the part after the webview loaded (177 ms), so this is the first
end-to-end number, not a regression we can attribute.

**Already done in 1B:** the settings sheet is lazy-loaded, and settings, profiles and the saved session load in
parallel before the first terminal opens.

**Levers left (Phase 6 perf pass, profile first):**
1. Open the first terminal before settings arrive (default look, then restyle). Saves one IPC round trip, but risks a
   visible flash of the default theme.
2. Split xterm's WebGL addon out of the startup bundle and attach it after the first prompt.
3. Show the window only after the first paint (no white frame), and check how much is WebKit process launch
   (outside our control) with Instruments.


## 2026-12-21: Phase 1C (same Mac, release build)

| Metric | Budget | Measured | Status |
|---|---|---|---|
| Installer size (`.dmg`) | < 20 MB | **5.2 MB** (app bundle 11.3 MB; +1.7 MB mostly russh + ring crypto, keyring, global shortcut) | ✅ |
| Launch → first shell running | < 300 ms | **426–532 ms** warm via `open` (5 runs after a cold first run of 1,478 ms), 3-tab session restored | ❌ over budget (unchanged lever list above) |
| UI bundle | — | 908 KB JS (258 KB gzip) at startup; addon-search 32 KB, addon-image 56 KB and settings 66 KB load on demand | — |
| PTY throughput with the search mirror | no slowdown | 207–227 MB/s vs 188 MB/s before; mirror skipped 0 of 1,602 batches | ✅ |

Startup is ~50 ms slower than 1B's 410–470 ms at the top end; the extra work at launch is one more IPC call
(saved SSH hosts, in parallel) and a larger binary. Not profiled yet: the Phase 6 perf pass owns startup.

## 2026-12-21: Phase 2 (same Mac; benches in release mode)

| Metric | Budget | Measured | Status |
|---|---|---|---|
| Marker parser (`cargo bench -p lumen-shell-integration`) | no slowdown | ≈1.5 GiB/s on 64 MB of coloured output; a chunk with no ESC is passed through without a copy | ✅ |
| PTY throughput, parser + block tracker + history writer on | no slowdown | **203–213 MB/s** (`cargo run --release -p lumen-blocks --example cat_history -- <100 MB file>`, the whole file inside one recorded command) vs 216–227 MB/s without the tracker in the same session | ✅ |
| History search, 100,000 commands (`cargo bench -p lumen-storage`) | < 50 ms | newest page 0.02 ms · common word 8 ms · two words with prefix 0.5 ms · rare word in output 0.02 ms · folder + failed 0.4 ms | ✅ |
| Prune check after each history write, 100,000 commands | — | 4.5 ms (sums the stored sizes; runs on the writer thread at most every 250 ms) | — |
| Database size | — | 10,000 commands with typical output (avg 0.75 KB saved, 2 % at the 32 KB cap) = **10 MB**; at the 100 MB output cap expect ≈ 140 MB | — |

How the work is placed: markers are parsed on each pane's batcher thread (one pass, no allocation when a chunk has
no ESC); the tracker only copies output while a command runs, into a head (16 KB) + tail (16 KB) buffer; escape
stripping and SQLite writes happen on the history writer thread behind a bounded queue (4,096 commands), which
drops rather than stalls the output thread when full. In the UI, blocks are drawn on one overlay per pane, at
most once per frame, only for blocks in view (binary search over the block list).

Shell start with the hooks (`<shell> -i -c exit`, empty HOME, median): zsh 13.6 → 14.1 ms, bash 8.5 → 10.0 ms. This
leaves out what the hooks do at the first prompt. Launch → first shell was not re-measured in Phase 2.

In the app (debug build, window in the background, hooks and history on): `cat` of the 100 MB file took 2.7 s, and
eight in a row (800 MB, one block) kept repainting with the running bar and sticky header up. Frame times were not
recorded. The file's line numbers repeat 0–255, so ending on "255" is the real end, not lost output.

## 2026-12-22: Phase 3, startup (same Mac, release build)

Launch → **first prompt drawn by the shell** (isolated home, plain `.zshrc`, `open -g`, 7 warm runs): 376–442 ms, median
383 ms. Earlier phases timed "first shell process exists", so the numbers don't compare directly. Budget: 300 ms, ❌.

Where a typical warm start goes (ms from `main()`):

| Point | At | What happens before it |
|---|---|---|
| Tauri built | 50 | AppKit, menus |
| Our `setup` runs | 150 | Window and WKWebView created |
| UI code runs | 270 | WebKit process start, 900 KB of JS loaded |
| Terminal mounted | 290 | Settings, profiles and session loaded (10 ms) |
| Shell started | 315 | xterm opened (7 ms), WebGL (7 ms), spawn (10 ms) |

About 270 ms is spent before any UI code runs, so nothing in the UI can reach 300 ms. Attaching WebGL after the first
prompt was planned and dropped: it saves 7 ms, and the DOM and WebGL renderers can disagree on cell width, which would
resize the terminal under the first prompt. What is left to try, with the trade-off, is in `docs/QUESTIONS.md` 11.

## 2026-12-22: Phase 3, end of phase (same Mac, release build)

| What | Measured | Budget |
|---|---|---|
| Launch → first prompt, 9 runs each, builds alternating | before Phase 3: median 371 ms (365–465); after: 383 ms (337–464) | 300 ms ❌, as before |
| Key → painted in the input box (Chrome, 60 Hz, mock core), median / p95 | 11 / 20 ms; with suggestions 12 / 20 ms; deleting 19 / 21 ms | 10 ms, see below |
| The same for a bare `<input>` | 7 / 19 ms | |
| Autocomplete in the core, per key | 0.03–0.7 ms (`cat fil` in a 1,000-file folder is the slowest) | 5 ms ✅ |
| `cat` of 100 MB, box and history on, window hidden | 3.6 s | no freeze (frames not recorded) |
| App, compressed (`tar.gz`) | 5.5 → 8.4 MB | 20 MB installer ✅ |
| App binary | 11.9 → 20.1 MB, of which command data 5.0 MB | |

The two startup ranges overlap, so a real difference would be small. Key times include waiting for the next frame (up to
16.7 ms at 60 Hz), so not even an empty text field meets 10 ms at p95. The box adds about 4 ms at the median and nothing at p95.
Not measured: key times in WebKit, the engine the macOS app uses.

## 2026-12-22: Phase 4, end of phase (same Mac, release build)

| What | Measured | Budget |
|---|---|---|
| Launch → first prompt, 11 runs each, Phase 3 and Phase 4 builds alternating | Phase 3: median 450 ms (426–454); Phase 4: 448 ms (441–491) | 300 ms ❌, unchanged by this phase |
| Key → painted in the input box (Chrome, 60 Hz, mock core), median / p95, both UIs taking turns | Phase 3: 15.0 / 20.0 ms; Phase 4: 14.3 / 20.6 ms | 10 ms ❌, unchanged |
| The same at Beginner, which explains the part at the cursor as you type | Phase 3: 13.8 / 20.3 ms; Phase 4: 15.0 / 21.0 ms | 10 ms ❌, see below |
| Danger shield, one check in the core | 0.016 ms | 1 ms ✅ |
| Explaining a command in the core | 0.036 ms | |
| App, compressed (`tar.gz`) | 8.4 → 12.3 MB | 20 MB installer ✅ (own target 15 MB ✅) |
| App binary | 20.1 → 31.5 MB | |

Compare only within a row. The Phase 3 build itself took 383 ms to its first prompt when that phase ended and 450 ms here,
so the difference is the Mac on the day (up for 32 days, load 2.6), not the code. The same goes for key times: Phase 3's UI
measured 11 / 20 ms before and 14–15 / 20 ms now. At Beginner the median was 1.2 ms higher.
Phase 3's own median moved by as much between the two runs, so this shows neither a slowdown nor its absence. The mock core
also leaves out the real call to Rust. Still not measured: key times in WebKit, the engine the macOS app uses.

## 2026-12-23: Phase 5A, Agent panel (same Mac, release build)

| What | Measured | Budget |
|---|---|---|
| Launch → first prompt, 9 runs each, Phase 4 and current builds alternating | Phase 4: median 412 ms (400–439); now: 414 ms (396–446) | 300 ms ❌, unchanged by this phase |
| Key → painted in the input box (Chrome, 60 Hz, mock core), median / p95, both UIs taking turns, 336 keys each | Phase 4: 16.6 / 21.3 ms; now: 15.0 / 21.1 ms | 10 ms ❌, unchanged |
| Undo point, project of 10,000 files, after the first | 47–48 ms, whether or not a file changed | 200 ms ✅ (own target) |
| First look at that project, in the background when a session starts | 702 ms | 10 s limit |
| App, compressed (`tar.gz`) | 12.3 → 13.1 MB | 20 MB installer ✅ (own target 14 MB ✅) |
| App binary | 31.5 → 33.5 MB | |
| Agent panel's own code, loaded when it is first opened | 69 KB | |

Compare only within a row. The app was started in the background while another app was full screen, both builds alike.
Not measured: memory with four sessions (each is a Claude Code process of its own, outside Lumen's 80 MB budget), and typing
while an answer streams in.

## 2026-12-23: Phase 5B, Project panel (same Mac, release build)

| What | Measured | Budget |
|---|---|---|
| Launch → first prompt, 9 runs each, 5A and current builds alternating | 5A: median 372 ms (367–377, and 971 for the very first run); now: 372 ms (367–405) | 300 ms ❌, unchanged by this phase |
| Key → painted in the input box (Chrome, 60 Hz, mock core), median / p95, both UIs taking turns, 368 keys each | 5A: 15.4 / 20.9 ms; now: 15.5 / 21.3 ms | 10 ms ❌, unchanged |
| State of a Git project with 10,000 files, 500 of them changed | median 24 ms (24–28) | |
| One file's changes in that project | 3.4 ms | |
| App, compressed (`tar.gz`) | 13.1 → 13.5 MB | 20 MB installer ✅ (own target 14 MB ✅) |
| App binary | 33.5 → 34.2 MB | |
| The panel's own code, loaded when a tab is first opened | Git 18 KB, Docker 6 KB, scripts 2 KB, frame 3 KB | |

Compare only within a row. The Mac's screen was locked while startup was measured, both builds alike.

## 2026-12-23: Phase 6, startup and typing (same Mac, release build)

`LUMEN_TRACE_STARTUP=<file>` makes Lumen write one line per milestone, up to "prompt drawn": the terminal has taken in the
first prompt. That is later than what earlier phases measured (the shell's first output), so compare only within this table.

| What | Before | Now | Budget |
|---|---|---|---|
| Launch → prompt drawn, empty `.zshrc` (8 runs each, taking turns, medians) | 417 ms | 406 ms | 300 ms ❌ |
| Launch → prompt drawn, a `.zshrc` that takes 300 ms (7 runs each) | 720 ms | 495 ms | |
| Key → drawn at the shell's own prompt (headless Chrome, mock core, 150 keys; without the shell's own time), median / p95 | 45.7 / 57.9 ms | 8.7–10.5 / 24–25 ms | 10 ms, at the limit |

**The shell now starts before the window** (`src-tauri/src/early.rs`), so a slow shell configuration mostly runs while the
window loads. "Before" is the same build without the note that names the first shell.
**Where the rest goes** (medians): macOS starts the process 63, Tauri 75, the window 70, WebKit's process 45, loading and
running the window's code 80 (1 MB, of which half is React and xterm.js), drawing the terminal 40, the prompt 28. Nothing
left in there is both large and ours, so 300 ms is out of reach with a web view.
**Typing:** output used to wait for the next frame, and xterm.js then drew it one frame later. The first output after a
quiet frame is now written at once; what follows in the same frame is still joined.

The Mac's screen was locked during these runs, both variants alike.

## 2026-12-23: Phase 6, performance gates

`pnpm perf:ui` measures keys and frames in the built UI (Chromium, mock core). `pnpm perf:app <lumen program>` measures a
release build. `.github/workflows/perf.yml` runs both on every push. The limits are in `tests/perf/limits.json`.

| What | Measured on this Mac | Budget | In CI |
|---|---|---|---|
| Launch → first prompt, median of 6 | 337–342 ms | 300 ms ❌ | reported; on macOS fails past 900 ms |
| Key → screen, shell's prompt, median of 110 keys | 10.5–12.5 ms | 10 ms ❌ | reported; on macOS fails past 20 ms |
| Key → screen, input box, median of 110 keys | 13.8–16.3 ms | 10 ms ❌ | reported; on macOS fails past 25 ms |
| Idle memory with the web view | 124–136 MB, window never drawn | 80 MB ❌ | reported; on macOS fails past 300 MB |
| Longest pause while 100 MB of output arrive | 17 ms | 250 ms ("no freeze") ✅ | fails |
| Work per frame while scrolling, p95 | 7.4 ms | 16 ms ✅ | fails |
| App, compressed | 14.0 MB | 20 MB ✅ | fails |

**These gates have never run in CI,** which GitHub billing blocks. The macOS limits leave room for slower machines and
should be tightened after the first run; Linux and Windows have no limits for the missed budgets until then.
The key and frame gates were checked by slowing the UI down on purpose: each one failed.
The first draft of the memory figure read 71 MB because it counted one process of five.
Not measured: frames in WebKit (it draws none while the Mac's screen is locked) and memory with a visible window
(157–228 MB in Phase 1A).

## 2026-12-23: Phase 6, final build (same Mac, screen locked)

| What | Measured | Budget |
|---|---|---|
| Launch → first prompt, median of 6 (342–369; the very first launch after the build took 1,714) | 348 ms | 300 ms ❌ |
| Idle memory with the web view, window never drawn | 135 MB | 80 MB ❌ |
| App, compressed, without update support compiled in / with it | 13.5 MB after 5B → 14.3 / 14.5 MB | 20 MB ✅ |
| App binary | 34.2 → 35.1 MB | |

## 2026-12-23: Notebook, the new main screen (same Mac, screen on, release builds taking turns)

| What | Before | Now | Budget |
|---|---|---|---|
| Launch → first prompt, 9 runs each, median (range) | 455 ms (426–552) | 467 ms (410–538): the same within the noise | 300 ms ❌ |
| Key → screen, shell's prompt, 3 runs, Classic / Notebook (Chrome, mock core) | 10.5–14.0 ms | 11.6–14.3 ms | 10 ms ❌ |
| Key → screen, input box, the same, level Pro | 15.1–17.1 ms | 14.8–17.0 ms | 10 ms ❌ |
| The same at Beginner, with live notes | 14.6–16.2 ms (2 runs) | 14.6–17.5 ms | 10 ms ❌ |
| Work per frame while scrolling through 100 MB, p95 | 8.1 ms | 8.0 ms, with notes 8.7 ms | 16 ms ✅ |
| The same through 60 commands with headings, p95 | 10.3 ms | 8.9 ms, with notes 8.6 ms | 16 ms ✅ |
| Idle memory, window drawn, both as an app, 6 runs each | 132–134 MB | 123–128 MB, twice 168–175 | 80 MB ❌ |
| App, compressed | 14.3 MB | 14.3 MB | 20 MB ✅ |

- **Memory:** a program started without its app bundle shows 160–220 MB, old and new alike. Compare bundles with bundles.
- `LUMEN_PERF_SETTINGS='{"look":"classic"}' pnpm perf:ui` measures another look or level.

## 2026-12-24: the Claude Code course (same Mac, screen locked, release builds taking turns)

| What | Notebook build | With the course | Budget |
|---|---|---|---|
| Launch → first prompt, 8 runs each, median (range) | 400 ms (353–446) | 404 ms (351–455): the same within the noise | 300 ms ❌ |
| Idle memory, level Beginner, 2 runs each | 133, 134 MB | 132, 133 MB | 80 MB ❌ |
| Key → screen, shell's prompt / input box (Chrome, mock core) | 11.6–14.3 / 14.8–17.0 ms | 11.9 / 13.4 ms | 10 ms ❌ |
| Work per frame while scrolling, 100 MB / 60 commands with notes, p95 | 8.0 / 8.6 ms | 9.2 / 10.7 ms | 16 ms ✅ |
| App, compressed (`tar -cz`) | 13.8 MB | 14.2 MB | 20 MB ✅ |

- The scrolling figures of the older build are from the day before, not taken in turns, so the small difference says little.

## 2026-12-24: any AI key and 24 more lessons (same Mac, release builds taking turns)

| What | Before | Now | Budget |
|---|---|---|---|
| Launch → first prompt, median, 2 rounds each | 378, 381 ms | 380, 379 ms | 300 ms ❌ |
| Idle memory, 2 rounds each | 228, 231 MB | 234, 233 MB | 80 MB ❌ |
| Work per frame while scrolling, 100 MB / 60 commands with notes, p95 | not measured again | 7.8 / 8.2 ms | 16 ms ✅ |
| App, compressed | 14.6 MB | 14.7 MB | 20 MB ✅ |

Memory is higher than on earlier days in both builds, so compare only within this table.

## 2026-12-24: Minimal, the standard look (same Mac, release builds taking turns)

| What | Before (Notebook look) | Now (Minimal look) | Budget |
|---|---|---|---|
| Launch → first prompt, median of 5, 2 rounds each | 390, 379 ms | 394, 393 ms | 300 ms ❌ |
| Idle memory, 3 rounds each | 128, 127, 128 MB | 138, 139, 138 MB | 80 MB ❌ |
| App, compressed | 14.7 MB | 14.8 MB | 20 MB ✅ |

- **Memory is 10 MB higher, and it is the look:** in the new build Notebook takes 128 MB, Classic 137, Minimal 136–139. The line at the bottom adds nothing that can be measured (139 MB without it).
- `sysinfo` and the rest of this build add about 0.1 MB.

Typing and scrolling (Chrome, mock core), on a battery at 6 %, so not to be compared with other days:

| What | Notebook, Pro | Minimal, Pro | Minimal, Beginner | Budget |
|---|---|---|---|---|
| Key → screen, shell's prompt / input box | 20.2 / 22.5 ms | 19.2 / 20.7 ms | 19.4 / 21.5 ms | 10 ms ❌ |
| Work per frame while scrolling, 100 MB / 60 commands, p95 | 8.7 / 10.6 ms | 7.9 / 10.1 ms | 7.8 / 8.8 ms | 16 ms ✅ |

- **Typing is slower than on other days, but not because of this build.** Taking turns with the commit before it, 3 runs each, Notebook look: 20.0–22.7 / 22.9–24.4 ms before, 20.2–22.4 / 22.3–23.7 ms now. The gate of 20 ms fails on such a battery; measure with the charger connected.
