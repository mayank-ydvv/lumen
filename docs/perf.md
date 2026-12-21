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
| Idle memory, one tab | < 80 MB | **~225 MB** with WebGL (lumen 27 + WebKit WebContent 84 + GPU 108 + Networking 7, physical footprint); **~142 MB** with xterm's DOM renderer (30 + 47 + 59 + 6) | ❌ see below |

### Idle memory: the budget conflicts with the WebView architecture

Lumen's own process uses 27–31 MB. The rest is WebKit's helper processes, which every Tauri app on macOS pays for.
Even with GPU rendering off, the WebView floor is about 110 MB. Rule 6 in §10 says not to weaken a budget to
make something work, so this is reported as a trade-off rather than hidden:

1. Keep WebGL: fastest rendering, ~225 MB.
2. Default to the DOM renderer when idle and switch to WebGL under heavy output: saves ~80 MB, more complex.
3. Accept ~140–225 MB and change the budget to "Lumen's own process < 80 MB"; the WebView is measured separately.

Recommendation: 3 now, with 2 tried in Phase 6. Windows (WebView2) idle memory is logged by CI (report only)
starting with this phase.

How measured: `footprint -p <pid>` for the app and the WebKit processes it started, 10 s after launch with one
idle zsh tab. Throughput: `cargo run --release -p lumen-pty --example cat_bench -- <file>`. Batcher:
`cargo bench -p lumen-pty`.
