# Lumen: full build plan (Part A, Phases 0 to 6, Part C)

## Context
Lumen is an open-source, cross-platform terminal: Tauri 2 shell, Rust core, React UI. On top of a real PTY it adds
a friendliness layer, Learn mode and Claude Code / git / Docker integrations, all as set out in your master prompt.
This plan covers the whole project end to end. The brief still applies its own rule here: each phase opens with a
short plan-mode check against this plan, confirming versions and anything I learn along the way, and waits for your OK.
Decisions that are hard to reverse are marked **[DECIDE]**. I'll raise each one before that phase starts.

**Your decisions so far:** save the full brief as `lumen/CLAUDE.md` (this overrides the 40-line trials rule for
this project). I install Rust with rustup. A private GitHub repo `lumen` runs CI. I commit each finished step as a
conventional commit and push.

**Toolchain on this Mac:** Node 24.19, pnpm 12.5, Xcode, gh 2.102 and git 2.53 are installed. **Rust is missing**
(installed in Phase 0). I'm on macOS, so Linux and Windows are checked through CI on those OSes. Any manual
Windows/Linux steps are listed for you to try.

## Standard loop for every phase
1. Plan-mode check of this phase's section, then your approval.
2. Build in small steps. After each step, run `cargo fmt`, `cargo clippy -D warnings`, `cargo test`, `pnpm lint`
   and `pnpm test`, fix everything, commit, and push.
3. **Hardening pass**, using the Part C prompts: code review (bugs, anything slower than O(n log n) on hot paths,
   §9 security, cross-platform), a check against the performance budgets, filling test gaps (plus a fuzz target if
   the code parses input), and a Windows audit (ConPTY, paths, CRLF, PowerShell).
4. Wrap-up: what was built, how to run it, how to test it by hand, known limitations, and a dated Decisions-log
   entry in `CLAUDE.md`. README is updated if setup changed. Merging happens only once CI is green on all 3 OSes.

## Cross-cutting rules (all phases)
- **IPC:** one `ipc` module per side. Every command has typed request/response types generated with tauri-specta,
  and an `IPC_SCHEMA` version number. Each command is allow-listed in `src-tauri/capabilities/`. No generic
  exec/shell plugin.
- **Testing stack:** `cargo test`; Vitest + Testing Library; Playwright against the UI with mocked IPC
  (`@tauri-apps/api/mocks`); `tauri-driver` WebDriver smoke tests on Linux and Windows (macOS has no WKWebView
  driver, a known limit); `cargo-fuzz` on nightly Linux in a scheduled job.
- **Measuring performance from Phase 1A on, not waiting until Phase 6:** startup, key latency, memory and the
  100 MB cat test are logged to `docs/perf.md` each phase. **Early risk:** WebView2 on Windows may on its own
  exceed the 80 MB idle budget. I'll measure that in 1A and report the trade-off, not hide it.
- **Dependencies:** before adding one, I state why it's needed, its approximate size (measured with `cargo bloat`
  or bundle size) and whether it's maintained. Versions are pinned.
- **Password input:** on Unix, input typed while the PTY's termios ECHO flag is off is never recorded in history,
  blocks or AI context. Windows has no such flag, so it falls back to a "password:" prompt heuristic (a documented
  limitation).

---

## Part A: project + brief (no app code)
- Create `trials/lumen/`, run `git init`, and add `.gitignore` (target/, node_modules/, dist/, .env, *.sqlite,
  .DS_Store, fuzz artifacts).
- `CLAUDE.md` = Part A verbatim, plus a "Run / test / build" section kept current, plus §11 Decisions log
  (2026-12-20: created; your four decisions).
- Reply with the 5-line summary the brief asks for. Commit: `docs: add project brief as CLAUDE.md`.

## Phase 0: Foundation
**Toolchain:** rustup stable with clippy + rustfmt; `rust-toolchain.toml`; `@tauri-apps/cli` pinned in npm.

**Layout** (brief §6; the UI lives in `ui/`):
```
Cargo.toml (workspace: src-tauri, crates/*; [workspace.lints], [workspace.dependencies])
package.json + pnpm-workspace.yaml (ui; plugin-sdk later)   rust-toolchain.toml
src-tauri/{src/main.rs, src/lib.rs, src/ipc/, tauri.conf.json, capabilities/default.json}
crates/{pty,shell-integration,blocks,storage,learn,claude-bridge,ssh,git}/src/lib.rs
ui/src/{terminal,blocks,palette,learn,claude,settings,store,ipc}/   shell/ lessons/ data/ tests/e2e/
```
- **Crates:** each has a `//!` doc comment giving its purpose, one documented item and one passing test.
  Workspace lints: `missing_docs = deny`, clippy `unwrap_used`/`expect_used = deny` (allowed in tests),
  `pedantic = warn`. Errors use `thiserror` in libraries and `anyhow` only in `src-tauri`.
- **Frontend:** Vite + React + TS (`strict`), Tailwind v4 (`@tailwindcss/vite`), Zustand, ESLint 9 flat config
  with typescript-eslint strict-type-checked (`no-explicit-any` as error) and the react-hooks plugin, Prettier,
  Vitest + Testing Library + jsdom. `pnpm lint` = eslint + `tsc --noEmit` + `prettier --check`.
- **Typed IPC [DECIDE: tauri-specta + specta]:** generates TS for commands *and* events. It's build-time codegen
  with negligible runtime size, from the maintained Specta project. ts-rs only covers types. Command
  `app_version → AppVersion { version, ipc_schema: 1 }`. Bindings are written to `ui/src/ipc/bindings.ts` and
  committed; a Rust test fails if they're stale. `App.tsx` shows "Lumen v0.1.0" over IPC, with loading and error
  states, plus a Vitest test.
- **Config:** `tauri.conf.json` with id `dev.lumen.terminal` (renamed from `dev.lumen.app` in Phase 1A: Tauri warns on ids ending in `.app`), a strict CSP and `devUrl` :1420. The capability file
  allows only `core:default` + `app_version`.
- **CI** (`.github/workflows/ci.yml`, matrix ubuntu/macos/windows): pnpm and node setup with cache, Rust from the
  toolchain file, rust-cache, Linux webkit2gtk-4.1 packages, then `pnpm install --frozen-lockfile`,
  `fmt --check`, `clippy --workspace --all-targets -D warnings`, `cargo test --workspace`, `pnpm lint`,
  `pnpm test`, and `pnpm tauri build --debug --no-bundle`. Actions are pinned, and `concurrency` cancels
  superseded runs. `gh repo create lumen --private`, push.
- **README:** macOS (Xcode CLT), Linux (webkit2gtk 4.1 deps for Debian/Ubuntu, Fedora, Arch), Windows (WebView2,
  MSVC Build Tools "Desktop development with C++", rustup msvc), then run/test commands.
- **Acceptance:** `pnpm tauri dev` window shows the version (I take a screenshot via computer-use, which needs a
  one-time grant from you), and CI is green on 3 OSes (link reported).

## Phase 1A: A working terminal pane
- **`crates/pty`:**
  - `PaneBackend` trait (`write`, `resize`, `kill`), so SSH can plug in later.
  - `PtyBackend` uses `portable-pty` (from WezTerm, maintained, handles ConPTY).
  - Default shell: `$SHELL`, falling back to `sh` on PATH on Unix. On Windows: `pwsh` → `powershell` → `%ComSpec%`.
  - `PtyManager` holds a `HashMap<PaneId, Session>`.
- **Reader thread:** a blocking 64 KB read, then a bounded channel. The reader does no other work. A full channel
  applies backpressure to the child process: no unbounded memory, no dropped bytes (my reading of "never block the
  reader": no heavy work on it).
- **Batcher thread:** flushes at 8 ms or 64 KB, whichever comes first. O(n) in bytes, O(1) amortised per chunk,
  memory ≤ 64 KB per pane plus the channel cap. The clock is injectable for tests.
- **Transport [DECIDE]:** a Tauri 2 `ipc::Channel` sending raw bytes per pane, which is Tauri's recommended
  streaming path. It's faster than events: no JSON/base64. The `pty://exit` event stays an event.
- **Flow control:** the UI acks bytes after the xterm write callback; the batcher pauses above 1 MB unacked. This
  is what stops the 100 MB `cat` freezing the UI.
- **Commands:** `pty_spawn` (shell, cwd, env, cols, rows, channel) → `PaneId`, plus `pty_write`, `pty_resize`,
  `pty_kill`, `pty_ack`, all allow-listed.
- **UI (`ui/src/terminal/`):**
  - `TerminalPane.tsx`, using `@xterm/xterm` with the webgl addon (falls back to the DOM renderer on context
    loss), fit and unicode11 (emoji widths).
  - `writeScheduler.ts` concatenates chunks and writes once per `requestAnimationFrame`.
  - Resize is debounced (50 ms), then fit, then `pty_resize`.
  - Raw bytes go to xterm, which decodes UTF-8 split across chunks.
- **Shutdown:** on `CloseRequested` / `RunEvent::Exit`, `kill_all()`: SIGHUP to the process group on Unix (via
  `nix`, for grandchildren); on Windows, close ConPTY and kill the child. A bounded wait follows.
- **Scrollback:** xterm's ring buffer, 10,000 lines by default, set through a constant now and in Settings from 1B.
- **Tests:**
  - Rust: batcher time/size flush; spawn `echo` on every OS; resize; kill leaves no orphan process.
  - Vitest: write scheduler (fake rAF), resize debounce.
  - Bench: a `criterion` batcher throughput test, plus `scripts/bench-cat.ts` (makes a 100 MB file in a temp
    dir, runs it in the app, logs rAF frame-time p50/p95/max and long tasks).
- **Manual checklist:** vim, htop/top, less, `git log --graph --color`, Unicode/emoji, Ctrl+C, resize, on each OS.

## Phase 1B: Tabs, panes, settings, restore
- **Visual design first (requested 2026-12-21: "I don't want it to look like a basic terminal"):** before
  building the 1B screens, design Lumen's look; you review it afterwards from screenshots in `docs/design/`
  (you asked me not to wait for approval): window chrome / custom title bar, tab bar,
  pane dividers, colour system, typography, icons, empty and focus states. Later phases (blocks, palette, Learn,
  Claude panel) reuse this design system.
- **Store (`ui/src/store/layout.ts` + pure `layout/tree.ts`):**
  - `Tab { id, title, root: PaneNode }`, where `PaneNode = Leaf { paneId, profileId } | Split { dir, ratio, a, b }`.
  - Operations: split, close (collapses into the sibling), resize, zoom, directional focus (O(n) rectangle walk).
  - Tests: unit tests plus `fast-check` property tests checking tree invariants.
- **UI:**
  - Split by drag handle (pointer events), keyboard shortcuts or the right-click menu.
  - Resize by dragging dividers; close/zoom pane.
  - **[DECIDE] Radix primitives**: context-menu, dropdown, dialog, tabs, select, slider. Small, maintained and
    accessible.
- **`crates/storage` [DECIDE schema]:**
  - Uses `rusqlite` with the `bundled` feature; a test confirms FTS5 is included.
  - Hand-rolled migrations on `PRAGMA user_version` (a few lines, no extra crate). WAL mode, one writer thread.
  - DB lives in the Tauri app-data dir.
  - Tables: `settings(key PK, value JSON)`, `profiles(id, name, shell, args, env, cwd, theme_id, font, cursor,
    opacity…)`, `sessions(id, saved_at, layout JSON)`, `session_panes(session_id, pane_id, cwd, scrollback)`.
- **Settings UI (`ui/src/settings/`):**
  - Covers default shell, font + size, theme, cursor, scrollback, opacity/blur, and keybindings with recording and
    conflict detection, plus VS Code and iTerm presets.
  - Changes apply live through the Zustand store → xterm `options`, with no restart.
  - Fonts listed via `fontdb` [DECIDE], filtered to monospace.
- **Profiles:** per-shell profiles with a live preview xterm rendering sample ANSI output.
- **Themes:** 8+ JSON themes: Lumen Dark/Light, Solarized Dark/Light, Dracula, Nord, Gruvbox and Catppuccin, all
  MIT/open, with attribution in NOTICE.
- **Opacity/blur:** `window-vibrancy` (tauri-apps) on macOS and Windows. Linux gets opacity only, with blur up to
  the compositor (a documented limit).
- **Session restore:**
  - On close, save tabs, the pane tree, each pane's cwd and its last N lines (default 1,000) via
    `@xterm/addon-serialize`.
  - On launch, rebuild the tree, write the saved scrollback, add a "restored" divider, then spawn the shell in the
    saved cwd.
  - The cwd comes from OSC 7 once Phase 2 lands. Until then it's best effort: `/proc/<pid>/cwd` on Linux,
    `proc_pidinfo` on macOS; Windows uses the start dir (limit).
- **Shell picker:**
  - `detect_shells()` reads `/etc/shells` plus PATH on Unix.
  - On Windows: pwsh, powershell, cmd, Git Bash and WSL distros via `wsl.exe -l -q` (gotcha: the output is
    UTF-16).
- **Acceptance:** 4 panes in one tab, theme and font changed live, quit, relaunch, and everything is restored.

## Phase 1C: Core extras
- **Action registry (`ui/src/palette/registry.ts`):** `Action { id, title, category, keybinding?, when?, run }`.
  Every feature here registers an entry; the full palette UI arrives in Phase 3.
- **Search:**
  - Current pane: `@xterm/addon-search` (regex, case toggle).
  - All tabs: a Rust per-pane ANSI-stripped ring-buffer mirror (`vte` parser), searched with the `regex` crate.
    O(total bytes), bounded memory. Results jump to the tab, pane and line.
- **Links:**
  - URLs via `@xterm/addon-web-links`.
  - A custom provider for paths (`path:line:col`), checked through an allow-listed read-only `fs_stat` command.
  - Actions: open file and reveal folder (`tauri-plugin-opener`), and "cd here" (shell-aware quoting written to
    the PTY).
- **Paste warning:** multi-line pastes open a dialog with a preview and Paste / Paste as one line / Cancel.
  Bracketed paste is respected.
- **Notifications:** `CommandFinished { pane, duration, exit }` type plus `tauri-plugin-notification`, stubbed
  (wired in Phase 3).
- **Quake window:** `tauri-plugin-global-shortcut` toggles a separate top-of-screen window (default Ctrl+`) with a
  slide animation. **Risk:** global shortcuts on Linux Wayland are limited, which I'll document.
- **Broadcast:** a per-tab toggle; `pty_write_many(panes, data)` makes one IPC call.
- **Inline images:** `@xterm/addon-image` covers **Sixel + iTerm IIP**. **Risk/[DECIDE]:** that addon has no
  Kitty graphics protocol. Kitty support would need a custom APC `_G` parser in Rust plus image decorations, so I
  propose it as a separate sub-plan.
- **SSH (`crates/ssh`):**
  - Uses `russh` (with its keys module) + `russh-sftp`, keys and passwords stored in the OS keychain via
    `keyring`, and ssh-agent support.
  - Hosts are stored in SQLite.
  - known_hosts uses trust on first use with a fingerprint dialog; a changed host key is a hard warning, never
    auto-accepted.
  - An SSH session is a `PaneBackend`, so it opens in a normal tab.
  - SFTP browser: virtualised list (`@tanstack/react-virtual`), upload/download with progress.
  - A "use system ssh" option opens `ssh host` in a PTY, which honours `~/.ssh/config`.
- **Acceptance:** each feature has a palette entry, a test, and manual test steps in `docs/manual-tests.md`.

## Phase 2: Shell integration + command blocks
- **Hooks (`shell/`):** each emits OSC 133 A/B/C/D;exit and OSC 7, plus the command text as a key=value parameter
  on 133;C (kitty-style).
  - bash: `--rcfile` wrapper that sources the user's rc, then a minimal preexec/precmd (DEBUG trap +
    PROMPT_COMMAND).
  - zsh: temporary `ZDOTDIR` that restores the user's `ZDOTDIR` and sources their files, then `add-zsh-hook`. This
    is the approach kitty and VS Code use, and it coexists with oh-my-zsh, starship and p10k instant prompt.
  - fish: `XDG_DATA_DIRS` → `vendor_conf.d/lumen.fish`.
  - pwsh: wraps `prompt` plus a PSReadLine Enter handler, loaded after the user's profile.
  - User dotfiles are never edited.
- **Context OSC:** the hooks also send a Lumen private OSC with `VIRTUAL_ENV` / `CONDA_DEFAULT_ENV`, used by the
  Phase 3 context bar.
- **Parser (`crates/shell-integration`):**
  - Single-pass byte state machine: Ground/Esc/Osc/OscEsc.
  - O(n), with a fixed 4 KB OSC buffer that's reused, so the hot path doesn't allocate.
  - Sequences split across chunks are handled; unrelated OSCs pass through.
  - Lumen markers are stripped from display, and events carry byte offsets.
  - It also detects alt-screen (DECSET 47/1047/1049) for Phase 3.
  - It runs in the batcher thread. Each Channel message becomes `{ data, events[{offset, kind}] }`, so the UI can
    place xterm markers at exact positions.
- **Blocks (`crates/blocks`):**
  - `BlockTracker` per pane turns events into
    `Block { id, pane_id, command, cwd, started_at, ended_at, exit_code, output_range }`.
  - If D is missing before the next A, the block closes with exit unknown.
  - Persisted through a writer thread with batched transactions.
  - `blocks_fts` (FTS5, external content) on command + output. Output is ANSI-stripped and capped at the first and
    last 64 KB per block **[DECIDE cap]**.
- **UI (`ui/src/blocks/`):**
  - Blocks are xterm decorations: gutter, exit badge, and a hover toolbar with Copy command / Copy output /
    Re-run / Share (markdown) / Explain (stub). Output stays in xterm, so performance holds, instead of a separate
    DOM per block.
  - A sticky header shows the running command.
  - History timeline panel: virtualised, with FTS search and cwd / exit / date filters via paged `history_search`.
- **Fallback:**
  - No 133;A within a few seconds of the first output → blocks are disabled for that pane, with a "shell
    integration off — fix" hint.
  - Malformed markers never break the session.
- **Tests:**
  - Golden files: real captured byte streams in `tests/golden/`, with `UPDATE_GOLDEN=1` to regenerate.
  - `cargo-fuzz` target (nightly CI, time-boxed) and a criterion parser throughput bench.
  - Headless Rust harness: drives each shell through 20 commands and asserts the blocks. Runs bash, zsh, fish and
    pwsh on Linux CI, zsh and bash on macOS, pwsh on Windows.
  - Search bench at 100k synthetic blocks, < 50 ms.

## Phase 3: Friendliness layer
- **Palette (Ctrl/Cmd+K):**
  - Lists every action in the central registry.
  - Action ids and titles are mirrored to Rust; `palette_search` uses `nucleo-matcher` and returns ranked ids plus
    match indices for highlighting.
- **Input editor (CodeMirror 6):**
  - Overlays the input region (between B and C) when integration is on and the alt screen is off. It drops back to
    raw mode automatically for vim, htop and any alt-screen app.
  - Features: mouse cursor, multi-line (sent with bracketed paste), shell highlighting
    (`@codemirror/legacy-modes`), undo, and history up/Ctrl+R from the blocks DB.
  - **Risk:** this bypasses the shell's own line editor (vi-mode, custom widgets), so a per-profile "raw input"
    toggle stays available.
- **Autocomplete (Rust module `learn::complete` [DECIDE: or a new `crates/complete`]):**
  - Sources: PATH executables (cached, rebuilt when PATH changes), flags from completion specs, paths (`read_dir`,
    capped at 1,000), git branches (`git2`), and npm/pnpm/yarn scripts.
  - Ranking uses nucleo, with p95 logged through `tracing` and a budget of < 5 ms per keystroke.
  - **Ordering note:** this needs the completion-spec data, so that part of the `data/` pipeline moves into
    Phase 3.
- **Friendly errors:**
  - `data/errors.yaml` rules: exit code + output pattern → plain-language cause + fix actions. Covers 127/126,
    permission denied, no such file, port in use.
  - Typos: a BK-tree over PATH executables (Damerau-Levenshtein, d ≤ 2; average sub-linear), built off-thread at
    startup. Gives "Did you mean `python`?" plus a button that inserts (never runs) the fix.
- **Context bar:**
  - Shows cwd (OSC 7), git branch, ahead/behind and dirty state (git2, cached per repo, refreshed when a block
    ends, time-boxed for huge repos), venv (hook OSC), Node version (cached `node --version` per PATH) and the last
    exit code.
- **Workflows:**
  - YAML `{ name, description, params[{name, default, description}], steps[{command, description}] }` with
    `{{param}}` slots.
  - Saved from a block or a selection, stored in SQLite, export/import as YAML.
  - The parameter form shows the final commands before anything runs. Steps run one by one, each waiting for the
    previous block's D event, and stop on failure.
  - **[DECIDE] YAML crate:** `serde_yaml` is archived; candidate `serde_yaml_ng`. Also used by Phase 4.
- **Notifications:** a block over 10 s that ends while the window is unfocused triggers an OS notification for
  success or failure.
- **Acceptance:** a test asserts every feature has a registry entry; Playwright walks discovery from the palette;
  autocomplete latency is logged.

## Phase 4: Learn mode
- **`data/` pipeline:**
  - Scripted in TS, run with pnpm. Downloads tldr pages (CC BY 4.0, attribution in NOTICE) and withfig
    completion specs (MIT), both pinned by commit SHA + checksum, so the build is reproducible.
  - Builds `explain.sqlite`:
    - `commands(name, summary, examples)`
    - `options(command, path, names, takes_arg, description)`
    - FTS + indexes
  - Size budget 15 MB, checked in CI.
- **Parser (`crates/learn`):**
  - `tree-sitter` + `tree-sitter-bash` produce segments: Program, Subcommand, Flag(+value), Argument, Pipe,
    Redirect, Operator, Subshell, Variable. Each maps to an explanation, with unknown segments marked clearly.
  - **Limit:** fish and pwsh syntax get a token-level fallback.
- **Hover-to-explain:** a CodeMirror hover extension in the input editor, plus the block command headers. Works
  offline and fast.
- **Command builder:**
  - A form generated from the spec: checkbox for boolean flags, input for valued ones, select for enums.
  - The command builds live; Insert puts it in the editor and never runs it.
- **Danger shield:**
  - `data/danger-rules.yaml` holds AST predicates (program, flags, argument patterns) plus a pipeline/regex
    fallback, each with severity, explanation and a safer alternative.
  - Covers rm -rf / or ~, chmod -R 777, dd to a device, mkfs, curl|sh, fork bombs, force-push to main and more.
  - Checked in Rust on Enter, in under 1 ms. The dialog offers Run anyway / Cancel.
  - **Limit:** it's fully reliable with the input editor. In raw mode it's best effort, reading the input line from
    the xterm buffer.
- **AI (only on explicit action; global AI-off switch, off until enabled):**
  - Provider trait: Claude API (`reqwest` + rustls; default `claude-sonnet-5-5`, `claude-haiku-5-5` for cheap
    calls; key in keychain) or Ollama on localhost.
  - Context sent: cwd, shell, OS.
  - Redaction pass: tokens/keys (sk-ant, AWS, GitHub, Bearer), private-key blocks, sensitive `.env`-style values
    and high-entropy strings. A "what will be sent" preview is shown.
  - Results are labelled AI, explained, and inserted only, never run.
  - Plain English → command and Error doctor both go through this path.
- **Lessons:**
  - YAML `{ title, shells, steps[{ instruction, hint, expect (pattern), check: file_exists | exit_code |
    output_contains | cwd_is }] }`.
  - Each run gets a sandbox dir in app data, reset per run. Steps are verified from block events.
  - XP + streaks (local date) are stored in SQLite.
  - The Learn drawer shows the step, a hint and progress.
  - Five lessons: navigation, files, pipes & redirects, permissions, git basics.
  - **Windows:** lessons declare which shells they support and point to WSL/Git Bash where they need to.
- **Skill level:** Beginner gives inline hints and auto-explain. Intermediate shows them on hover. Pro turns hints
  off. The danger shield stays on at every level, but individual rules can be disabled.
- **Acceptance:** lesson 1 completes without outside help (a scripted Playwright run plus a manual run with you);
  explain works with the network off; AI features are visibly labelled.

## Phase 5: Integrations
**Claude Code bridge (`crates/claude-bridge`) [DECIDE approach]:**
- **Recommended transport:** spawn `claude -p --output-format stream-json --input-format stream-json --verbose`,
  with `--permission-prompt-tool` pointing at a small MCP server that Lumen hosts (`rmcp`, the Rust MCP SDK).
  Every permission request then comes to Lumen's dialog.
- **Rejected:** the TS Agent SDK, which would need a Node sidecar and break the 20 MB installer budget.
- **Detection:** `claude` on PATH, then `claude --version`, checked against a supported-version table.
- **Line-by-line parser:** `BufRead` lines into serde, O(line).
  - Typed events: system/init, assistant (text, tool_use), user (tool_result), stream partials, result (usage,
    cost).
  - Unknown types are logged and shown as raw cards. Repeated parse failures fall back to a plain tab.
- **Permission dialog:** Once / Always for this project / Deny with reason.
  - "Always" writes an explicit rule you chose. Nothing is ever auto-approved.
- **Diffs:**
  - Edit/Write/MultiEdit inputs are shown in a side-by-side diff (`similar`).
  - Per-hunk Accept/Reject is applied by answering the permission request with an `updatedInput` that holds only
    the accepted hunks.
- **Checkpoints (`crates/git`):**
  - Before each approved edit, the work tree is snapshotted through a temporary index (the user's index is never
    touched) and committed to `refs/lumen/checkpoints/<session>/<n>`.
  - Timeline with one-click restore, after a dialog confirming which files will change.
  - Non-git folders get per-file snapshots in app data.
- **UI (`ui/src/claude/`):**
  - Chat stream, collapsible tool cards (Read, Edit, Write, Bash, Grep/Glob, web, MCP) and a todo panel built from
    TodoWrite.
  - Meters: context % (usage against the model's window), tokens and cost (`total_cost_usd`).
  - Session browser: indexes `~/.claude/projects/*/*.jsonl` into FTS; offers resume (`--resume`) and fork
    (`--fork-session`). The file format is undocumented, so parsing fails soft.
- **Visual editors:** `CLAUDE.md` (markdown + preview), `.mcp.json`, hooks and settings at user/project/local
  scope. Forms plus a raw JSON tab, validated before save.
- **Always available:** "Run Claude in a plain tab".
- **`AgentAdapter` trait:** `detect`, `start`, `send`, `respond_permission`, plus a normalised `AgentEvent` stream,
  so other CLIs can plug in later.

**Git panel (`crates/git`, git2):**
- Status; stage/unstage per file and per hunk (`apply` to the index); commit and amend.
- Branch list, switch and create (switching is refused with a reason when it would lose work).
- Conflict helper: ours / theirs / both per hunk, then mark resolved.
- Push/pull run real `git` in a pane, which avoids credential handling.

**Docker panel:**
- `bollard` (maintained; Unix socket / Windows named pipe).
- Lists containers and images, streams logs into a bounded buffer, and offers start/stop/restart.
- "Open shell" starts a pane running `docker exec -it <id> sh` (bash if present).
- Shows a hint when Docker isn't installed.

**Package scripts:**
- Detects `package.json` (package manager from the lockfile), `pyproject` (project/poetry/uv scripts) and
  `Cargo.toml` (run/test/build/bins), and shows them as buttons.
- A button types the command into the active pane as a visible block.

**Acceptance:**
- End to end: ask for a change, review the diff, accept one hunk and reject another, then roll back via a
  checkpoint.
- Automated with recorded stream-json fixtures, plus one real live run with you.

## Phase 6: Polish, plugins, release
- **Accessibility:**
  - xterm screen-reader mode, ARIA labels everywhere, roving-tabindex keyboard navigation, visible focus.
  - A high-contrast theme (WCAG AAA) and reduced motion (the OS setting plus a toggle).
  - `@axe-core/playwright` in CI.
- **Onboarding:** skippable first-launch tour that sets skill level, theme, default shell and AI on/off (default
  off). It can be reopened from the palette.
- **Plugin SDK (`plugin-sdk/`, `@lumen/plugin-sdk`):**
  - Manifest `lumen-plugin.json` declares id, version, entry and permissions (commands, panels, themes, lessons,
    pty.read, pty.write, network).
  - Panels run in a sandboxed iframe (`allow-scripts`, no same-origin, strict CSP); logic runs in a Worker.
  - All calls go through a capability-checked RPC host; plugins never reach Tauri IPC directly.
  - Permissions are shown at install, with enable/disable/uninstall.
  - An example plugin ships with a panel, a theme and a lesson.
  - A plugin registry and signing are out of scope for v1.
- **Performance gates in CI:**
  - Measured: cold start to first prompt (timestamped logs, xvfb on Linux), key → render latency (performance
    marks around echo), idle RSS across all processes including the WebView, installer size, and the 100 MB cat
    frame times.
  - The build fails on any §8 breach.
- **Telemetry:**
  - Opt-in crash reports: a panic hook plus a local crash file, uploaded only with consent.
    **[DECIDE backend]:** self-hosted or Sentry.
  - Opt-in anonymous usage stats with a documented schema; everything off by default.
- **Release (`release.yml` on tag, tauri-action):**
  - macOS universal build with codesign + notarisation (needs your Apple Developer ID).
  - Windows signing (needs your certificate or Azure Trusted Signing).
  - Linux AppImage, .deb and .rpm.
  - `tauri-plugin-updater` with a minisign keypair (private key in GH secrets), `latest.json` on GitHub Releases.
- **Docs and community:**
  - `docs/` content: getting started, features, writing lessons, writing plugins. **[DECIDE]** VitePress or plain
    Markdown.
  - CONTRIBUTING.md, CODE_OF_CONDUCT.md (Contributor Covenant), issue templates (bug, feature, lesson), and labels
    including "good first issue" via `gh label`.
  - **[DECIDE] project licence:** MIT/Apache-2.0 dual is the Rust norm. NOTICE covers tldr and the themes.
- **Acceptance:** a signed v1.0.0 installs on all 3 OSes and auto-updates from a v0.9.x test release; every budget
  passes in CI.

---

## Decisions I'll raise at the start of each phase
| Phase | Decision |
|---|---|
| 0 | tauri-specta + specta for IPC codegen |
| 1A | Tauri Channel (raw bytes) for PTY output, not events; ack-based flow control |
| 1B | SQLite schema v1; Radix, fontdb, window-vibrancy deps |
| 1C | Kitty graphics as its own sub-plan; russh + keyring + russh-sftp deps |
| 2 | Output cap per block for FTS; hook injection method per shell |
| 3 | YAML crate; where autocomplete lives; completion-spec data moved earlier |
| 4 | Data licences + 15 MB budget; AI default model; redaction rules |
| 5 | Claude bridge = CLI stream-json + Lumen MCP permission tool; bollard |
| 6 | Crash backend; docs generator; licence; your signing certificates |

## Verification overview
- Every step: fmt, clippy, cargo test, pnpm lint and pnpm test pass locally (real output reported), and CI is green
  on ubuntu, macos and windows.
- Every phase: its acceptance checks above, the manual checklist in `docs/manual-tests.md` (macOS run by me via
  screenshots; Linux/Windows steps for you), perf numbers in `docs/perf.md`, and the Part C hardening pass.
- **Starting point once approved:** Part A, then Phase 0. I stop after Phase 0's wrap-up for your go-ahead on 1A.
