# Phase 1C: build order and decisions

Expands the Phase 1C section of `docs/PLAN.md`. Started 2026-12-21 without a plan review, at your request ("start the
next phase, don't wait for my approval"); anything hard to reverse goes to `docs/QUESTIONS.md` instead of being
decided silently.

## Order (each step: checks, commit, push, CI)
1. **Action registry** (`ui/src/palette/registry.ts`): every shortcut action plus each new feature registers
   `{ id, title, category, keybinding?, when?, run }`. The palette UI comes in Phase 3.
2. **Find in pane:** `@xterm/addon-search` (regex, case, whole word) with a find bar (Cmd/Ctrl+F, Enter / Shift+Enter,
   Esc). The addon is imported on first use so startup doesn't pay for it.
3. **Paste warning:** catch paste before xterm's handler. Multi-line paste opens a dialog with a preview and Paste /
   Paste as one line / Cancel. Text goes through `term.paste()` so bracketed paste still wraps it. `ESC[201~` inside
   pasted text is stripped so it can't end the bracket early.
4. **Links:**
   - URLs: `@xterm/addon-web-links`, loaded on first use. Opening needs Cmd/Ctrl+click and goes through Lumen's own
     `open_url` command, which allows only `http`/`https`. The opener plugin's permissions are **not** given to the
     webview.
   - Paths (`path:line:col`): a custom link provider. The `fs_stat` check runs on hover only, off the UI thread, with
     a timeout. It never touches UNC/network paths (`\\host\…`, `//host/…`), because on Windows that would send your
     credentials to that host.
   - Actions: open file, reveal folder, "cd here". `cd` quoting is shell-aware, with injection tests (`$()`,
     backticks, quotes, newlines; control characters rejected). "cd here" is off while a full-screen program (alt
     buffer) runs.
5. **Broadcast input:** a per-tab toggle. `pty_write_many(panes, data)` is one IPC call, and a banner shows that
   broadcast is on.
6. **Inline images:** `@xterm/addon-image` (Sixel + iTerm IIP), loaded on first use, with a capped storage limit.
   Kitty graphics stays a separate sub-plan (the addon has no Kitty support).
7. **Notifications stub:** the `CommandFinished { pane, duration, exit }` type and `tauri-plugin-notification`,
   wired up in Phase 2/3 once blocks know when commands end.
8. **Quake window:**
   - Created lazily the first time the global hotkey is pressed.
   - **Off by default**, because Ctrl+` is VS Code's and Cursor's terminal toggle and a global shortcut takes it from
     every app.
   - The main-window lifecycle (quit hold, `kill_all`) is scoped to the `main` label.
   - The quake window has no session saver, so it never overwrites the main window's session.
9. **Search across tabs:** a Rust per-pane mirror (`vte`, ANSI stripped, alt screen skipped, capped bytes per pane)
   on its own thread behind a bounded queue, never on the reader or batcher threads. `cat_bench` is re-run against
   the 188 MB/s baseline. A result jumps to the pane, then addon-search finds the exact row; mirror line numbers won't
   match xterm's rows after `\r` or reflow.
10. **SSH**, a sub-phase with its own review:
    - Built on `russh` + `russh-sftp` + `keyring`, with tests against an in-process `russh` server and keyring's mock
      store (no Remote Login, no Keychain prompts).
    - known_hosts uses trust on first use. A changed host key is a hard stop.
    - Restored SSH panes come back disconnected, with a Reconnect action.
    - The "use system ssh" option runs `ssh host` in a PTY.

## Budgets
Re-run `coldstart.sh` and the installer size after each step that adds a dependency. Cold start is already over
budget (`docs/perf.md`), so new addons load on first use, not at startup.

## Running notes (for the 1C decisions-log entry)
- Links: one custom xterm link provider for URLs and paths (no `@xterm/addon-web-links`). Rust deps `open`
  5.4.5 (MIT, opens with the system handler: ShellExecuteW / `open` / xdg-open; small, active, used by
  tauri-plugin-opener), `url` 2.5.9 and `tokio` 1.54.2 (`time`) — both already in the tree via Tauri, so
  no size change. Programs (exec bit or a run-on-open extension, `.app` bundles) are revealed, never
  opened. "cd here" types the command without Enter: without shell integration Lumen can't know whether
  the prompt is empty, and `rm -rf ` + `cd …` must never run. A mapped network drive letter (Windows `Z:`)
  isn't detected as network; only UNC spellings are refused.
- Broadcast: `pty_write_many` (one IPC call, skips exited/duplicate panes, max 64). Only keyboard/paste
  input is broadcast; mouse reports (`onBinary`) go to their own pane. Never saved with the session.
  Shortcut ⌥⌘I (iTerm2's) on macOS, Ctrl+Shift+B elsewhere — added to the open Windows/Linux shortcuts
  question. New colour token `warn` (#f2b25c) for modes that change what typing does.
- Inline images: `@xterm/addon-image` 0.9.0 (MIT, xterm team, released with xterm 6.0.0; 56 KB lazy chunk,
  18.6 KB gzip), loaded when a pane is first idle so startup doesn't pay for it; images in a pane's first
  ~second may be missed. iTerm2 protocol only: Sixel's decoder is WebAssembly and the CSP has no
  `'wasm-unsafe-eval'` — asked in QUESTIONS rather than loosened. Limits: 10 MB per image, 4096² px,
  32 MB of pixels per pane (oldest evicted, placeholder left).
- Notifications: not stubbed. "Command finished/failed" needs to know when a command ends (Phase 2 shell
  integration), and an unused plugin would only add size; the plan's stub becomes real work in Phase 2.
- Quake window: `tauri-plugin-global-shortcut` 2.4.1 (Apache-2.0/MIT, official Tauri plugin, active; small —
  wraps the `global-hotkey` crate). Registered from Rust only; the webview gets no global-shortcut
  permission. Hotkey is a fixed choice (Off / Ctrl+` / Alt+Space / F12), Off by default. Window created on
  first press, label `quake`; lifecycle scoped by label (it hides on close/blur, `QuitRequested` goes only
  to `main`, `kill_all` only when `main` is destroyed); the UI skips session load/save in it. Natively
  checked: the build starts with the hotkey registered and no errors. Not checked: pressing the global key
  (needs full-screen keyboard control while you were away) — listed in QUESTIONS 2.
- Search across tabs: each pane's output is copied (non-blocking `try_send`) to one shared `pty-mirror` thread,
  which strips escapes with `vte` 0.15.0 (Apache-2.0/MIT, Alacritty's parser, ~1.5 K lines, no default features)
  and keeps the last 2 MB of text per pane, skipping the alternate screen. Matching uses `regex` 1.13.2 (already
  in the tree via other crates; linear time, size-capped at 1 MB compiled). `search_panes` runs on a blocking
  thread, max 50 hits per pane / 300 total. Measured with `cat_bench` (100 MB): 207–227 MB/s vs 188 MB/s before
  (no slowdown), mirror skipped 0 of 1,602 batches and had caught up when the last byte arrived. History search
  (commands across sessions) waits for blocks in Phase 2; this searches live output only.
- SSH core (`crates/ssh`): `russh` 0.66.2 (Apache-2.0, very active; the de-facto pure-Rust SSH) with
  `default-features = false` + the `ring` backend instead of `aws-lc-rs` (which needs cmake/nasm on Windows),
  ciphers AES-CTR/GCM + chacha (built in), ECDH/DH kex, Ed25519/ECDSA/RSA keys, encrypted key files.
  `keyring-core` 1.1.0 (MIT/Apache-2.0) is the keychain API; the crate takes a store handle, so tests use the
  in-memory `sample` store and never touch the real keychain. `rand` 0.10.5 is dev-only (already in the tree
  via russh). An SSH pane is a `PaneBackend` in the PTY manager (new trait; `PtySession` implements it), and its
  output goes through the same batcher thread (`start_output`), flow control, search mirror and exit event, so
  write/resize/ack/kill, broadcast and search work unchanged. Backpressure: the async task stops reading the SSH
  channel while the batcher's queue is full. Known hosts: trust on first use, one key per host:port kept in
  Lumen's own store (not `~/.ssh/known_hosts`); a changed key ends the connection with no override. Input typed
  before the remote shell is up is dropped. Tests: 7 against an in-process server on 127.0.0.1.
- SSH in the app: saved servers live in the settings store as a JSON row (`ssh.hosts`), known host keys in
  another (`ssh.knownHosts`), so no schema migration. `keyring` 4.2.0 (MIT/Apache-2.0, very active) supplies
  the native stores behind `keyring-core`: Apple Keychain, Windows Credential Manager, Secret Service (zbus,
  pure Rust) on Linux. Passwords/passphrases are kept only when "Remember in the system keychain" is ticked,
  only after they worked, and are removed when the server is deleted or with "Forget saved password". An SSH
  pane is the profile `ssh:<host id>`, so tabs, splits (which inherit it) and session restore need no new
  code; restored SSH panes stay disconnected until Reconnect. Links in SSH panes are URLs only (paths name
  remote files). "Use system ssh" runs the `ssh` program in a PTY with arguments built in Rust from the saved
  server (`-p`, `-l`, `-i`, `--`, host), so `~/.ssh/config`, jump hosts and agents apply. Questions (trust,
  password, passphrase) are a typed event answered with `ssh_answer`; no answer within 180 s, a closed dialog
  or a closed pane counts as "no". The SFTP browser is deferred (QUESTIONS 9).
