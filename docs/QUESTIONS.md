# Open questions for you

Collected while building on my own. Nothing here blocks progress; each item says what I did meanwhile.

## 1. Idle memory budget (Phase 1A)
The < 80 MB idle budget can't be met by any WebView-based app on macOS: WebKit's helper processes alone use about
110 MB, and Lumen's own process uses 27–31 MB. Details and options are in `docs/perf.md`.
**Meanwhile:** I kept WebGL and log the numbers each phase. **Need from you:** choose option 1, 2 or 3 in
`docs/perf.md` (I recommend 3, with 2 tried in Phase 6).

## 2. On-screen frame-time check for the 100 MB `cat` (Phase 1A)
WebKit stops animation frames when Lumen's window isn't frontmost, and I couldn't keep it in front without taking
over your screen. **Need from you (2 minutes):** the steps in `docs/manual-tests.md` under "100 MB `cat`
benchmark"; send me the overlay numbers.

## 3. Manual checks on Linux and Windows (Phase 1A)
CI runs the automated PTY tests (spawn, input, exit codes, Ctrl+C, kill) on all three OSes. vim, htop, less and
resizing on Linux and Windows need a person: `docs/manual-tests.md`, Phase 1A table.
