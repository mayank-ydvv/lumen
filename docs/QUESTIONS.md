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

- **Drop-down terminal (Phase 1C):** set Settings → Terminal → Drop-down hotkey to F12, press F12 from another
  app, press again, click away (steps in `docs/manual-tests.md`). I couldn't press a global key while you were away.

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

## 6. Phase 1B choices to confirm (made while you were away)
All easy to change; say the word.
- **Tab shortcuts on Windows/Linux:** Alt+1…9 to switch tabs, Ctrl+Shift+T/W/D/E for tab/close/split. (Ctrl+T etc.
  would steal keys from shells and editors like readline and nano.)
- **Session restore is on by default** and keeps the last 1,000 lines per pane. Closing the last tab yourself starts
  fresh next time; quitting the app restores. It stores output on disk in the app's database (local only).
  Want a lower line count, or restore off by default for privacy?
- **Cold start is over budget:** 410–470 ms from launch to a running shell (budget: 300 ms to a usable prompt).
  Levers are in `docs/perf.md`; I plan to profile and fix it in the Phase 6 perf pass rather than now. Tell me if
  you'd rather I stop and do it first.
- **Look:** the design in `docs/design/` (dark chrome, warm amber accent, JetBrains Mono). Tell me what to change.

## 7. Phase 1C choices to confirm (made while you were away)
- **Clicking links needs Cmd (Ctrl on Windows/Linux)**, like iTerm2 and Windows Terminal, so a plain click
  still selects text. A hint by the pointer says so. Want plain clicks to open links instead?
- **Programs and scripts never open from a click** — they're shown in Finder/Explorer instead. OK?
- **"cd here" types the command but doesn't press Enter**, because Lumen can't yet tell whether you had
  something half-typed at the prompt. Once shell integration lands (Phase 2) it could run straight away
  when the prompt is empty — want that?
- **Broadcast input shortcut:** ⌥⌘I on macOS (iTerm2's), Ctrl+Shift+B on Windows/Linux.

## 8. Sixel images need a CSP change
Inline images work with iTerm2's protocol (`imgcat`, `chafa -f iterm`, `wezterm imgcat`, yazi). Sixel
(`img2sixel`, `chafa -f sixels`, many TUI tools) is decoded by WebAssembly, which the app's content-security
policy blocks. Allowing it means adding `'wasm-unsafe-eval'` to `script-src`: it permits compiling WebAssembly,
not running `eval`'d JavaScript, so the added risk is small — but it is a loosening, so it's your call.
Enable Sixel?

## 9. SSH choices to confirm (made while you were away)
- **SFTP browser not built yet.** The SSH terminal, saved servers, keychain and host-key checks are done; the
  file browser (`russh-sftp` + a virtualised list) is the next SSH piece. Build it before Phase 2, or after?
- **Lumen keeps its own list of trusted host keys**, separate from `~/.ssh/known_hosts`, so it never writes to
  your SSH files. A server you already trust in `ssh` is asked about once more in Lumen. Want Lumen to read
  (not write) `~/.ssh/known_hosts` too? ("Use system ssh" already uses your files.)
- **Without a keychain** (e.g. Linux with no Secret Service running), "Remember" does nothing and passwords
  are asked each time. Hide the checkbox in that case?
- **Typing `exit` closes an SSH tab** like a local shell; a dropped connection keeps it open with Reconnect.

## 10. Phase 2 choices to confirm (made while building)
- **Command text only from Lumen's own hooks.** The plan said panes without Lumen's hooks (SSH, integration off)
  would accept standard OSC 133 marks. They do, for the blocks (bars, exit codes), but the command text in those
  marks is ignored: any program's output could otherwise name a command that Re-run would type or history would
  keep. **Answered 2026-12-22: keep it strict.** The cost: a remote shell that ships its own integration gets blocks but no Copy command, Re-run or
  history. Keep it strict, or trust command text from remote shells too (it would be marked "from the server")?
- **History size.** Answered 2026-12-22: 25 MB of saved output by default, adjustable in Settings → Terminal.
- **Shortcut.** Command history is ⇧⌘H on macOS and Ctrl+Shift+H elsewhere; Ctrl+R stays with the shell's own
  history search. OK, or should Lumen take over Ctrl+R?

## 11. Startup time (Phase 3)
Lumen takes about 385 ms from launch to the first prompt; the budget is 300 ms. About 270 ms of that is macOS and WebKit
starting. The one change likely to be felt is starting your shell at the same time as the window instead of after it. That
saves the ~50 ms Lumen spends first, plus whatever your own `.zshrc` takes, which is often the larger part. The cost: the
core would have to read the saved layout to know which folder and profile to start in, which today only the UI does. Do it
in the Phase 6 performance pass, relax the budget, or leave it?

**Phase 6:** done. The shell starts before the window. With a `.zshrc` that takes 300 ms, launch to prompt went from 720 to
495 ms; with an empty one only from 417 to 406 ms. The remaining 400 ms are macOS, WebKit and the window's own code
(`docs/perf.md`). **Your call:** set the budget to what a web view can do (I suggest 450 ms), or keep 300 as a wish. The
checks in CI use "no worse than today" until you decide.

## 12. Key latency in the input box (Phase 3)
The budget is 10 ms from key to screen. In Chrome at 60 Hz the box takes 11–12 ms (median; 19 ms when deleting) and about
20 ms at p95. A bare text field takes 7 and 19 ms, because every key waits for the next frame (up to 16.7 ms). Options:
keep the box and read the budget as "at most one frame" (my recommendation), or keep 10 ms and switch the box off by
default. WebKit, which the macOS app uses, is not measured yet; that belongs in the Phase 6 performance pass.
Phase 4: no change at Intermediate. At Beginner, where a hint follows the cursor, the median was 1.2 ms higher, which is
within the noise of the measurement, so I can't promise it costs nothing.
Phase 6: typing at the shell's own prompt was a frame or more slower than it had to be; fixed (46 → about 10 ms in the same
test). The box is unchanged, and WebKit is still not measured.

## 13. Phase 3 choices to confirm (made while building)
- **Workflows wait instead of ending when you type.** The plan said a run stops if you type in the pane. It does stop
  sending, but shows Continue, so answering `sudo`'s password prompt doesn't throw the rest away. OK?
- **Workflow values are always one argument.** Slots inside quotes, backticks and here-documents are refused with an
  explanation. `~/` at the start of a value still means your home folder.
- **History panel from the input box.** Ctrl+R opens Lumen's history panel, where Enter copies and Alt+Enter types the
  command into the pane. Coming from a shell you may expect Enter to type it. Swap them?

## 14. GitHub Actions is blocked (2026-12-22; solved)
**Solved 2026-12-24:** the checks run again since the repository is public.

CI jobs no longer start: "recent account payments have failed or your spending limit needs to be increased" (GitHub →
Settings → Billing & plans). The Rust code last passed on all three systems at `d5823a1`; since then only documents and one
browser test changed, checked on this Mac. Private repositories have a monthly allowance, and macOS and Windows minutes
count for more. If it was used up: raise the limit, wait for the reset, run macOS and Windows less often, or make the
repository public.

## 15. Encryption library for Claude (Phase 4)
The connection to Anthropic uses `ring`, which Lumen already ships for SSH. It is ordinary TLS 1.3, but `rustls` now
recommends `aws-lc-rs`, because `ring` has no post-quantum key exchange (protection against someone recording traffic today
and decrypting it with a future quantum computer). Switching adds a second crypto library, which needs a C compiler and
probably more build tools on Windows, and makes the app larger (not measured). My recommendation: keep `ring` until SSH can
move too, then switch both.

## 16. Phase 4 choices to confirm (made while building)
- **Ollama's hosted models are refused.** Ollama can pass a question on to its own servers under the same local address.
  Lumen says "on this computer", so it hides those models. Do you want them as a third, clearly labelled choice?
- **Lessons need shell integration,** because steps are checked when a command ends. With it switched off, they say so.

## 17. Ask Anthropic before the public release (Phase 5)
The Agent panel starts your own, unmodified Claude Code and speaks the same messages as Anthropic's Agent SDK. Two things
aren't settled by any page I found: whether an app like Lumen may be used with a claude.ai subscription sign-in, and whether
those messages may be relied on. **To do before Phase 6 publishes anything.**

## 18. Phase 5A choices to confirm (made while building)
- **"Open in the terminal"** continues an earlier conversation in the current pane instead of a new tab, because new tabs
  start in the default folder, and a conversation belongs to its own.
- **`CLAUDE_CONFIG_DIR` set only in your `.zshrc` isn't seen by the panel.** Sessions get Lumen's own variables, and only
  `PATH` from the pane. Should Lumen also take this one from the pane?
- **Your own MCP servers are changed through `claude mcp`,** not by writing `~/.claude.json`, because Claude Code writes that
  file all the time. The cost: servers with settings Lumen doesn't know can only be changed in Claude Code.

## 19. Phase 5B choices to confirm (made while building)
- **One Project panel with three tabs,** in the Agent panel's place, so only one of the two is open. Would you rather see both?
- **No button to throw changes away.** The plan didn't have one, and it can't be undone. Lumen's undo points could make it
  safe. Do you want it?
- **`DOCKER_HOST` set only in your `.zshrc` isn't seen by the Docker tab,** as with `CLAUDE_CONFIG_DIR` in 18. The tab would
  then show another Docker than the terminal does. `docker context use …` works in both.

## 20. macOS 27's Siri badge covered text in the terminal (fixed 2026-12-23)
macOS draws a small round badge at the text cursor of an empty text field. A terminal's own hidden field is always empty, so
the badge stayed and covered the start of the line in a running program.
- **What I suggested here didn't work.** With Writing Tools switched off for the web view the badge still came, and so it did with
  `writingsuggestions="false"` on the field. WebKit looks at neither.
- **What does:** macOS first asks the web view whether the badge is allowed (`allowsWritingToolsAffordance`), and Lumen's web
  view now answers no (`src-tauri/src/siri_badge.rs`).
- **What it cost:** one direct dependency on macOS (`objc2`, MIT, active, already in the app through Tauri), not two, and one small
  file with `unsafe` code. The main window is still created from `tauri.conf.json`.
- **The catch:** Apple documents that name for its own text fields, not for web views. If a later macOS stops asking, the badge
  comes back; nothing else would break.

## 21. Phase 6: only you can do these
**Since then:** 1 and 6 are done, and 0.1.0 is published for Macs with Apple silicon (2026-12-24). You published it with 4 and 24
still open.

In the order that makes sense:
1. **GitHub billing** (14). Nothing since Phase 3 has run on Windows or Linux, and the speed limits and the release workflow have
   never run at all.
2. **Look at the app yourself.** Your screen was locked while I built Phase 6, so I checked it with scripts, not by eye.
   Fifteen minutes with `docs/manual-tests.md`, Phase 6, is worth more than anything I can add.
3. **One real session in the Agent panel** on your Claude account (closes Phase 5A), and row 11 of that table in your own terminal.
4. **Ask Anthropic** (17) before anything is published.
5. **Release keys:** the update key (free, two minutes: `docs/releasing.md`), and an Apple Developer ID (paid per year), without
   which macOS refuses the downloaded app. A Windows certificate can wait: without one, Windows warns.
6. **Make the repository public** and publish the first release. Updates only work from a public repository.

## 22. Phase 6 choices to confirm (I decided them for you)
- **Licence: MIT or Apache-2.0,** at the user's choice, as most Rust projects do. Hard to change once others contribute.
- **No usage statistics, and error notes stay on the computer.** Sending either needs a server, which you would have to run.
- **Plugins:** they can't run commands, only put a line at the prompt. No store and no signatures yet. A panel gets the keyboard
  only after a click. **On Windows their code doesn't run,** because the web view there hands every page, the plugin's included,
  Lumen's own start-up script with the key to its commands. Themes and lessons work.
- **Updates** are looked for and installed only on a click. The cost: people who never click stay on an old version.
- **The budgets that are still missed** (startup 348 ms of 300, memory 135 MB of 80, keys at or a little over 10 ms) don't fail the
  build; "no worse than" limits do. I suggest changing the budgets to 450 ms and 250 MB, which a web view can keep.
- **The code of conduct** sends reports through GitHub's private form. If you'd rather give an address, tell me which.

## 23. The Claude Code course: only you can do these (built 2026-12-24)
The plan you approved is built. What is left needs a person:
- **Give it to one person who has never used a terminal,** and watch without helping. Where they stop is the most useful thing we
  can learn. Start: *Lessons → Files, folders, programs*.
- **Lesson 8 on your own account.** I tried it only with stand-ins for the installer, the sign-in and Anthropic. Quit Lumen and open it from
  the Finder first. As you have Claude Code already, it will skip to the folder `my-page`.
- **Look at the lessons in the real app.** The screen was locked, so I looked at pictures from a browser and measured the real window.

Choices I made while building:
- **Lesson 8 begins its page anew if you come back another day,** because it can't know which tab was in `my-page`. What is on the
  computer already is skipped.
- **"Go on anyway"** appears when Lumen thinks a step isn't done. Lumen can be wrong, and nobody should get stuck.
- **The invitation "New to this?"** in the Agent panel shows until the course is finished, and never at level Pro.
- **Question 17** (whether Lumen may use a claude.ai sign-in) touches lesson 8 only.

## 24. AI keys of other companies: before Lumen is published (built 2026-12-24)
You asked for one box that takes any AI key. For your own use nothing is left to decide. Before other people get Lumen:
- **Google's terms** for the Gemini API ask for an age of 18 or more, are not meant for consumer use, and ask for the paid tier
  if an app is offered to people in the EU, the UK or Switzerland. Lumen says the first in Settings. Whether an app in which
  everyone brings their own key falls under the rest is a question for Google or a lawyer.
- **Checked with stand-ins only.** I may not use a real key. The addresses and the answer to a wrong key come from the
  companies' own documents and servers; a right answer from each was never seen. Your Gemini key is the first real try.
- **xAI** calls the form that Lumen uses outdated, without a date for its end.
