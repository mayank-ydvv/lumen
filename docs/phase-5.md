# Phase 5: Integrations

## Context
Phases 0–4 made Lumen a friendly terminal that teaches. Phase 5 connects it to the tools people run in it: a panel for
Claude Code (chat, reviewable changes, undo), then Git, Docker and project scripts. The outline is `docs/PLAN.md`
§ Phase 5. I checked it against today's Claude Code docs, the published Agent SDK types and version 2.1.355 on this Mac;
several of its assumptions are out of date, so this plan replaces them.

## Your answers
- **Placement:** a panel on the right that can expand to full width. Several sessions can run; one is shown.
- **Accept edits:** can be turned on for one session, with a visible label. Skipping all checks is never offered.
- **Past conversations:** searched on demand; nothing is copied into Lumen's database.
- **Delivery:** two parts. **5A** is the Claude panel, **5B** is Git, Docker and scripts. I stop after 5A so you can try it.

## Decisions for your approval (approving the plan approves these)
1. **How Lumen talks to Claude Code.** It starts your own installed `claude`, unmodified, and exchanges JSON lines with it,
   the same way Anthropic's Agent SDK does (`--permission-prompt-tool=stdio` plus control messages).
   - This replaces the outline's extra permission server (`rmcp`). It also gives us stop, model choice and context use.
   - The message types are published with the SDK, but not documented as something to build on. So the code stays in one
     crate, checks the version, and falls back to a plain tab when it meets something it can't read.
   - If it can't be driven this way, the fallback is the documented route (the permission server plus hooks). I'd stop and
     tell you before switching.
2. **Sign-in stays with Anthropic.** Lumen never sees or stores Claude credentials. "Sign in" opens a tab running
   `claude`. The panel shows whether a session uses your Claude account or an API key.
   - Anthropic's terms let you sign in to the unmodified program with your own subscription. They also say other
     developers may not "offer claude.ai login" in their products without approval. No page I read says which side an app
     like this falls on. **Ask Anthropic, about this and the protocol in point 1, before the public release in Phase 6.**
3. **Name:** "Agent panel", with the text "runs Claude Code". Anthropic doesn't allow "Claude Code" in the name of another
   product's feature, so this differs from your brief.
4. **Lumen asks before trusting a folder.** Run this way, Claude Code runs a project's own hooks *without asking*, even in a
   folder you just downloaded. The docs disagree on whether its MCP servers start too, so step 1 checks that.
   - The first time, Lumen lists what would run and offers: Trust, Start without the project's settings, or Cancel.
   - It asks again when those files change. The answer is kept in Lumen; Claude Code's own trust list is never changed.
5. **"Accept edits" is done by Lumen, not by Claude Code's own mode,** because that mode also lets some file commands
   through. Lumen approves only file edits inside the project. Anything Claude Code marks as sensitive still asks.
   - Rules you already saved in Claude Code keep working. "Always for this project" saves the exact rule shown.
6. **An undo point before every change.** Claude Code tells Lumen before each edit or command, even when a rule lets it
   through (step 1 checks that this always holds).
   - In a Git project the files are saved under `refs/lumen/checkpoints/…`. Your branch, staging area and history are
     untouched, and these are never pushed by a normal push.
   - Ignored files (such as `.env`) are not covered. Outside Git only edited files are saved, not what a command changes.
     The panel says both.
   - Restoring first lists the affected files, and makes an undo point of its own.
7. **Git panel: Lumen reads with its built-in library, but changes go through your real `git`.** The library skips your
   commit hooks, signing and large-file (LFS) rules, so committing with it could store the wrong thing.
8. **Docker through the `docker` command, not a library** (the outline said `bollard`). It then works with whatever you
   use (Docker Desktop, OrbStack, Colima, remote contexts) and adds nothing to the app.
9. **To-dos** come from Claude Code's newer task tools; `TodoWrite`, named in the outline, is off on current models.
10. **New dependencies:**

    | Package | Why | State |
    |---|---|---|
    | `similar` 3.3.0 | Comparing files; named in the brief | Apache-2.0, active |
    | `pulldown-cmark` 0.13.6 | Reads Claude's Markdown in Rust, so no HTML reaches the UI | MIT, active, used by Rust's own docs |

    Size target after this phase: under 14 MB compressed (now 12.3 MB). Sizes are logged as each lands.
11. **The "AI off" switch covers the panel too,** enforced in Rust. AI is off by default, so opening the panel first offers to
    turn it on.
12. **Secrets can't be hidden from Claude Code (a trade-off with your brief).** For Phase 4's AI help, Lumen removes secrets
    first. Claude Code reads files and sends them itself, so Lumen can't. The panel says so before the first session, and
    suggests blocking files such as `.env` in Claude Code's own rules, which the settings editor can do.
13. **`IPC_SCHEMA` 5 → 6.** No database migration: trusted folders and panel settings fit the existing settings table.

## 5A: Agent panel (each step: format, lint, tests, commit, push)
1. **Try the protocol first, at no cost.** `tests/agent/fake-api.mjs`, a small local stand-in for Anthropic's service, drives
   the real `claude` with a fake key, a throwaway home and settings folder, and extra traffic off. I first confirm that it
   contacts only this Mac and touches neither your Keychain nor your real Claude files. It must answer:
   - Do the start-up message, permission questions and before-change notices work when Lumen drives them itself?
   - Does an edit with only some of its parts accepted go through, and how does Claude learn what was refused?
   - Are the before-change notices always sent, also when hooks are switched off in the settings? If not, the panel must say
     that undo is off.
   - How do plan approval and Claude's questions arrive? Do a project's hooks, MCP servers and settings really stay off in
     "without the project's settings" (`--setting-sources`)?
   - The recordings become the test fixtures. **If accepting single parts doesn't work, I stop and tell you.**
2. **Bridge.** `crates/claude-bridge/src/{detect,process,protocol,event,session}.rs`.
   - Finds `claude` on the pane's `PATH` with `find_program` (`crates/complete/src/programs.rs`) and checks its version.
   - Reads line by line on its own thread, with a line-size limit. Unknown messages become plain cards.
   - An `AgentAdapter` trait (detect, start, send, answer, stop) with Claude and a fake one for tests, so other AI tools
     can be added.
   - At most 4 sessions run at once. Everything is bounded: long tool output is cut with "Show all", old cards are dropped from memory. Quitting Lumen
     ends the whole process tree.
   - **Short check with you:** the stand-in can't show that your Claude login works this way, so I give you one command to
     run a single small question on your account. I keep building meanwhile, but this must pass before 5A counts as done.
3. **Undo points.** `crates/git/src/checkpoint.rs`, on `git2`, using a separate staging file.
   - Skipped when nothing changed; the oldest are dropped beyond 200 per session.
   - Files must come back byte for byte: Windows line endings, executable files, links, odd names.
4. **Panel.** `src-tauri/src/ipc/agent.rs`, `ui/src/claude/{AgentPanel,Chat,ToolCard,PermissionCard,store}.ts(x)`, loaded only when
   opened.
   - After a restart, a session is shown but never continues by itself, because that would use your allowance.
   - Not available for SSH tabs.
   - Chat with live text (only the newest paragraph is processed again as text arrives), tool cards, to-dos, Claude's questions, plan approval, Stop, and a model picker.
   - Permission card: Once / Always for this project / Deny with a reason. Typing in the chat can never approve anything.
   - For commands it reuses Phase 4's explanations and danger warnings (`crates/learn`).
   - Meters: context used, tokens, cost. Cost is labelled an estimate at API prices, not your bill.
5. **Reviewing changes.** `crates/claude-bridge/src/review.rs`, `ui/src/claude/DiffView.tsx`.
   - Side by side when expanded, one column when narrow, with Accept and Reject on each part.
   - Claude is told which parts were refused. Edits that replace every match can only be taken whole.
   - The undo timeline sits next to it.
6. **Past sessions.** List by project, search on demand (can be cancelled), resume, fork, and "Open in a plain tab". The file
   format is internal to Claude Code, so an unreadable file is shown by date only.
7. **Settings editors.** `CLAUDE.md` with preview, MCP servers, hooks and permissions, for you, the project, or this computer.
   - Forms plus a raw tab. Unknown fields and their order are kept.
   - Never saves invalid JSON, or over a file that changed meanwhile. Secret-looking values are hidden until clicked.
8. **Hardening, then stop for you.** Security review, Windows audit by reading, measurements, screenshots, docs.

## 5B: Git, Docker, scripts

**Built on 2026-12-23;** what differs from the steps below is in the decisions log in `CLAUDE.md`.

9. **Git panel.** `crates/git/src/{diff,stage,conflict}.rs`, `ui/src/git/`.
   - Status, stage and unstage by file or part, commit and amend, create and switch branches (Git itself refuses when work
     would be lost, and its reason is shown).
   - Conflicts: ours / theirs / both for each part, then mark as resolved.
   - Push and pull run in a terminal pane, so Lumen never handles your Git password.
10. **Docker panel.** `src-tauri/src/ipc/docker.rs`, `ui/src/docker/`. Containers and images, logs (last 2 MB), start, stop,
    restart, and "Open shell" in a pane. A clear hint when Docker is missing or not running.
11. **Project scripts.** Buttons from `package.json` (the right package manager from the lock file; extends `scripts()` in
    `crates/complete/src/files.rs`), `pyproject.toml` and `Cargo.toml`. A click runs the visible command in the pane, through the
    same checks as typed commands (`run()` in `ui/src/input/inputBox.ts`).
12. **Hardening and wrap-up,** as in step 8, plus the decisions log and `cargo clean`.

## Security rules
- The UI never sends a program or arguments, only a folder, a session and a choice from a fixed list.
- Lumen passes the permission mode itself, so a "skip all checks" default in your settings doesn't carry over.
- Text from Claude, files, containers and commits is shown as text only. Links use the existing `open_url` (http/https).
- No answer, a closed panel or a crash counts as "no".
- Names of branches, files and containers are passed as separate arguments, never through a shell.

## Risks
- **Claude Code updates often.** A new version could break the panel. The version check and the plain tab are the safety net,
  and the tests run against the installed version.
- **Your subscription login may stop working in this mode.** The docs say a reduced mode that ignores it (`--bare`) will become
  the default for programs like Lumen. Lumen never asks for that mode, and if the default changes I tell you.
- **Partly accepted edits** depend on Claude Code accepting a changed edit. That is why step 1 comes first.
- **Undo points in very large projects** could slow Claude down. Target: under 200 ms for 10,000 files; beyond a limit the
  panel says undo is off instead of waiting.
- **Startup and key latency are already over budget.** Everything new loads on opening. I re-measure against the Phase 4
  build, taking turns, and neither may get worse.
- **Windows and Linux stay untested** until GitHub billing is fixed. I won't claim they work.

## Verification
- **Automatic:** the usual six checks. New tests: every recorded message; broken and unknown lines; any choice of accepted
  parts gives exactly the expected file (property test); undo restores byte for byte and leaves the staging area alone;
  "Accept edits" never lets a command or an outside file through; the trust question comes before anything starts; Git
  steps in temporary repositories.
- **With the real `claude` and the stand-in service:** ask for a change, accept one part and refuse another, restore. Skipped
  where `claude` isn't installed.
- **In a browser with a mock core (`pnpm e2e`):** the same flow, plus questions, plan approval and the Git panel.
- **In the real app on this Mac,** with throwaway folders: the panel, a review and an undo, quitting during a session, the
  Git panel, and Docker (listing always; start and stop only on a container I create, with your OK first if an image must be
  downloaded). Also what Phase 4 left open: SSH tabs, explanations, and the builder. **Your screen must stay unlocked.**
- **With you:** the single question after step 2 and, after 5A, one real session on your own Claude account: ask for a small change, accept part of it, undo it.
  Both count towards your usage; I won't start them myself.

## Step 1 results (2026-12-22, Claude Code 2.1.355)
Tried with `tests/agent/fake-api.mjs` in a sandbox that blocked every network address except this Mac, and blocked the
Keychain and the real Claude files. The recordings are in `crates/claude-bridge/tests/fixtures/`.

| Question | Answer |
|---|---|
| Can Lumen drive it by hand? | Yes: start-up message, permission questions, before-change notices, stop, context use. |
| Accept only some parts of an edit? | Yes. The changed edit is applied as sent. Claude is told only that you changed it, so Lumen adds which parts were refused through the after-change notice; that text reached the model. |
| Are before-change notices always sent? | Yes: also when a rule already allows the edit, and with `disableAllHooks`. Claude waits for Lumen's answer. |
| Does a project start things without asking? | Yes. Its hooks **and** MCP servers ran and its `env` applied in a never-trusted folder. Only its allow rules were ignored. The trust question is needed. |
| Does "without the project's settings" stop that? | Yes: `--setting-sources user` ran none of it. It also skips the project's `CLAUDE.md`. |
| Does a "skip all checks" default carry over? | No, `--permission-mode default` wins. Your own allow rules do count; sensitive files still ask. |
| What does "Always" save? | Claude Code's suggestion, which can be broader than the command: `npm run build` becomes `npm run *`. The card shows the exact rule. It is written to `.claude/settings.local.json` and works in the next session. Edits have no such rule, only "Accept edits". |
| Questions and plans | Both arrive as permission questions. Approving a plan returns to normal asking. |
| Resume and fork | Both work and send the earlier conversation again. |
| Wrong key or no network | Claude Code retries for minutes and reports each try, so the panel shows that with Stop. |
