# Open questions for you

Collected while building on my own. Nothing here blocks progress; each item says what I did meanwhile.

## 1. Idle memory budget (Phase 1A)
The < 80 MB idle budget can't be met with a WebView UI on macOS: a visible window measured 157–228 MB with WebGL
and ~140 MB with the DOM renderer, of which Lumen's own process is ~30 MB; the rest is WebKit. Details and options are in `docs/perf.md`.
**Meanwhile:** I kept WebGL and log the numbers each phase. **Need from you:** choose option 1, 2 or 3 in
`docs/perf.md` (I recommend 3, with 2 tried in Phase 6).

## 2. On-screen checks on your Mac (Phase 1A, ~5 minutes)
WebKit stops animation frames when Lumen's window isn't frontmost, and your current Space was a full-screen app, so
I couldn't type into Lumen without taking over your screen while you were away. Already checked on screen: prompt,
colours, `git log --graph`, emoji/CJK widths, and closing the window during `sleep 100` leaves no process.
**Need from you:** in `docs/manual-tests.md`, rows 5–7, 9 and 11 (vim, htop/top, less, resize + `stty size`,
`exit`) and the "100 MB `cat`" steps; tell me anything that looks wrong and the overlay numbers.

## 3. Manual checks on Linux and Windows (Phase 1A)
CI runs the automated PTY tests (spawn, input, exit codes, Ctrl+C, kill) on all three OSes. vim, htop, less and
resizing on Linux and Windows need a person: `docs/manual-tests.md`, Phase 1A table.

## 4. Look and feel (Phase 1B onwards)
You asked for a designed look, not a basic terminal. I'm building the design system first in Phase 1B: window
chrome, tab bar, colours, type, spacing. All tokens live in one file so changes are cheap. Screenshots are in
`docs/design/` for you to review; tell me what to change.

## 5. Window opacity and blur (Phase 1B)
The plan has translucent windows (`window-vibrancy`). The trade-offs I found:
- A window can only be transparent if it is **created** transparent, so changing it would need a relaunch.
- On macOS, Tauri needs `macOSPrivateApi: true` for that, which uses private Apple APIs. That's fine outside the
  Mac App Store, but it's a one-way door if you ever want the App Store.
- Blending every frame with the desktop costs GPU time and memory, and idle memory is already over budget (item 1).
- On Linux, blur is up to the compositor; opacity only.

**Meanwhile:** the setting exists in storage (`opacity`, `blur`), but the UI doesn't show it, because a control that
doesn't work would be worse. **Need from you:** ship it as "needs relaunch" with `macOSPrivateApi` (I'd measure
memory with it on/off first), or drop it until after Phase 6.
