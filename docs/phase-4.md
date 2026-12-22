# Phase 4: Learn mode

## Context
Phase 3 made Lumen easier to use. Phase 4 makes it teach: it explains any command, builds commands from a form, warns
before dangerous ones, offers short lessons, and can ask an AI when you tell it to. The outline is `docs/PLAN.md`
§ Phase 4; this works it down to files. Everything except the AI step works offline.

## Your answers
- **AI model:** Claude Opus 5.6 by default; Sonnet 5.6 and Haiku 5.5 can be picked in Settings.
- **Local AI:** Claude and Ollama, both in this phase.
- **Skill level:** asked once in a small card that can be skipped (skipping means Intermediate).
- **SSH panes:** stay strict. No shield, explanations or AI there, and the shield's settings say so.

## Decisions for your approval (approving the plan approves these)
1. **Explanation data.** Summaries and examples come from the tldr pages (CC BY 4.0, credited in `NOTICE` and in the
   app). Flags come from the `specs.db` we already ship, so nothing is stored twice.
   - `data/build-explain.mjs` pins a tldr commit and checks a hash of the page contents. The result is committed, as
     with `specs.db`, so normal builds download nothing.
   - The outline allowed 15 MB, but the whole app has 20 MB and already uses 8.4 MB. New cap: **3 MB compressed**,
     checked by a test. If it doesn't fit, I drop examples of rare commands first.
2. **The danger shield warns; it is not a security boundary.** It can't see inside scripts, aliases or variables. If
   the check fails or takes over 100 ms, the command runs, so a bug in Lumen can never lock you out of your shell.
3. **Claude is called through Anthropic's official Rust SDK,** not hand-written HTTP as the outline said. It is in
   beta, so the version is pinned exactly. It uses the `ring` crypto library we already ship; its default would add a
   second one.
4. **AI lives in a new `crates/ai`,** so network code stays away from the offline `crates/learn`.
5. **AI privacy.**
   - Off until you turn it on. The off switch is enforced in Rust, not just hidden in the UI.
   - Every request shows the exact redacted text first, and nothing goes out until you press Send.
   - The API key is typed by you, kept in the OS keychain, and never sent back to the UI. Lumen ignores
     `ANTHROPIC_API_KEY`, so it never spends from a key you didn't give it.
   - Settings states that Anthropic keeps Opus 5.6 requests for 30 days.
   - If a safety filter declines a question, Anthropic may answer with another Claude model (`fallbacks`). This
     applies to Opus and Sonnet, and the answer names the model used.
6. **Lessons use a practice folder, not a locked box.** The shell is real, so a command that leaves the folder acts on
   real files; the shield still applies.
7. **Database migration v4** (lesson progress and practice days) and **`IPC_SCHEMA` 4 → 5**.
8. **Five lessons:** navigation, files, pipes and redirects, permissions, git basics. The brief also lists SSH; I'd
   leave that for later, since it needs a server to practise on.
9. **New dependencies** (checked today; sizes measured and logged as each lands):

   | Package | Why | State |
   |---|---|---|
   | `tree-sitter` 0.27.3 | Command parser; named in the brief | MIT, released this month |
   | `tree-sitter-bash` 0.25.1 | Bash grammar; named in the brief | MIT, a year old but the official one |
   | `anthropic` 0.4.0, no default features | Claude API | Apache-2.0, Anthropic, beta, released yesterday |
   | `reqwest` 0.13.5 + `rustls` with `ring` | HTTPS for the SDK, plain HTTP to Ollama | MIT/Apache, very widely used; not in the macOS build today |
   | `schemars` 1.x | Describes the answer format to the model | MIT, active |

   Size target for the whole app after this phase: under 15 MB compressed.

## Build order (each step: format, lint, tests; commit and push)
1. **Data and parser.** `data/build-explain.mjs` → `crates/learn/explain.db`; `crates/learn/src/{parse,explain}.rs`.
   - First check that the older grammar works with the newer parser, and measure the data size.
   - The parser splits a command into program, subcommand, flag and value, argument, pipe, redirect, operator,
     subshell and variable. Parts it doesn't know are shown as unknown, never guessed.
   - fish and PowerShell use the simpler word splitter in `crates/complete/src/line.rs`.
   - Input is capped at 10 KB. A fuzz target joins the nightly run. The data loads on first use, not at startup.
2. **Danger shield.** `data/danger-rules.yaml`, `crates/learn/src/danger.rs`, `ui/src/learn/DangerDialog.tsx`.
   - Rules: `rm -rf` on `/`, `~` or a possibly empty variable, `chmod -R 777`, `dd` or `mkfs` on a device,
     `curl | sh`, fork bombs, force-push to main, `git reset --hard`, and the PowerShell equivalents. It looks through
     `sudo`, `env` and similar.
   - Each rule has a severity, an explanation, a safer alternative, and examples that run as tests: some that must
     warn and some that must not.
   - One check covers every way Lumen runs a command: `submit()` and `run()` in `ui/src/input/inputBox.ts` (the
     second also serves workflows), `rerun()` in `ui/src/blocks/blockView.ts`, and Enter typed in the terminal
     (`ui/src/terminal/session.ts`), broadcast included.
   - For Enter typed in the terminal, the line is read from the screen only at a prompt, never while a command runs,
     so passwords are never read. It is checked in memory and not stored.
   - The dialog focuses Cancel. Keys pressed while the check runs are held in order, not lost. Each rule can be
     turned off in Settings.
3. **Hover to explain and skill level.** `ui/src/learn/{explainHover.ts,ExplainCard.tsx,SkillCard.tsx}`.
   - Hover in the input box; an Explain button on blocks and the sticky header; "Explain this command" in the palette
     and by shortcut, so it doesn't depend on a mouse.
   - Beginner also gets a one-line hint in the context bar for the part at the cursor. Pro turns hints off. The shield
     stays on at every level.
   - The skill card never takes focus from the terminal.
4. **Command builder.** `crates/learn/src/builder.rs`, `ui/src/learn/CommandBuilder.tsx`. A form made from the command
   data: checkbox, text field or list. The command updates live, values are quoted with
   `crates/complete/src/quote.rs`, and the only action is Insert.
5. **Lessons.** `lessons/*.yaml`, `crates/learn/src/lessons.rs`, `crates/storage/src/lessons.rs`,
   `ui/src/learn/LearnDrawer.tsx`.
   - A lesson opens its own pane in a fresh folder under Lumen's app data. Steps are checked in Rust when a command
     ends, by result where possible (file exists, folder, exit code, output), so any correct command counts.
   - File checks can't leave the practice folder. Reset makes a new folder and deletes only old ones Lumen made,
     without following links.
   - The git lesson uses its own git settings file, so your name, email and config are never touched.
   - Each lesson lists the shells it supports. On Windows, those needing a Unix shell point to WSL or Git Bash.
   - XP and streaks come from saved progress, using the local date.
6. **AI.** `crates/ai/src/{provider,claude,ollama,redact,prompt}.rs`, `src-tauri/src/ipc/ai.rs`,
   `ui/src/settings/AiPanel.tsx`, `ui/src/learn/AskPanel.tsx`.
   - Two uses: plain English → command (from the palette), and "Ask AI" on the error card
     (`ui/src/blocks/ErrorCard.tsx`), which adds the command, exit code and at most 8 KB of output.
   - Context is the folder (home shown as `~`), shell and OS. Redaction covers API keys, tokens, private keys,
     `.env`-style values and random-looking strings. The preview and the request are the same bytes, built in Rust.
   - Answers have a fixed format (command, explanation), are labelled AI, and go through the local parser and shield.
     They can only be inserted, never run. Text from command output is treated as data, not instructions.
   - Ollama is reached only on this computer, with no proxy or redirects. Models are picked from those installed.
   - Clear messages for a wrong key, no credit, no network, a declined question and a cut-off answer. Cancel stops
     the request.
7. **Hardening and wrap-up.** Security review of the shield, redaction, key handling and lesson folders; Windows audit;
   `docs/perf.md`; screenshots in `docs/design/`; `docs/manual-tests.md`; README, `NOTICE`, decisions log;
   `cargo clean`.

## Risks
- **Holding Enter while the shield checks** touches the most important key in the app. Target: under 1 ms in Rust, and
  no measurable change to normal typing. If the terminal's own prompt proves unreliable in a shell, the shield there
  covers only the input box, and I tell you.
- **False alarms** teach people to click through. That is why every rule also has examples that must not warn.
- **Redaction can't catch every secret.** The preview is the second safeguard, and it says so.
- **Startup (383 ms) and key latency are already over budget.** Everything new loads on first use, and I re-measure
  both. This phase may not make either worse.
- **The Claude SDK is in beta** and may change; only `claude.rs` touches it.

## Verification
- **Automatic:** `cargo fmt`, `clippy`, `cargo test --workspace`, `pnpm lint`, `pnpm test`, `pnpm e2e`. New tests: every
  danger rule's examples; every send path goes through the shield; a set of fake secrets that must all be redacted;
  no request while AI is off; Claude through the SDK's mock and Ollama through a fake server on 127.0.0.1; lesson
  files checked for errors; benchmarks for explain and shield.
- **Playwright:** lesson 1 from start to finish, hover to explain, the builder, a cancelled dangerous command, and the
  AI preview.
- **CI:** still blocked by the GitHub billing problem when last checked. Until you fix it, only macOS is tested, on
  this Mac, and I won't claim Windows or Linux pass.
- **In the real app on this Mac** (throwaway home folder): the shield in the box and at the shell's own prompt with
  harmless test commands, explain with the network off, a full lesson, and AI against the fake Ollama server. Also
  Phase 3's leftovers: SSH panes against the local test server, Ctrl+C in the box, clicking a fix, typing during a
  workflow.
- **With you:** run lesson 1 yourself without help, and, if you want a real Claude check, enter your own API key in
  Settings and press Send. That costs a few cents at most; I won't make paid calls.
