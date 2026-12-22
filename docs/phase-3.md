# Phase 3: the friendliness layer

## Context
Phase 2 taught Lumen where each command starts, ends, fails and runs. Phase 3 uses that to make the terminal easy:
a command palette, a real input box with autocomplete, plain-language error help, a context bar, saved workflows
and finish notifications. The outline is `docs/PLAN.md` § Phase 3; this works it down to files. Learn mode and all
AI features stay in Phase 4. Nothing in this phase sends data off the machine.

## Your answers
- **Input box:** on by default, with a setting, a per-profile switch and a shortcut back to the shell's own input.
- **History:** 25 MB of saved output by default, adjustable. Lowering it prunes and shrinks the file.
- **SSH:** strict, as now. No command text, input box, autocomplete or error help in SSH panes.

## Decisions for your approval (approving the plan approves these)
1. **How the input box works.** It is drawn over the shell's empty prompt, in the terminal font and grid, so your
   own prompt stays. Enter sends the text to the real shell, using the paste-safe path from Phase 2
   (`typedCommand` in `ui/src/blocks/blockText.ts`).
   - It appears only in a local pane with working hooks, on the normal screen, at a prompt with nothing typed
     (`BlockModel.atEmptyPrompt`). While a command runs (including password prompts, vim and REPLs), keys go
     straight to the shell. Lumen never stores what is typed there.
   - If you typed ahead while a command ran, that prompt stays with the shell.
   - Ctrl+C clears the box and still reaches the shell. Ctrl+D on an empty box, Ctrl+Z and Ctrl+L go to the shell.
   - "Edit in shell" (Ctrl+Alt+E, Ctrl+Cmd+E on macOS) hands the text over to the shell's own editor.
   - macOS's bash 3.2 has no bracketed paste, so the box is single-line there.
2. **Your shell's PATH.** An app opened from the Dock doesn't see the PATH your shell sets up, so autocomplete and
   typo help would be wrong. The hooks will report PATH when it changes, and alias/function *names* once at the
   first prompt (never their contents). They use the nonce-protected private marker, in parts of up to 3 KB. This
   changes the IPC types, so `IPC_SCHEMA` goes 3 → 4.
3. **Autocomplete lives in a new `crates/complete`.** `crates/learn` stays for Phase 4.
4. **Command data.** A script in `data/` turns the withfig completion specs (npm package, pinned by version and
   checksum) into a small read-only SQLite file shipped with the app: names, flags and descriptions only.
   - The specs are JavaScript. They are run only when a developer rebuilds the data, in a Node process with no
     network, child-process or write access. The app never runs them.
   - The generated file is committed, so normal builds need no download. Cap: 5 MB. The npm page says ISC and the
     plan assumed MIT, so I'll check the licence file and credit it in `NOTICE` before using it.
5. **Workflow values are shell-quoted by default,** so a value such as `; rm -rf ~` stays one argument. A parameter
   can opt out with `raw: true`, which the preview highlights. Slots inside quotes are rejected with a clear error.
6. **Palette shortcut:** Cmd+K on macOS, **Ctrl+Shift+P on Windows and Linux**. The brief says Ctrl+K, but that is
   the shell's "delete to end of line" key, and Lumen leaves plain Ctrl keys to the shell. It can be rebound.
7. **Database migration v3:** a `workflows` table.
8. **New dependencies** (checked today; exact versions pinned; size measured and logged as each lands):

   | Package | Why | State |
   |---|---|---|
   | `nucleo-matcher` 0.3.1 | Fuzzy ranking (palette, autocomplete); named in the brief | MPL-2.0, tiny; no release since 2024 but stable and very widely used |
   | `git2` 0.22.0, no default features | Branch and status; named in the brief | MIT/Apache, active; compiles in libgit2, est. 1 MB |
   | `serde-saphyr` 3.1.0 | YAML for error rules and workflows, later lessons | MIT/Apache, active; `serde_yaml` is archived and `serde_yaml_ng` last released in 2024 |
   | `tauri-plugin-notification` 2.8.1 | OS notifications | Tauri team, active |
   | CodeMirror 6: `state`, `view`, `commands`, `language`, `autocomplete`, `legacy-modes` | Input box; named in the brief | MIT, active; est. 300 KB, loaded after the first prompt |
   | `@playwright/test` 1.66.1 (dev only) | End-to-end tests | Active; browsers downloaded in CI only, your Mac uses installed Chrome |

## Build order (each step: format, lint, tests; commit and push)
1. **Groundwork.**
   - Startup is over budget (426–532 ms against 300 ms). Measure the release build first, then load xterm's WebGL
     addon after the first prompt and show the window after its first paint. If it still misses, I report the
     numbers and options. Later steps may not make it slower.
   - Hooks: `path=` and `names=` parts in `shell/*` and `crates/shell-integration/src/parser.rs`; extend the
     real-shell harness and fuzz target.
   - History limit setting: `Limits` in `crates/blocks/src/writer.rs`, Terminal settings panel.
2. **Palette.** `ui/src/palette/Palette.tsx` over the existing `registry.ts` (`paletteEntries`, `isAvailable`), plus
   profiles, themes, SSH servers and recent commands. Ranking and match highlights come from a Rust `palette_rank`
   command. Choosing a past command types it and never runs it.
3. **Context bar.** `ui/src/chrome/ContextBar.tsx`, one slim row per pane with a fixed height, so commands never
   resize the terminal. Shows folder, branch with ahead/behind and changes, venv, Node version and last exit code.
   - `crates/git/src/status.rs` runs off the UI thread, one job per repo, refreshed when a command ends, with a
     200 ms limit; huge repos then show the branch only.
   - Node version is read only in Node projects, once per resolved `node`, and never from a relative PATH entry.
4. **Friendly errors.** `data/errors.yaml` rules, matched in Rust by `crates/complete/src/diagnose.rs` against the
   exit code and at most 8 KB of output: command not found, permission denied, no such file, port in use.
   - Typos: a BK-tree over PATH programs, aliases and functions, built in the background, distance ≤ 2.
   - The newest failed block gets a small card: the cause, plus a button that **inserts** the fix, never runs it.
5. **Input box.** `ui/src/input/{InputBox.tsx,placement.ts,routing.ts}`. `routing.ts` is the pure decision "box or
   shell" with unit tests for every rule in decision 1. Shell highlighting, undo, multi-line, Up/Down and Ctrl+R
   through history. Near the bottom, the box grows upward. Re-run, history and fixes insert into the box when it is
   showing. Paste warnings and broadcast input keep working.
6. **Autocomplete.** `data/build-specs.ts`; `crates/complete/src/{sources,specs,rank}.rs`. Sources: programs,
   aliases, flags and subcommands, paths (1,000 entries at most), git branches, npm scripts, each with a one-line
   description.
   - Tab accepts; Enter always runs exactly what is typed. Stale answers are dropped.
   - Budget: under 5 ms at p95 per keystroke in the core, benchmarked. Folder reads never block typing.
7. **Workflows.** `crates/storage/src/workflows.rs`, `ui/src/workflows/`.
   - Save from a block or write by hand; fill in the form; see the final commands; then run step by step. Each step
     waits for the last to finish and stops on failure, or if you type in the pane.
   - Import and export as YAML. Imported workflows open in the preview first and never run on import.
8. **Notifications.** A command over 10 s that ends while Lumen is unfocused. The text is the program name only, not
   the full command, since arguments can hold secrets. Permission is asked the first time one is due; the setting
   turns them off.
9. **Hardening and wrap-up.** Security review, Windows audit, performance measurements in `docs/perf.md`,
   screenshots in `docs/design/`, `docs/manual-tests.md`, decisions log, README, and `cargo clean`.

## Risks
- **Input box against real prompts** (right-side prompts, transient prompts, fish redraws, resizing) is the biggest
  one. Any doubt means the box stays hidden and the shell gets the keys. If a shell proves unreliable in testing,
  the box ships off for that shell and I tell you.
- **Shell features inside the box:** vi-mode and custom widgets don't work there; the shortcut and per-profile
  switch are the way out.
- **Key latency:** the box must stay under the 10 ms budget; measured in step 5.

## Verification
- **Automatic:** `cargo fmt`, `clippy`, `cargo test --workspace`, `pnpm lint`, `pnpm test`; CI green on all three
  systems. New: a test that every feature has a palette entry; real-shell tests that send the box's exact bytes to
  bash, zsh, fish and PowerShell and check what ran; hostile workflow values that must stay one argument;
  benchmarks for ranking, completion and the typo tree.
- **Playwright** (browser mock, CI): find each feature from the palette, complete and run a command, fix a typo,
  run a workflow that stops on failure.
- **In the real app on this Mac:** throwaway shell config, with your database backed up and restored. Input box with
  a theme prompt, `vim`, `sudo`-style hidden input, type-ahead, a resize, and a 100 MB `cat`. Also the Phase 2 gaps:
  SSH panes against the local test server, and hover actions if you allow brief full-screen control.
- **By hand, by you:** Windows and Linux, listed step by step in `docs/manual-tests.md`.
