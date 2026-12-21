# Phase 2: build order and decisions (approved 2026-12-21)

## Context
Phases 0–1C give Lumen a solid plain terminal. Phase 2 makes the terminal understand commands. Small hook scripts
tell Lumen where each prompt, command, exit code and folder is. Lumen then turns every command plus its output
into a **block**: a gutter mark, an exit badge, and hover actions (copy command, copy output, re-run, share). Every
block is saved to a searchable history. Phase 3 (context bar, friendly errors, autocomplete) and Phase 4 (explain,
error doctor) build on these events. The outline is `docs/PLAN.md` § Phase 2; this plan works it down to files.

## Decisions for your approval (approving the plan approves these)
1. **Hook injection per shell.** Your dotfiles are never edited. Scripts live in `shell/` and are compiled into the
   app with `include_str!`. They are written once to `<app data>/shell-integration/v<N>/`.
   - **zsh:** a temporary `ZDOTDIR` whose `.zshenv`, `.zprofile`, `.zshrc` and `.zlogin` restore your own
     `ZDOTDIR` and source your files, then add the hooks (`add-zsh-hook`). This is the kitty / VS Code method, and
     it works with oh-my-zsh, starship and p10k instant prompt.
   - **bash:** `--init-file` with a wrapper. When Lumen would start a login shell (macOS), the wrapper sources the
     login files itself (`/etc/profile`, then the first of `~/.bash_profile` / `~/.bash_login` / `~/.profile`),
     because `--init-file` is ignored for `-l`. The hooks use `PROMPT_COMMAND` plus a DEBUG trap, and they keep any
     existing ones.
   - **fish:** prepend to `XDG_DATA_DIRS`, then use `fish/vendor_conf.d/lumen.fish`.
   - **pwsh / powershell:** `-NoExit -Command ". '<script>'"`, which runs after your profile. It wraps `prompt` and
     the PSReadLine Enter handler.
   - **cmd.exe and unknown shells:** no hooks. These stay plain terminals with no warning.
   - A setting, "Shell integration" (on by default), turns all of this off.
2. **Spoof protection.** Each pane gets a random nonce in `LUMEN_SI_NONCE`. In a pane where Lumen injected hooks,
   markers without that nonce are ignored, so `cat`-ing a file that contains OSC 133 can't fake blocks or the cwd.
   SSH panes and shells with their own integration accept standard OSC 133/7 without a nonce. This is how remote
   shells that ship integration get blocks.
3. **Wire format (IPC_SCHEMA 2 → 3).** A PTY channel message becomes `[u32 LE n][n bytes JSON events][data]`, so
   events and bytes arrive together and in order. When there are no events, n is 0, which costs 4 bytes. Event
   offsets index into that message's `data`. Flow-control acks still count `data` bytes only. The `ShellEvent` type
   is generated through specta like every other IPC type.
4. **History size, given your disk concern.** Each block stores the command, cwd, times, exit code, and output text
   with escapes stripped. Output is capped at the **first 16 KB + last 16 KB**. The whole history is capped at
   **100 MB of output text or 100,000 blocks**, and the oldest blocks are removed first. Commands typed with a
   leading space are not recorded, matching the shell `ignorespace` convention.
5. **No new dependencies.** The history list uses a small fixed-row-height virtual list written here, not a library.
   FTS5 already ships with the bundled SQLite. `cargo-fuzz` runs only in CI.
6. **Deferred, not stubbed:**
   - **Explain** (Phase 4) and **command-finished notifications** (Phase 3, with the context bar) are left out.
   - **Re-run** is enabled only when the pane is at an empty prompt (after 133;B with nothing typed since), so it
     never runs on top of half-typed text.

## Build order (after each step: fmt, clippy, tests, lint; commit and push)
1. **Parser.** `crates/shell-integration/src/parser.rs`:
   - A single-pass state machine (Ground / Esc / Osc / OscEsc) over bytes.
   - O(n) time. It reuses one 4 KB OSC buffer, so the hot path does not allocate.
   - It handles sequences split across chunks, and passes unrelated OSCs through untouched.
   - It strips Lumen's markers and outputs `(data, Vec<ShellEvent{offset, kind}>)`. Event kinds: PromptStart,
     InputStart, CommandStart{command}, CommandEnd{exit}, Cwd{path}, Context{venv}.
   - Tests:
     - Unit tests, including a split at every byte and malformed or oversized OSCs.
     - Golden byte streams in `crates/shell-integration/tests/golden/`, regenerated with `UPDATE_GOLDEN=1`.
     - A criterion throughput bench.
     - A `fuzz/` target, run nightly in CI and time-boxed.
2. **Hooks and injection.**
   - Scripts: `shell/lumen.zsh`, `lumen.bash`, `lumen.fish`, `lumen.ps1`. They emit OSC 133 A/B/C/D;exit and OSC 7.
     The command text is percent-encoded and sent as a parameter on 133;C. A private OSC carries the venv / conda
     name.
   - `crates/shell-integration/src/inject.rs`: `inject(kind, dir, nonce) -> (extra_args, env)`.
   - `crates/pty`: `SpawnOptions` gains args, prepended to the shell's own, and env is applied. The shell kind is
     taken from the program name (`crates/pty/src/shells.rs` already identifies shells).
   - Real-shell harness `crates/shell-integration/tests/shells.rs`: it drives each installed shell through 20
     commands (including failures, `cd`, multi-line input and Ctrl+C) and asserts the events.
     - CI runs bash, zsh, fish and pwsh on Linux; bash and zsh on macOS; pwsh on Windows.
     - A shell that isn't installed is skipped and logged as skipped, not passed.
3. **Pipeline and IPC.**
   - A new sink layer in `crates/pty/src/manager.rs`, alongside the existing `Mirrored`: `Integrated` parses on the
     batcher thread and forwards `(data, events)`.
   - `OutputSink::on_output` takes an `Output{data, events}`. The search mirror is fed the stripped data, and its
     thread also receives the events.
   - `src-tauri/src/ipc/pty.rs` `ChannelSink` writes the framed message. `ui/src/ipc/pty.ts` unframes it.
   - SSH panes go through the same layer, with no nonce.
   - `cat_bench` must stay ≥ 188 MB/s.
4. **Blocks and history.**
   - `crates/blocks`:
     - `BlockTracker`, one per pane: events → `Block{id, pane, command, cwd, started_at, ended_at, exit_code}`.
       A missing D before the next A closes the block with the exit code unknown.
     - Output capture runs on the mirror thread, which already has the escape-stripped text, so the hot path does
       no extra work. Head and tail are capped. If the mirror skipped batches, the block is marked "partial".
   - `crates/storage` migration v2:
     - A `blocks` table and `blocks_fts`, an FTS5 external-content table over command and output.
     - A writer thread with its own connection, batching transactions every 250 ms or 100 blocks, and pruning to the
       caps in decision 4.
   - IPC: `history_search{query, cwd?, exit?: ok|failed, before?, limit}`, a paged keyset query returning
     `HistoryItem`s, and `block_output(id)`. Both are allow-listed.
   - A bench: 100k synthetic blocks, search in under 50 ms.
5. **Blocks in the terminal (`ui/src/blocks/`).**
   - `WriteScheduler` (`ui/src/terminal/writeScheduler.ts`) gets `push(chunk, events)`. It splits its frame write
     at event offsets and fires each event in xterm's write callback, so `registerMarker` lands on the exact line.
     Still at most one flush per frame.
   - `blockModel.ts` holds the pure state: blocks per pane from events, and empty-prompt tracking for Re-run.
     Unit tests cover it.
   - Decorations:
     - A gutter bar coloured by state (running, ok, failed), plus an exit badge.
     - A hover toolbar: Copy command, Copy output (read from the xterm buffer between markers), Re-run, and Share
       as a Markdown snippet to the clipboard.
     - A sticky header with the running command when its start has scrolled off.
   - **Fallback:**
     - If no 133;A arrives within 3 s of first output in a pane where hooks were injected, a dismissible hint shows
       "Shell integration didn't start", with a link to a help line. That pane stays a plain terminal.
     - Malformed markers never break the session.
   - Mock core: fake hooks, so the browser mock shows blocks for screenshots.
6. **History panel.** `ui/src/history/HistoryPanel.tsx`:
   - A side sheet with search plus filters for folder, failed only and date.
   - Virtualised rows from `history_search` pages.
   - Enter copies the command; ⌥Enter / Alt+Enter types it into the active pane without running it.
   - Opens with a keymap action `history` (⌃R-style, but Ctrl+R itself stays with the shell) and a registry entry
     for the palette.
7. **Hardening and wrap-up.**
   - Part C review: hot-path complexity, §9 (nonce; history redaction is not needed because everything stays local;
     the ignorespace rule).
   - Windows audit: pwsh hooks, CRLF, ConPTY reflow and markers.
   - Measurements: startup, `cat` 100 MB with blocks on, and DB size after 10k commands.
   - Docs: `docs/manual-tests.md` gets a "Blocks" section with per-shell steps, plus screenshots in `docs/design/`.
   - A decisions-log entry, the README status line, and `cargo clean` at the end so the build cache doesn't
     pile up on disk.

## Critical files
- New:
  - `crates/shell-integration/src/{parser,inject}.rs`
  - `shell/*`
  - `crates/blocks/src/{tracker,capture}.rs`
  - `crates/storage/src/{migrations,history}.rs`
  - `src-tauri/src/ipc/history.rs`
  - `ui/src/blocks/*`, `ui/src/history/*`
- Changed:
  - `crates/pty/src/{session,manager,mirror}.rs` and `src-tauri/src/ipc/{pty,mod}.rs`; also `build.rs` and
    `capabilities/default.json`
  - `ui/src/terminal/{writeScheduler,session}.ts`, `ui/src/ipc/pty.ts`, `ui/src/dev/mockCore.ts`
- Reused:
  - `MirrorHub` and its vte text stripping (`crates/pty/src/mirror.rs`)
  - `Store` / migrations (`crates/storage`)
  - Shell detection (`crates/pty/src/shells.rs`)
  - Shell-aware quoting from the "cd here" work, for Re-run
  - The action registry (`ui/src/palette/registry.ts`)

## Verification
- `cargo fmt --check`, `cargo clippy --workspace --all-targets -D warnings`, `cargo test --workspace` (parser,
  golden, real-shell harness, tracker, storage, 100k search bench), `pnpm lint`, `pnpm test`. CI green on all 3 OSes.
- `cat_bench` throughput is unchanged with integration on; the parser bench is in `docs/perf.md`.
- Browser mock: screenshots of blocks (ok and failed), the hover toolbar, the sticky header, the history panel and
  the fallback hint.
- Native on this Mac (zsh and bash): run commands and check blocks, exit badges and the history search. Check that
  `cat` of a file containing a fake OSC 133 makes no block. Check that a p10k/starship-style prompt still works,
  using a throwaway `ZDOTDIR`, never your real dotfiles. Quit and relaunch to check that history survives.
- Real-shell checks on Windows (pwsh) and Linux (fish) run in the CI harness; their manual steps are listed for you.
