# Phase 6: Polish, plugins, release

The outline is `docs/PLAN.md` § Phase 6. You asked me to plan it, make its choices and build it while you are away
(2026-12-23). Each choice below took the outline's recommendation or the safer, easier-to-undo option. What only you can
do is in `docs/QUESTIONS.md`.

**I will not** make the repository public, publish a release, create accounts or signing keys, or spend money.

## Decisions
1. **Licence: MIT or Apache-2.0, at the user's choice** (the Rust norm). It binds nobody until the repository is public.
2. **Docs: plain Markdown** in `docs/`. GitHub shows it; a site generator can be added on top later.
3. **Crash reports stay on this computer.** A crash is written to a local file, without commands, output or folder names.
   Nothing is uploaded, because there is no service to upload to; that needs an account of yours.
4. **No usage statistics in v1.** With no place to send them, collecting them would only be a risk. The rule stays:
   nothing leaves the computer unless the user turns it on.
5. **Updates: built, but only switched on in builds that carry a public key.** The key pair is yours to make. Without it
   the app has no update check at all. Checking is a click; installing is a second one.
6. **Plugins are JavaScript in a sandbox.**
   - A plugin runs in a hidden frame with no access to Lumen's page, files, programs or network. Its panel is a second
     such frame. This differs from the outline, which had a Worker: a Worker shares Lumen's own origin, a sandboxed frame
     doesn't. Inside its frame the plugin's main script has a thread of its own, so a loop in it can't stop typing,
     and it is ended after a minute. A panel is a page and shares the window's thread: if the window stops answering
     while a panel is open, the core switches that plugin off and a notification says to reopen Lumen.
   - A panel gets the keyboard only from a click or the keyboard, never by itself or because the pointer is over it.
   - Every request goes through one checked list. Rust keeps the plugin's permissions; the UI can't widen them.
   - `pty.write` only *inserts* text at the prompt. A plugin can never press Enter.
   - `pty.read` gives the last command's text and output, only in local panes, and only when the user runs one of the
     plugin's commands or has its panel open.
   - `network` is a list of `https` hosts in the manifest, shown at install and enforced by the frame's own rules.
   - A plugin is installed from a folder the user picks by path. It is copied, size-limited, and asks again when an
     update wants more. No registry and no signing in v1, as the outline says.
7. **Performance gates report the truth.** Budgets that hold fail the build when broken. Budgets that are missed today
   (startup, key latency, idle memory) get a "no worse than" limit in CI *and* are printed as missed. The budgets in
   `CLAUDE.md` don't change.
8. **`IPC_SCHEMA` 7 → 8.** Plugins need no database migration: files in the app's data folder, and the granted
   permissions in the settings table.

## New dependencies
| Package | Why | State |
|---|---|---|
| `@axe-core/playwright` 4.14.1 (tests only) | Finds accessibility mistakes automatically; named in the outline | MPL-2.0, active, 49 KB plus axe |
| `tauri-plugin-updater` 2.14.1 | Downloads and verifies signed updates; named in the outline | MIT/Apache, Tauri team, active. Size measured when it lands |

## Steps (each: format, lint, tests, commit, push)
1. **Accessibility.** Screen-reader mode for the terminal, names and roles, tabs by keyboard, visible focus, a
   high-contrast theme (7:1 for all text), "Reduce motion", axe on every main screen in light, dark and high contrast.
2. **First-launch tour.** Skill level, theme, shell, AI (off). Skippable, reopens from the palette, replaces the skill card.
3. **Speed.** Start the shell while the window is still loading (`docs/QUESTIONS.md` 11); look again at key latency
   (12) and memory (1). Measured against the Phase 5B build, taking turns.
4. **Plugins, core.** `crates/plugins`: manifest, checks, install, list, remove. A `lumen-plugin:` address that serves only
   an installed plugin's own files with strict rules.
5. **Plugins, UI.** The sandbox host, the checked list of calls, settings page, `plugin-sdk/`, an example with a command, a
   panel, a theme and a lesson.
6. **Crash file** and the About page (version, licences, open the crash folder).
7. **Performance gates in CI.**
8. **Release workflow and updater.** `release.yml`, started only by a version tag, leaves a *draft*. Tried locally with a
   throwaway key and a server on this Mac.
9. **Docs and community files.**
10. **Hardening:** code and security review, Windows by reading, the real app on this Mac, measurements, screenshots,
    decisions log, `cargo clean`.

## Risks
- **A plugin escaping its sandbox** is the worst case. Tests try it: Tauri's own channel, Lumen's page, storage, the
  network, opening windows, other plugins' files.
- **Starting the shell early** could lose its first output or start one too many. The core keeps the output until the
  window asks, and ends a shell nobody asked for.
- **Windows and Linux stay untested** while GitHub billing blocks CI. The release workflow can be checked for syntax only.

## What can't be finished without you
The outline's acceptance (a signed v1.0.0 on three systems that updates itself) needs certificates, the update key, a
working CI and a public repository. This phase ends with everything ready up to that point.
