# Lumen — project brief

You are the lead engineer on **Lumen**, an open-source, cross-platform (Windows, macOS, Linux) desktop terminal. Lumen does everything a modern terminal does (Windows Terminal, iTerm2, Warp, Kitty), but is far easier to use, teaches beginners how the terminal works while they use it, and has first-class built-in support for Claude Code and other CLI tools.

## 0. Run / test / build (kept current)

Prerequisites: Rust stable (rustup, see `rust-toolchain.toml`), Node 20+, pnpm. Linux/Windows extras in `README.md`.

| Task | Command |
|---|---|
| Install JS deps | `pnpm install` |
| Run the app (dev) | `pnpm tauri dev` |
| Debug build, no installer | `pnpm tauri build --debug --no-bundle` |
| Rust format / lint / test | `cargo fmt --all` · `cargo clippy --workspace --all-targets -- -D warnings` · `cargo test --workspace` |
| UI lint / test | `pnpm lint` · `pnpm test` |
| Benchmarks | `node scripts/make-bench-file.mjs 100` · `cargo run --release -p lumen-pty --example cat_bench -- <file>` · `cargo bench -p lumen-pty` · `VITE_LUMEN_BENCH=1 pnpm tauri build --no-bundle` (frame-time overlay) · `cargo bench -p lumen-shell-integration` (marker parser) · `cargo bench -p lumen-storage` (history search, 100k) · `cargo bench -p lumen-complete` (autocomplete, typos) · `cargo bench -p lumen-learn` (explaining a command) · `cargo run --release -p lumen-blocks --example cat_history -- <file>` (throughput with history on) |
| UI in a browser, no Rust core | `VITE_LUMEN_MOCK_CORE=1 pnpm --filter @lumen/ui exec vite --port 1421` (design work; see `docs/design/`) |
| Real-shell hook tests | `cargo test -p lumen-shell-integration --test shells` (skips shells that aren't installed) |
| End-to-end tests (mock core) | `pnpm e2e` (reuses a mock server already on 1421) |
| Real `claude`, no account or cost | `cargo test -p lumen-claude-bridge --test real_claude` (against `tests/agent/fake-api.mjs`; skips without `claude` and `node`) |
| Docker panel's core on a real container | `LUMEN_TEST_CONTAINER=<full id> cargo test -p lumen --lib docker -- --ignored` (stops and starts it: use one made for this) |
| Rebuild the autocomplete data | `node data/build-specs.mjs` (downloads pinned specs; writes `crates/complete/specs.db`) |
| Rebuild the explanation data | `node data/build-explain.mjs` (downloads pinned tldr pages; writes `crates/learn/explain.db`) |
| Regenerate IPC TS bindings | `cargo test -p lumen --lib export_bindings` (writes `ui/src/ipc/bindings.ts`) |

Full build plan (all phases): `docs/PLAN.md`.

## 1. Product goals

- A first-year student can open Lumen on day one and use it without reading docs.
- A senior engineer still prefers it on day 1,000 because it is fast and powerful.
- Claude Code is one integration among several — Lumen is a general terminal first.

## 2. Design principles (non-negotiable)

1. **The real shell always runs underneath.** Never simulate a shell. Every command goes to a real PTY.
2. **Everything is discoverable** — via the command palette (Ctrl/Cmd+K), right-click menus, or hover.
3. **Explain, don't block.** Warnings teach; the user stays in control. Never auto-run AI-generated commands.
4. **Fast first.** Any feature that breaks a performance budget (section 8) is redesigned or cut.
5. **Beginner → Pro on one switch.** Hints fade as skill level rises (Beginner / Intermediate / Pro).
6. **Local and private by default.** Nothing leaves the machine without an explicit user action.

## 3. Feature layers (priority order)

### Layer 1 — Core terminal (must match the best terminals)
Tabs; split panes (drag to split, saved layouts); shell picker (bash, zsh, fish, PowerShell, cmd, WSL); visual profile editor; SSH manager (saved hosts, key manager, SFTP browser); search across tabs and history (regex, filters); history timeline (cwd, time, exit code); one-click copy of a command or its output; multi-line paste warning; theme gallery, font picker, opacity/blur; visual keybinding editor with VS Code / iTerm presets; clickable paths and URLs (open file / open folder / cd); inline images (Kitty + Sixel); notifications when long commands finish or fail; Quake-style drop-down hotkey; broadcast input to all panes; full session restore (tabs, cwd, scrollback).

### Layer 2 — Friendliness layer
- **Command blocks:** each command + output = one card with Copy, Re-run, Share, Explain.
- **Modern input editor:** mouse cursor placement, multi-line, syntax highlighting, undo.
- **Rich autocomplete:** commands, flags, paths, git branches, npm scripts — each with a one-line description.
- **Command palette (Ctrl/Cmd+K):** every action searchable by name.
- **Friendly errors:** e.g. `command not found: pyhton` → "Did you mean `python`?" + fix button.
- **Context bar:** cwd, git branch/status, Python/Node version, last exit code.
- **Workflows:** saved multi-step commands with fill-in-the-blank parameters, shareable.
- **Zero-config defaults** that look and work great on first launch.

### Layer 3 — Learn mode
- **Hover to explain** every part of a command (program, subcommand, each flag, args).
- **Plain English → command** (shown with explanation, runs only on confirm).
- **Command builder:** checkbox form for a command's flags that builds the command live.
- **Error doctor:** cause + suggested fix for failed commands.
- **Danger shield:** detects risky commands (`rm -rf /`, `chmod -R 777`, `dd of=/dev/…`, `curl … | sh`, etc.), explains the effect, asks before running.
- **Lessons:** YAML-defined interactive courses (navigation, files, pipes, permissions, git, SSH) in a sandbox folder, auto-checked steps, XP and streaks.
- **Skill-level switch:** Beginner (hints everywhere), Intermediate (on hover), Pro (off).

### Layer 4 — Integrations
- **Claude Code panel:** tool calls as collapsible cards, side-by-side diffs with per-hunk Accept/Reject, permission dialogs (Once / Always for this project / Deny), live todo/plan panel, context + cost meter, session browser (search/resume/fork), git checkpoints before every edit with one-click rollback, visual editors for `CLAUDE.md`, MCP servers, hooks and settings. Claude Code must also run normally in a plain tab.
- **Git panel:** status, staging, branch switcher, conflict helper.
- **Docker panel:** containers, logs, start/stop, exec into shell.
- **Package managers:** npm / pip / cargo scripts as buttons.
- **Generic agent layer** so other AI CLIs can plug into the same panel.
- **Plugin API (TypeScript, sandboxed):** panels, commands, lessons, themes.

## 4. Architecture

```
┌──────────── Interface (React + TypeScript) ────────────┐
│ Terminal panes │ Blocks + palette │ Learn │ Claude panel│
└───────────────▲─────── Tauri IPC (commands + events) ───┘
                │
┌───────────────▼──────── Core (Rust, inside Tauri) ──────┐
│ PTY manager │ Shell hooks │ Block store │ Learn engine │ │
│ Claude bridge │ SSH │ Git │ Storage                     │
└───────────────▲── PTY bytes, JSON events, API calls ────┘
                │
┌───────────────▼──────────── Your system ────────────────┐
│ bash/zsh/fish/pwsh │ Claude Code (Agent SDK) │ git/Docker│
│ SSH │ AI models (Claude API, Ollama)                     │
└─────────────────────────────────────────────────────────┘
```

Rules:
- The UI **only draws**. All I/O, parsing, search and heavy work happens in Rust.
- UI ↔ core communicate **only** through typed Tauri commands and events. Keep a single `ipc` module on each side with shared, versioned types.
- Never block the UI thread. Never block the PTY reader thread.

### 4.1 PTY loop
1. Key press in xterm.js → `pty_write` IPC → Rust writes bytes to the PTY.
2. A dedicated reader thread reads PTY output.
3. Output is **batched** (flush every ~8 ms or 64 KB, whichever first) and emitted as one event.
4. UI writes to xterm.js at most once per `requestAnimationFrame`.

### 4.2 Shell integration
Inject hook scripts (bash, zsh, fish, PowerShell) on spawn **without editing the user's dotfiles** (use env vars + a sourced rc wrapper). Hooks emit:
- `OSC 133;A` prompt start · `OSC 133;B` input start · `OSC 133;C` command start · `OSC 133;D;<exit>` command end · `OSC 7` cwd.
The core strips these from display and uses them to build blocks. If markers are missing (custom prompts break them), fall back gracefully to a plain terminal — never break the session.

### 4.3 Block model
`Block { id, pane_id, command, cwd, started_at, ended_at, exit_code, output_range }` stored in SQLite (FTS5 index on command + output text) for history search and session restore.

### 4.4 Learn engine
- Parse commands with tree-sitter-bash.
- Explanations come from a **local SQLite DB** built from `tldr` pages + open-source completion specs (offline, instant).
- AI features (English → command, error doctor) call the Claude API or a local Ollama model, with cwd, shell and OS as context. Output is **shown, never auto-run**.
- Danger shield = a rule set checked before Enter is sent to the PTY.
- Lessons = YAML (steps, expected command, check such as `file_exists` / `exit_code == 0`), verified by listening to block events.

### 4.5 Claude bridge
- Use the Claude Agent SDK, or spawn `claude -p --output-format stream-json --input-format stream-json`.
- Parse **line by line** as events arrive; never re-parse the whole log.
- Map each event type (assistant message, tool_use, tool_result, permission request, usage/cost) to a typed UI component.
- Before any file edit, create a git checkpoint on a hidden ref (e.g. `refs/lumen/checkpoints/<id>`).
- Never auto-approve Claude Code permission requests.
- Version-check the event schema and fail soft (fall back to a plain tab) on unknown formats.

## 5. Tech stack

| Layer | Choice |
|---|---|
| App shell | Tauri 2 |
| Core | Rust (stable), Tokio |
| PTY | `portable-pty` (Unix PTY + Windows ConPTY) |
| Terminal rendering | xterm.js + WebGL addon + fit addon |
| UI | React + TypeScript + Vite |
| State | Zustand |
| Styling | Tailwind CSS + Radix UI primitives |
| Storage | SQLite via `rusqlite` (FTS5) |
| Parsing | tree-sitter + tree-sitter-bash |
| Fuzzy search | `nucleo` |
| SSH | `russh` |
| Git | `git2` |
| Diff | `similar` (Myers, O(ND)) |
| Input editor | CodeMirror 6 |
| AI | Claude API, Ollama (optional), Claude Agent SDK |
| Tests | `cargo test`, Vitest + Testing Library, Playwright, `cargo-fuzz` |
| CI/CD | GitHub Actions (Windows, macOS, Linux) |

Before adding any new dependency, tell me why, its size, and whether it's maintained.

## 6. Repository structure

```
lumen/
├── src-tauri/                 # Tauri app: main.rs, IPC registration, tauri.conf.json
├── crates/
│   ├── pty/                   # spawn, resize, read/write, batching
│   ├── shell-integration/     # OSC 133/7 parser, hook injection
│   ├── blocks/                # block model, history, session restore
│   ├── storage/               # SQLite schema, migrations, FTS
│   ├── complete/              # autocomplete, ranking, error help, workflows
│   ├── learn/                 # parser, explain DB, danger rules, lessons
│   ├── ai/                    # Claude and Ollama, redaction, prompts, API key
│   ├── claude-bridge/         # Agent SDK / stream-json process + events
│   ├── ssh/                   # russh client, host store, SFTP
│   ├── git/                   # status, staging, checkpoints
│   ├── diff/                  # comparing files part by part, writing out hidden characters
│   └── tools/                 # runs git, docker and claude with time and size limits
├── ui/
│   └── src/{terminal,blocks,palette,learn,claude,git,docker,scripts,tools,settings,store,ipc}/
├── shell/                     # bash.sh, zsh.zsh, fish.fish, pwsh.ps1 hooks
├── lessons/                   # YAML lesson packs
├── data/                      # scripts that build the explain DB
├── plugin-sdk/                # TypeScript API for plugin authors
├── tests/e2e/                 # Playwright
└── .github/workflows/         # lint, test, build, sign, release
```

## 7. Engineering conventions

- **Rust:** `cargo fmt`, `cargo clippy -- -D warnings`, no `unwrap()`/`expect()` outside tests; use `thiserror` for library errors, `anyhow` only at app edges. Document every public item.
- **TypeScript:** `strict: true`, no `any`, ESLint + Prettier. Components small and typed; business logic outside components.
- **IPC:** every command has typed request/response structs shared via generated TS types (e.g. `ts-rs` or `specta`).
- **Algorithms:** always choose the most efficient approach. State time and space complexity in a comment for any non-trivial function (search, diff, parsing, batching). Avoid O(n²) on output, history, or blocks.
- **Memory:** bounded data structures everywhere (ring buffer for scrollback, capped caches, virtualized lists).
- **Cross-platform:** every feature must work on Windows, macOS and Linux. Use `cfg` gates, never assume `/bin/bash` or `/` paths.
- **Commits:** small, conventional commits (`feat:`, `fix:`, `perf:`, `test:`). One logical change per commit.
- **Tests:** every new module ships with tests. Bug fixes ship with a regression test.
- **Docs:** update `CLAUDE.md` (decisions log section) and `README.md` when architecture or setup changes.

## 8. Performance budgets (enforced in CI)

| Metric | Budget |
|---|---|
| Cold start → usable prompt | < 300 ms |
| Key press → screen | < 10 ms |
| `cat` of a 100 MB file | no UI freeze |
| Frame time while scrolling | < 16 ms |
| Idle memory, one tab | < 80 MB |
| Installer size | < 20 MB |

## 9. Security and privacy rules

- History, blocks, settings stay local (SQLite). Optional sync must be end-to-end encrypted.
- No AI call without an explicit user action (Explain / Ask / Fix). Global "AI off" switch.
- Redact secrets (API keys, tokens, private keys, `.env` values) before any AI call.
- Input typed at password prompts (`sudo`, ssh) is never stored or sent.
- SSH keys and API keys live in the OS keychain (`keyring` crate), never plain files.
- Tauri capabilities: allow-list every IPC command; no generic shell/exec from the UI.
- Plugins run sandboxed with declared permissions shown at install.
- Telemetry off unless the user opts in.

## 10. How you (Claude Code) should work on this repo

1. Work **one phase at a time**. Start each phase in plan mode: list files to create/change, risks, and tests. Wait for my approval.
2. After each step, run `cargo fmt`, `cargo clippy`, `cargo test`, `pnpm lint`, `pnpm test`, and fix everything before moving on.
3. At the end of each phase: summarise what was built, how to run it, how to test it manually, known limitations, and append a dated entry to the "Decisions log" in `CLAUDE.md`.
4. If a requirement is ambiguous or a decision is hard to reverse (schema, IPC contract, dependency), ask me first.
5. Prefer reusing proven libraries over writing complex subsystems (e.g. terminal emulation = xterm.js).
6. Never weaken security rules or performance budgets to make something work — tell me the trade-off instead.

## 11. Decisions log

- **2026-12-20 — Project created.** Full brief kept as `CLAUDE.md` (overrides the 40-line rule of the parent `trials/` workspace for this project). Rust installed via rustup. Private GitHub repo `lumen` runs CI on Ubuntu, macOS and Windows. Each finished step is committed (conventional commits) and pushed. The approved plan for all phases lives in `docs/PLAN.md`.
- **2026-12-20 — Phase 0 (Foundation) done.** Tauri 2.13 (not the 3.0 alpha), Rust pinned to 1.100.1 in `rust-toolchain.toml`, edition 2024. IPC codegen: `tauri-specta` 2.0.0-rc.30 + `specta` rc.29 (commands need no `#[specta::specta]` in this rc); bindings regenerated by the `export_bindings` test, and CI fails on a diff. Commands are allow-listed through `build.rs` `AppManifest` + `capabilities/default.json`. `IPC_SCHEMA = 1`, and the UI refuses a mismatch. TypeScript held at 6.0.3 because typescript-eslint 8.76 supports only < 6.1. `.gitattributes` forces LF so Prettier passes on Windows. CI builds `--debug --no-bundle`; installers come in Phase 6. Debug binary is 30 MB unoptimised (installer budget checked in release builds later).
- **2026-12-21 — Phase 1A (terminal pane) done.** `portable-pty` 0.9 with three threads per pane (reader → bounded `sync_channel(16)` → batcher; waiter). Batching is leading-edge (first chunk after quiet flushes at once, then 8 ms / 64 KB) so key echo isn't delayed. Flow control: UI acks after xterm parses; batcher pauses above 1 MB unacked, resumes below 256 KB. Output goes over a raw-byte Tauri `Channel` (no JSON/base64); because specta can't type it, `SpawnRequest` carries a `JavaScriptChannelId` (typed as string). macOS shell starts as a login shell. Unix kill = SIGHUP to the process group, SIGKILL after a grace period; `kill_all` on window destroy and app exit. UI writes to xterm once per frame, with a 100 ms timer fallback so hidden windows keep acking. WebGL renderer with DOM fallback on context loss. Bundle id renamed `dev.lumen.app` → `dev.lumen.terminal` (Tauri warns on `.app`). Measured: installer 2.3 MB; PTY pipeline 188 MB/s headless; idle memory 140–228 MB, mostly WebKit, so the < 80 MB budget is not met. Trade-off and options in `docs/perf.md`; decision pending in `docs/QUESTIONS.md`. Windows CI had been failing on Unix-only test code; now gated.
- **2026-12-21 — Phase 1B (tabs, splits, settings, profiles, session restore) done.** Built while you were away; [DECIDE] calls took the plan's recommendation. **Design:** tokens in `ui/src/design/tokens.css` derive all chrome from 3 theme inputs (bg, fg, accent); macOS overlay title bar, Windows custom caption buttons, Linux native decorations; screenshots in `docs/design/`. **Layout:** pure binary pane tree (`ui/src/layout/tree.ts`), panes rendered flat and absolutely positioned so splitting never remounts a terminal. **Storage:** `crates/storage` on `rusqlite` (bundled SQLite, FTS5 checked), WAL, `user_version` migrations, refuses a newer schema; settings/profiles/session as JSON rows. **IPC:** settings, profiles, session, fonts, shells, `pty_cwd`, `app_quit` (+ `QuitRequested` event); `IPC_SCHEMA` 2; all allow-listed. **Security:** the UI never sends a program path — `pty_spawn` takes a profile id or a detected-shell id, and a profile's program must be a detected shell or an existing absolute file. **Session restore:** versioned layout JSON + per-pane cwd + last 1,000 lines (xterm serialize, modes excluded), saved 1 s after layout changes, every 30 s if output changed, and on quit; the core holds window close/quit once, the UI saves and calls `app_quit`, 2 s fallback; macOS's built-in Quit menu item skips exit events, so it is replaced by a custom one with the Cmd+Q accelerator. Verified natively with 2 panes: output typed just before the red-button close and before the app menu's Quit survives, folders come back, no shells left; the Cmd+Q keystroke itself, 4 panes, and live theme/font changes were checked only in the browser mock (steps in `docs/manual-tests.md`). Hardening: a review pass found and fixed the menu-Quit gap, terminal modes leaking into restored panes, dead panes for deleted profiles and re-serializing unchanged panes; the full Part C checklist was not run separately for 1B. Known gap: a quit that skips the menu (logout, AppleScript `quit`) may not raise an exit event, so up to 30 s of output can be lost (the layout is always saved within 1 s). Closing the last tab forgets the session. Missing profile → default shell with a notice. **Deviations from the plan:** seeded RNG property test instead of `fast-check` (no new dependency); tab selection is Alt+1…9 on Windows/Linux (as GNOME Terminal and Konsole do; Ctrl+Shift+letter for other actions so plain Ctrl keys stay with the shell); chords stored as `Shift+Cmd+D`-style strings, letters bound by key label (AZERTY-safe); cwd via `/proc` (Linux) / `lsof` (macOS) instead of `unsafe` libproc — none on Windows until OSC 7 (Phase 1C); opacity/blur deferred (`docs/QUESTIONS.md` 5). **New dependencies:** `lucide-react` 1.94.0 (ISC, icons, tree-shaken to the ~20 used, very active); `@fontsource-variable/jetbrains-mono` 5.3.1 (OFL, ~200 KB woff2 latin, so the terminal looks the same on every OS); `radix-ui` 1.9.1 (MIT, dialogs/menus/select/tabs with focus and keyboard handling done right, active); `rusqlite` 0.44.0 with `bundled` (MIT, SQLite compiled in ≈1.5 MB, guarantees FTS5, very active); `fontdb` 0.24.0 (MIT, lists installed monospace fonts, part of resvg, active); `@xterm/addon-serialize` 0.14.0 (MIT, 16 KB, xterm team, same release as xterm 6). **Measured:** UI bundle 893 KB JS (254 KB gzip); serialize ≈4 ms per pane of 1,000 coloured lines; installer 3.5 MB; launch → shell 410–470 ms, over the 300 ms budget (levers and plan in `docs/perf.md`, flagged in `docs/QUESTIONS.md`); settings sheet lazy-loaded; Windows CI idle working set 511 MB (debug, 6 WebView2 processes) — see `docs/perf.md`.
- **2026-12-21 — Phase 1C (core extras) done.** Built while you were away; [DECIDE] calls took the plan's recommendation; open choices are in `docs/QUESTIONS.md` 7–9, step-by-step notes in `docs/phase-1c.md`. **Built:** action registry (palette UI comes in Phase 3); find in pane (`@xterm/addon-search` 0.16.0, lazy); multi-line paste warning (bracketed-paste-safe); clickable URLs and paths (own link provider; `open_url` allows only http/https; paths statted on hover off the UI thread, UNC never touched; programs revealed, never opened; "cd here" types without Enter); per-tab broadcast input (`pty_write_many`); inline images, iTerm2 protocol (`@xterm/addon-image` 0.9.0, lazy, capped; Sixel needs `'wasm-unsafe-eval'` — asked, not loosened); drop-down window on a global hotkey, off by default (`tauri-plugin-global-shortcut` 2.4.1, registered from Rust only); search across all tabs (Rust `pty-mirror` thread behind a bounded queue, `vte` 0.15.0 to strip escapes, `regex` 1.13.2 size-capped, last 2 MB per pane, alt screen skipped, per-pane locks, resync after dropped batches); SSH (`russh` 0.66.2 on `ring`, not aws-lc; `keyring-core` 1.1.0 + `keyring` 4.2.0 native stores). **Architecture:** a `PaneBackend` trait in `lumen-pty` lets an SSH channel be a pane with the same batcher, flow control, mirror and exit event as a PTY. An SSH pane is the profile `ssh:<host id>`, so tabs, splits and restore needed no new code. **Security:** host keys are trust-on-first-use in Lumen's own store; a changed key is a hard stop; the trust dialog focuses Cancel; no answer in 180 s, a closed dialog or a closed pane is "no"; passwords/passphrases only in the OS keychain, only on opt-in and after they worked, never in SQLite, session JSON, errors or logs; system-ssh arguments are built in Rust from the saved host with `--` before the host; restored SSH panes never reconnect on their own; path links are off in SSH panes. Tests use 127.0.0.1 and the in-memory keyring only. **Deviations:** notifications not stubbed (needs Phase 2 command ends; an unused plugin would only add size); URLs via the custom provider instead of `addon-web-links`; Kitty graphics and the SFTP browser deferred (QUESTIONS 9). **Also new:** `open` 5.4.5, `url` 2.5.9 and `tokio` 1.54.2 (all already in the tree via Tauri). **Measured:** installer 5.2 MB; launch → shell 426–532 ms (still over 300 ms); throughput unchanged at 207–227 MB/s. **Not checked natively** (browser mock only, steps in `docs/manual-tests.md`): pressing the global hotkey, opening a link/file through `open`, an inline image in the real webview (CSP), and SSH in the real app — a full-screen overlay window from another app blocked clicks into Lumen during the native pass; `cargo run -p lumen-ssh --example echo_server` gives a local server for it.
- **2026-12-21 — Phase 2 (shell integration, command blocks, history) done.** Plan in `docs/phase-2.md`; decisions approved with it. **Built:** a streaming marker parser (`crates/shell-integration`: OSC 133 A/B/C/D, OSC 7, Lumen's OSC 6973 for venv; split-safe, ≈1.5 GiB/s, fuzzed nightly in CI); hooks for zsh, bash (3.2+), fish and PowerShell added at spawn without touching dotfiles (zsh: a `ZDOTDIR` shim; bash: `--init-file`, sourcing the login files itself; fish: `XDG_DATA_DIRS`; pwsh: `-NoExit -Command`), checked by a real-shell harness on every installed shell in CI; output frames carry `[acked bytes][events][data]` (`IPC_SCHEMA` 3); a per-pane block tracker on the batcher thread and a history writer thread (SQLite migration v2: `blocks` + FTS5 over command and output, 16 KB head + 16 KB tail of output as plain text, capped at 100,000 commands / 100 MB of output, oldest first); `history_search` / `block_output` IPC; blocks in the terminal (gutter, exit badges, hover toolbar with Copy command / Copy output / Re-run / Copy as Markdown, sticky header, a hint when hooks never spoke); the history panel (⇧⌘H / Ctrl+Shift+H). **Security:** each pane gets a random nonce and marks without it are ignored, so `cat`-ing a file can't fake blocks or the folder (checked natively); panes without Lumen's hooks (SSH, integration off, cmd.exe) still get blocks from standard marks but **no command text** — so nothing a program prints can name a command for Re-run or history (narrower than the plan's decision 2); leading-space commands are never recorded; Re-run only at an empty prompt in a live pane, never for truncated text or text with control characters, and several lines only as one bracketed paste (same rule for history's type-into-pane). **Deviations:** golden byte-stream files replaced by the real-shell harness (it checks what the shells really print); the zsh shim is one `.zshenv`, not four wrappers; output is captured on the batcher thread (not the mirror thread, which can skip batches) — measured no slowdown; the history writer shares the `Store` connection instead of its own; history has day headings instead of a date filter; the PowerShell script runs via `Invoke-Expression` (dot-sourcing a file trips execution policy). **Known limits:** with zsh themes that set the prompt in a later precmd, the very first prompt may lack its input mark (blocks still work); bash with `ignoredups` records a repeated command without its text (treated as unrecorded); commands finishing in the last 250 ms before quit may not reach history; old hook-script folders are never pruned (dev and release builds share them); ConPTY passes the marks (PowerShell harness green on Windows CI) but Windows PowerShell 5.1 and a native Windows pass are unchecked. **Fixed on the way:** the UI still expected `IPC_SCHEMA` 2 after the core moved to 3 (the real app would have refused to start; tests mock both sides — caught in review, checked natively; `schema.test.ts` now compares the two); a block lost its bar and sticky header once its first line left the scrollback, i.e. exactly for the longest outputs (found natively, regression test added); Re-run could type in front of half-typed text after Home / Ctrl+A (a typed-since-prompt flag now blocks it). **Measured:** hooks add about 1 ms to zsh startup and 1.5 ms to bash; launch → shell was not re-measured, so the 300 ms budget is still missed as in 1C; cat 100 MB with history on 203–213 MB/s; history search over 100k commands 0.02–8 ms; 10k typical commands ≈ 10 MB of database (≈ 140 MB at the output cap). **Not checked natively:** hover toolbar actions and clicking the sticky header (browser mock only — the background automation can't hover), SSH panes with the new framing, bash and fish in the app (harness only), Linux and Windows.
- **2026-12-22 — Phase 3 (friendliness layer) done.** Plan in `docs/phase-3.md`; its decisions were approved with it. **Your answers:** input box on by default; 25 MB of saved output, adjustable; SSH panes stay strict. **Built:** hooks report `PATH` and alias/function names (`IPC_SCHEMA` 4); command palette (⌘K; Ctrl+Shift+P elsewhere, because Ctrl+K belongs to the shell); context bar (folder, branch and changes with a 200 ms limit, venv, Node version, exit code); error help from `data/errors.yaml` plus a BK-tree for typos; a CodeMirror input box drawn over the shell's empty prompt; autocomplete in the new `crates/complete`; workflows (migration v3, YAML import/export); a notification when a command of 10 s or more ends while no Lumen window has the focus; Playwright tests over the browser mock (`pnpm e2e`, Linux CI). **How the box works:** the shell always runs underneath. The box shows only at a prompt with nothing typed, in a local pane with hooks, on the normal screen; any doubt gives the keys to the shell, and what is typed while a command runs is never stored. Enter sends exactly what is typed; Tab, fixes, history and re-run only insert. **Command data:** Fig's specs (MIT, credited in `NOTICE`), pinned by version and checksum, run only by `data/build-specs.mjs` in a sandboxed Node, result committed as `specs.db` (711 commands, 4.97 MB). **Security review:** workflow values are quoted into one argument and slots inside quotes are refused; imports only open a preview; notifications name the program, never its arguments; Node is only run from absolute `PATH` entries. The review found and fixed two gaps: mixed spellings of Windows network paths (`/\host\share`) got past the check in autocomplete and error help (looking at one sends the user's credentials there), and a suggested fix could contain typographic quotes, which end a string in PowerShell. **New dependencies:** `nucleo-matcher` 0.3.1 (MPL-2.0, fuzzy ranking); `git2` 0.22.0 without default features (MIT/Apache, compiles in libgit2); `serde-saphyr` 3.1.0 (MIT/Apache, YAML); `tauri-plugin-notification` 2.8.1 (Tauri team, called from Rust only); CodeMirror 6 packages with `@codemirror/autocomplete` 6.20.4 and `@lezer/highlight` 1.2.5 (MIT, loaded after the first prompt); `@playwright/test` 1.66.1 (dev only). Compiled library sizes before linking, which keeps only what is used: `git2` 7.4 MB + `libgit2-sys` 3.6 MB, `serde-saphyr` 6.6 MB + its parser 2.1 MB, the notification plugin 2.1 MB + 0.7 MB below it on macOS, `nucleo-matcher` 1.0 MB; CodeMirror is a 322 KB chunk. Together they and the command data grew the binary from 11.9 to 20.1 MB (8.4 MB compressed; budget 20 MB). **Deviations:** typing during a workflow pauses it with Continue instead of ending it; workflows are exported through the clipboard instead of a file dialog (no extra plugin); WebGL is not deferred (it saved 7 ms and risked a resize). **Checked in the real app on macOS:** the box with a right-side prompt, history, hidden password input, type-ahead, vim, restore; the suggestion list, branch completion, the palette, an imported workflow that kept a hostile value as one argument and stopped at a failing step, text kept across a split, `cat` of 100 MB from the box, and a notification handed to macOS (seen in the system log only). **Windows audit (by reading; CI runs the tests):** programs are found by `.exe`/`.cmd`/`.bat`/`.com`/`.ps1`, never through relative `PATH` entries; network paths are never listed; several lines are sent only when the shell announces bracketed paste, so Windows PowerShell 5.1 gets a single-line box. Open there: Git Bash reports a Unix-style `PATH`, so programs are missing from its suggestions and typo help; notifications may need the installed app (Windows ties them to an installed app id). **Not checked natively:** Ctrl+C in the box, clicking a fix (browser tests cover it), typing during a workflow, hover actions, SSH panes (the plan asked for these against the local test server; not done), the notification's banner and permission question, all of Windows and Linux (CI runs the tests and the real-shell harness there). **Known limits:** vi-mode and shell widgets don't work in the box (⌃⌘E / Ctrl+Alt+E hands the line to the shell); single line in macOS's bash 3.2; bash records a two-line paste as one command; typos in subcommands (`git comit`) are left to the program's own message; after Ctrl+C in an unfinished line fish 4 redraws in place, so the shell keeps that prompt and the box returns at the next one; startup is still over budget (383 ms, `docs/QUESTIONS.md` 11), and so is key latency in the box (11–12 ms median, about 20 ms at p95 at 60 Hz in Chrome, WebKit unmeasured, `docs/QUESTIONS.md` 12).
- **2026-12-22 — Phase 4 (Learn mode) done.** Plan in `docs/phase-4.md`; its decisions were approved with it. **Your answers:** Claude Opus 5.6 by default (Sonnet 5.6 and Haiku 5.5 selectable); Claude and Ollama; skill level asked once, skippable; SSH panes stay strict (no shield, explanations or AI). **Built:** a command parser (tree-sitter for POSIX shells, the simpler word splitter for fish and PowerShell; 10 KB cap, fuzzed nightly) and `explain.db` from tldr pages (CC BY 4.0, credited in `NOTICE` and the app; about 7,600 commands; under 3 MB compressed, checked by the script that builds it); the danger shield (`data/danger-rules.yaml`, every rule with examples that must and must not warn) in front of every way Lumen runs a command: the box, workflows, Re-run, and Enter at the shell's own prompt; hover, card and context-bar explanations with the skill level; the command builder; five lessons in practice folders with progress and streaks (migration v4); AI help in the new `crates/ai`. `IPC_SCHEMA` 5. **The shield is not a security boundary:** it can't see into scripts, aliases or variables, and if the check fails or takes over 100 ms the command runs. **AI:** off until turned on, enforced in Rust; every request is shown exactly as it will be sent and waits for Send; the key goes into the OS keychain and never back to the UI; `ANTHROPIC_API_KEY` is ignored; redirects and proxies are off; answers pass through the parser and the shield and can only be inserted; Ollama only on this computer, and its hosted models are hidden and refused, because Ollama would forward the text. **Security review found and fixed:** a question cancelled in the moment before its request started was still sent; two kinds of password argument were not redacted (`docker login -p`, `redis-cli -a`). **Also fixed:** the SSH connect timer (15 s) kept running while the host-key question was open, so reading a fingerprint ended the connection (from Phase 1C, found in the real app); on Windows, Git Bash's `/c/…` folders were not understood, so lesson steps that check the folder could not pass, and the home folder in Git Bash, WSL or differently-cased form was not shortened to `~` in AI requests (both found by reading and unit-tested, not run on Windows). **New dependencies:** `anthropic` 0.4.0 (Apache-2.0, official, beta, pinned; only `claude.rs` touches it), `reqwest` 0.13.5 and `rustls` 0.23.49 on `ring` (MIT/Apache; `ring` means no post-quantum key exchange, `docs/QUESTIONS.md` 15), `tree-sitter` 0.27.3 and `tree-sitter-bash` 0.25.1 (MIT). `schemars` from the plan was not needed. **Measured:** startup and key latency unchanged against the Phase 3 build, taking turns (448 vs 450 ms; 14.3 vs 15.0 ms median), so both are still over budget; at Beginner the median was 1.2 ms higher, within the noise, so not shown to be free; the shield takes 0.016 ms and explaining 0.036 ms in the core; app 8.4 → 12.3 MB compressed. **Checked in the real app on macOS** (throwaway home): the skill card's Skip, the shield in the box and at the shell's prompt, AI against a fake Ollama server (preview equals request, a password redacted, cancel, insert), a whole lesson with a wrong answer and a differently written right one, the lesson tab after a restart, the host-key question, and that a restored SSH pane doesn't reconnect by itself. **Not checked:** explaining a command with the network off in the real app (that code has no network library); that an SSH pane shows no shield, explanations or AI in the real app; a real Claude request (needs your key; the tests use the SDK's mock); hover, builder and settings in the real app (browser tests only); the SSH retest in the app after the timer fix (the Mac's screen locked; a test with a 17-second answer passed against a real local server); clicking a fix, typing during a workflow and Ctrl+C in the box, still open from Phase 3; anything on Windows and Linux, since CI is blocked by GitHub billing; the PowerShell and fish answers to the lessons. **Known limits:** if a server gives up while the host-key question is open, the question stays until it is answered, and the answer then does nothing; redaction can't know a plain password without a telling name next to it, an all-lowercase random string, or a user name in output, so the preview is the second safeguard; when input is broadcast, the shield reads the line as the focused pane's shell would; cmd.exe has no shield; lessons need shell integration, and on Windows the Unix ones need Git for Windows (WSL panes have no hooks); the permissions lesson isn't offered on Windows; text can't be inserted at the shell's own prompt once something was typed there, until the next prompt.
- **2026-12-23 — Phase 5A (Agent panel) built; Phase 5B (Git, Docker, scripts) not started.** Plan in `docs/phase-5.md`; its decisions were approved with it. **Your answers:** a panel on the right; "Accept edits" per session; earlier conversations searched on demand; two parts. **Built:** `crates/claude-bridge` starts your own unmodified `claude` (major version 2; tested with 2.1.355 to 2.1.357) and speaks the Agent SDK's stdio messages, which only `claude.rs` knows; the panel with live text, tool cards, to-dos, questions, plans, a cost estimate; review part by part; undo points (`crates/git/src/checkpoint.rs`, hidden refs, byte for byte); earlier conversations; editors for instructions, rules, hooks and MCP servers. `IPC_SCHEMA` 6, no migration. **This differs from §4.5 and §9 as agreed:** Lumen itself approves file edits while "Accept edits" is on (only inside the project, never sensitive files or commands), and secrets can't be removed before Claude Code sends files, which the panel says. **UI text can become something that runs:** a hook or MCP server typed in the editors is run later by Claude Code. That is their purpose, but it stretches "the UI never sends a program". What limits it: fixed files chosen in Rust, only on a click, never over a file that changed, and saving a project's settings doesn't make them trusted, so the trust question comes again. **Security review found and fixed:** hidden and direction-changing characters could disguise a command, an edit or a hook (now written out, with a warning); long inputs, long lines and long hooks were cut without saying so; a project reached through a link, and a linked Git worktree's main project, could bring hooks that the trust question didn't list. **Deviations:** "Open in the terminal" uses the current pane; one's own MCP servers are changed through `claude mcp add-json`, not by writing `~/.claude.json`, because Claude Code writes that file all the time. **Dependencies:** `similar` 3.3.0, `pulldown-cmark` 0.13.6, and `serde_json`'s `preserve_order` so that saved settings keep their order. **Measured:** startup 414 vs 412 ms and typing 15.0 vs 16.6 ms against the Phase 4 build, so both are still over budget and no worse; undo point 48 ms in 10,000 files; app 12.3 → 13.1 MB compressed. **Checked:** the real `claude` against a local stand-in, the panel in a browser with a mock core, and most of it in the real app on macOS against the stand-in (trust question, review by part, a command, undo, instructions, earlier conversations, quitting with a question open, AI off). **The real app showed, and now fixed:** a finished card showed refused parts as if they were made; with several sessions a long question squeezed the panel's top rows; the chat lost its end when its box shrank (WebKit only, so the browser test can’t catch it; checked in the app); while Claude Code updates itself its command is missing for up to a minute, and Lumen said it wasn't installed. **Not checked:** "Accept edits", hooks and servers by hand in the real app, a whole session on a real account (one small question on the user's own account worked), changing one's own MCP servers with the real program (the test skips itself inside a Claude Code session, where Claude Code refuses servers from its input; my first tries by hand had cleared the environment and so missed that refusal, in a throwaway home only), what Phase 4 left open, and all of Windows and Linux (CI is blocked). By reading for Windows: `claude.exe` and npm's `.cmd` are found, and sessions end through `taskkill`. **Known limits:** `CLAUDE_CONFIG_DIR` set only in the shell isn't seen; ignored files, and outside Git what commands change, can't be undone; Claude Code updates often, and an unknown major version falls back to a plain tab. **Before Phase 6:** ask Anthropic about sign-in and the messages (`docs/QUESTIONS.md` 17).

- **2026-12-23 — Phase 5B (Git, Docker, scripts) done.** Plan in `docs/phase-5.md`. **Built:** one "Project panel" on the right with three tabs; it and the Agent panel take each other's place. *Git:* `libgit2` only reads; every change goes through the person's own `git`, so hooks, signing and LFS apply. Staging by part writes only the index. Conflicts are saved only once every part has a choice, and only if the file is still the one shown. Push, pull and the end of a merge or rebase are commands in the terminal, made of fixed words and a plain remote name. *Docker:* through the `docker` command; containers are named only by id. *Scripts:* `package.json`, `pyproject.toml` (also Poetry, PDM and Poe) and `Cargo.toml`; a name that isn't one plain word in every shell is left out and counted. `IPC_SCHEMA` 7, no migration. **New crates:** `lumen-diff` (moved out of `claude-bridge`) and `lumen-tools` (runs a program with time and size limits; asks it to end before killing it, so that Git removes its lock files). **Security:** the UI names a pane, the project on screen and one of a fixed list of actions; nothing happens if the pane is in another project by then; paths go to `git` literally or through its input; text from files, commits, containers and logs is shown as text with hidden characters written out. Script and shell buttons run visibly in the pane, through the danger shield, which can't see inside a script. **Dependency not in the plan:** `toml` 1.2.3 (MIT/Apache, the standard TOML reader, very active) for the two project files; Tauri's build already used it, now it is in the app too; it and the rest of this phase add 0.4 MB compressed. **Deviations:** no `stage.rs` (it is `change.rs`); "Open shell" uses the current pane; large logs draw their last 1,000 lines first. **Found and fixed:** the command builder, opened from the palette, lost the keyboard to the terminal in about one of nine browser runs (Phase 4 bug; what was typed went to the terminal instead); on Windows, a conflict in a subfolder could not have been opened, because the full form of a path takes no forward slashes (found by reading, not run there). **Measured:** startup 372 vs 372 ms and typing 15.5 vs 15.4 ms against 5A, so both still over budget and no worse; a project of 10,000 files 24 ms; app 13.1 → 13.5 MB compressed. **Checked:** the Git steps with the real `git` in temporary projects, Docker's core on a real container, all three tabs in a browser with a mock core, and then in the real app on macOS: staging one part, a refusing hook, a commit, a merge conflict, a refused branch switch, a new branch, a script, and a container's log, stop, start, restart and shell. **The real app showed, and now fixed** (checked in the browser only): on the merge notice the button had no visible outline, and the last commit's result stayed on screen during a merge. **Not checked:** push and pull, and Docker missing or stopped, in the real app, what 5A and Phase 4 left open, and all of Windows and Linux (CI is blocked). **Known limits:** signing that asks for a passphrase in the terminal fails in the panel, with Git's message; files with Git filters or another encoding can only be staged whole; `DOCKER_HOST` set only in the shell isn't seen; in Git Bash on Windows programs aren't found (its `PATH`, from Phase 3), so the panel says that Git is missing.
- **2026-12-23 — macOS 27's Siri badge kept out of the terminal.** It covered the start of the line in a running program. macOS asks the web view `allowsWritingToolsAffordance` before drawing it, WebKit says yes for every text area, and no public setting changes that (tried: Writing Tools off, `writingsuggestions="false"`). `src-tauri/src/siri_badge.rs` makes Lumen's web view answer no. **`unsafe` stays denied in the workspace;** this file is the one exception, approved for this fix. **New dependency (macOS only):** `objc2` 0.6.5 (MIT, active, already in the app through Tauri). **Checked:** with the same steps in the real app, the old build opens the badge's window and the new one doesn't (seen in the system's window list with Lumen in the background). **Not checked:** the drop-down window, which uses the same call. **Limit:** Apple documents that name for its text fields only, so a later macOS may bring the badge back.
