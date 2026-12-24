# Manual tests

Steps a person runs on each OS before a phase is called done. Automated tests cover what they can; these cover
what needs eyes and real terminal programs.

## Phase 1A: one terminal pane

Build and start: `pnpm tauri dev` (or a release build: `pnpm tauri build --no-bundle`, then run
`target/release/lumen`).

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | Start Lumen | Your default shell's prompt appears within a second | ✅ 2026-12-21 | | |
| 2 | `printf '\e[31mred\e[0m \e[32mgreen\e[0m\n'` | Red and green text | ✅ | | |
| 3 | `git log --oneline --graph --color \| head` in any repo | Coloured graph, hashes in yellow | ✅ | | |
| 4 | `printf 'emoji: \xf0\x9f\x99\x82 wide: \xe4\xbd\xa0\xe5\xa5\xbd \|end\n'` | Emoji and CJK each take 2 columns; `\|end` lines up | ✅ | | |
| 5 | `vim` (Windows: `vim` from Git, or `nvim`), type text, `:q!` | Full-screen editor works; the prompt and scrollback come back after quitting | | | |
| 6 | `htop` (or `top`; Windows: skip or use WSL) and resize the window | Layout redraws to the new size without garbage | | | |
| 7 | `less` on a long file, scroll with arrows and `q` | Paging works; the screen is restored on quit | | | |
| 8 | `sleep 100` then Ctrl+C (Windows: `ping -n 100 127.0.0.1`) | Stops at once; a new prompt appears | (automated test passes) | | |
| 9 | Resize the window during `sleep 5`, then run `stty size` (Unix) | Rows and columns match the window | (automated test passes) | | |
| 10 | Run `sleep 100`, then close the window | Lumen quits; `ps` shows no leftover shell or `sleep` | ✅ | | |
| 11 | `exit` | `[process exited with code 0]` is shown | | | |

### 100 MB `cat` benchmark (needs Lumen to be the frontmost window)

1. `node scripts/make-bench-file.mjs 100` (prints the file path).
2. `VITE_LUMEN_BENCH=1 pnpm tauri build --no-bundle`, then run `target/release/lumen` and keep its window in front.
3. Press Alt+R to reset the overlay, run `time cat <path>`, and watch the overlay in the bottom right.
4. Expected: the window keeps responding (you can scroll and type while it runs); frame p95 stays near 16.7 ms;
   `time` reports a few seconds.
5. Type a few characters at an idle prompt: echo p95 should be under 10 ms.

## Phase 1B: tabs, splits, settings, profiles, session restore
1. Cmd+T (Ctrl+Shift+T on Windows/Linux) opens tabs; Cmd+1…9 (Alt+1…9) switches; × or middle-click closes.
2. Cmd+D / Cmd+Shift+D split (Ctrl+Shift+D / E); drag a divider; Cmd+Option+arrows (Ctrl+Shift+arrows) move
   focus; Cmd+Shift+Enter (Ctrl+Shift+Enter) zooms a pane.
3. Right-click a pane: the menu lists split/zoom/close with the current shortcuts.
4. Cmd+, opens Settings: pick a theme and font size; every pane changes at once. Rebind a shortcut, try a
   conflicting one (Replace / Cancel), then reset.
5. The chevron beside `+` lists your shells and profiles. Create a profile with another theme in Settings → Profiles,
   open a tab with it: only that tab uses the theme. A split of it uses the same profile.
6. Make four panes, `cd` somewhere different in each and print something, then quit with Cmd+Q (or close the
   window). Relaunch: same tabs and splits, each pane in its folder, with its output above a "restored" line.
7. Quit while `vim` or `htop` runs, relaunch: the restored pane is a normal shell (mouse clicks don't print junk).
8. Close the last tab with × and relaunch: a fresh single tab (closing everything on purpose forgets the session).
9. Turn off Settings → Terminal → "Restore previous session", quit, relaunch: fresh start.
10. Windows: restored panes open in your home folder (Windows has no reliable way to read another process's
    current folder; Phase 1C's shell integration will report it).

## Phase 1C: core extras
### Find in pane
1. Print something (`ls -la`), press Cmd+F (Ctrl+Shift+F): a find bar opens over the focused pane.
2. Type a word: every match is highlighted, the current one stronger, with "n of m".
3. Enter / Shift+Enter move between matches; the toggles do case, whole word and regex; a broken regex says
   "Invalid regex".
4. Esc closes the bar, clears the highlights and puts the cursor back in the terminal.

### Multi-line paste warning
1. Copy three lines (`echo one`, `echo two`, `echo three`) and paste at a plain prompt: a dialog asks
   "Paste 3 lines?" with a numbered preview.
2. Cancel: nothing reaches the shell, the cursor is back in the terminal.
3. "Paste as one line": the lines appear on the prompt joined by spaces and do **not** run.
4. "Paste 3 lines": they run as normal.
5. Inside vim (alt screen), or a shell with bracketed paste on (zsh/bash 5.1+ default), no dialog appears.
6. A single line, or text ending in one newline, never asks.

### Clickable URLs and paths
1. `echo https://example.com/a.` — hovering underlines the URL (without the final dot) and shows a hint;
   Cmd-click (Ctrl-click) opens the browser; a plain click only places the cursor/selects.
2. `ls -d ~/Desktop ./README.md src/` and an error like `src/main.rs:12:5` — existing paths underline,
   missing ones don't. Cmd-click a file opens it in its default app; a folder opens in Finder/Explorer.
3. `touch /tmp/x.sh && chmod +x /tmp/x.sh && echo /tmp/x.sh` — the hint says it will be shown, and
   Cmd-click reveals it in Finder/Explorer; it never runs.
4. Right-click a path: Open / Show in Finder / cd here / Copy path. "cd here" types `cd -- '…'` at the
   prompt **without pressing Enter**. Try a folder with a `'` or `$(…)` in its name: it stays literal.
5. In vim or less, right-click a path: no "cd here".
6. Windows: a path like `\\server\share\x` is never underlined (no network lookup happens).

### Broadcast input
1. Split a tab (Cmd+D), press ⌥⌘I (Ctrl+Shift+B): an amber "Broadcasting" bar appears, every pane gets an
   amber outline and the tab icon changes.
2. Type `echo hi` + Enter: it runs in every pane of the tab, and only that tab.
3. Pastes are broadcast too; mouse clicks in vim/htop go only to the pane clicked.
4. Stop (or the shortcut) ends it and puts the cursor back in the terminal. With one pane the shortcut does
   nothing; quitting and relaunching always starts with broadcast off.

### Inline images
1. With `imgcat` (iTerm2's script) or `chafa -f iterm`, `wezterm imgcat`: `imgcat picture.png` shows the image
   inline; it scrolls with the text and survives a resize.
2. Print many images: memory stays bounded — the oldest ones become placeholders (32 MB of pixels per pane).
3. Sixel output (`chafa -f sixels`, `img2sixel`) is not shown yet (see QUESTIONS 8).
4. Images aren't brought back by session restore (only text is).

### Drop-down (quake) terminal — needs a real keyboard (not checked natively yet)
1. Settings → Terminal → Drop-down terminal → Hotkey: F12 (or Ctrl+`, ⌥Space).
2. From any app, press it: a borderless terminal slides in across the top 40% of the screen under the
   pointer (work area, so not under the menu bar), above other windows and on every Space.
3. Press it again, or click another app: it hides. Its shells keep running; the next press shows them.
4. Closing its last tab hides it and leaves a fresh tab ready.
5. Quit Lumen and relaunch: the main window's tabs are restored; the drop-down's never are.
6. Set the hotkey back to Off: the key works normally in other apps again.
7. Linux on Wayland: global hotkeys may not work (X11 only in the plugin).

### Search all tabs
1. Open two tabs, split one; run commands with distinctive output in each (`ls`, `git status`).
2. ⇧⌘F (Ctrl+Alt+Shift+F on Windows/Linux), or the palette's "Search all tabs". Type part of that output.
3. Results are grouped "Tab N · name · pane M", newest first, matches highlighted. Toggle case / word / regex;
   an invalid regex shows the error in red.
4. ↑/↓ then Enter (or click): that tab and pane come forward and its find bar opens on the same query.
5. Open `vim` or `less`, then search for text on its screen: not found (full-screen programs aren't history).
6. `cat` a 100 MB file in one tab, then search: the app stays responsive; only the last 2 MB per pane is searched.

### SSH — needs a real server (not checked natively yet; flow checked in the browser mock)
No server handy? `cargo run -p lumen-ssh --example echo_server -- 2222` starts a throwaway one on 127.0.0.1:2222
(user `alice`, password `hunter2`; it prints its key fingerprint, and a restart makes a new key, which is how to
see step 6). Add host `127.0.0.1`, port `2222`, user `alice`, login Password.
1. Settings → SSH → New server: name, host, user; pick SSH agent, Key file or Password. A missing host or a
   bad user name shows a warning and isn't saved until fixed.
2. Connect (or the new-tab menu → SSH → the server). First time: a dialog shows the key fingerprint; compare it
   with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the server, then Trust and connect.
3. Password login: a wrong password asks again ("That didn't work"); tick "Remember in the system keychain"
   with the right one. Next connection asks nothing. Keychain Access (macOS) shows `dev.lumen.terminal.ssh`.
4. Key file with a passphrase: the passphrase is asked for, and can be remembered the same way.
5. In the remote shell: `vim`, `htop`, resize the window, split the pane (the split connects too), broadcast
   input, search all tabs. Paths in output are not links; URLs are.
6. Change the server's host key (or point the host at another server): the connection stops with
   "host key CHANGED" and offers no way through. Settings → Forget host key, then connect to trust it again.
7. Quit and relaunch: the SSH tab comes back with its output and "Not connected to …"; nothing connects until
   Reconnect. Kill the connection (`kill` the remote sshd session or drop the network): "Disconnected from …",
   Reconnect works.
8. "Use system ssh" on: connects through your `ssh` program, so a `~/.ssh/config` alias or `ProxyJump` works.
9. Delete the server: its remembered password is removed from the keychain.

## Phase 2: shell integration, command blocks, history

Build and start as above. Lumen adds its hooks to bash, zsh, fish and PowerShell at start-up without touching
your dotfiles (Settings → Terminal → Shell integration turns it off). The real-shell harness
(`cargo test -p lumen-shell-integration --test shells`) checks the hooks on every installed shell; these steps
check what needs eyes.

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | Run `ls`, then `false`, then `pyhton` | A grey gutter bar beside `ls`, red bars and `exit 1` / `exit 127` badges on the others | ✅ 2026-12-21 | | |
| 2 | Hover a block | Toolbar: exit code + time, Copy command, Copy output, Re-run, Copy as Markdown | mock ✅ | | |
| 3 | Copy output of a command with long wrapped lines; paste in an editor | Wrapped lines come out as one line each; the prompt line isn't included | | | |
| 4 | Type something at the prompt, then hover an earlier block | Re-run is greyed out ("Available at an empty prompt"); clear the line and it works | mock ✅ | | |
| 5 | `seq 1 5000` then scroll up into it while it is printing slowly (`for i in $(seq 100); do echo $i; sleep 0.1; done`) | A sticky header shows the running command and elapsed time; click it to jump to the start | ✅ header (800 MB of `cat`); click: mock | | |
| 6 | `vim` inside a block | No bars, badges or toolbar over vim; they come back after `:q` | | | |
| 7 | `printf '\e]133;C;cmd=rm%20-rf\a'` and `cat` a file containing OSC 133 | No new block and no command recorded (markers without the pane's nonce are ignored) | ✅ (cat of a forged file) | | |
| 8 | ` echo secret` (leading space) | Runs, gets a bar, but never appears in history | ✅ | | |
| 9 | ⇧⌘H / Ctrl+Shift+H | History panel: newest first, day headings, search finds words in output too, This folder / Failed only work | ✅ | | |
| 10 | Enter on a history row; Alt+Enter on another | Enter copies the command; Alt+Enter types it at the prompt without running it | mock ✅ | | |
| 11 | Quit and relaunch | History is still there | ✅ (rows in the DB after Quit) | | |
| 12 | Start a zsh with a theme that rewrites the prompt (p10k, starship) | Blocks still appear; with a config that breaks the hooks, a hint says command blocks are off in this pane | ✅ (theme prompt, and the hint) | | |
| 13 | SSH pane: run commands on a server with no hooks | No blocks or history (nothing marks the commands); everything else works | | | |
| 14 | Windows, PowerShell 7 and Windows PowerShell 5.1 | Blocks and exit codes as in step 1; `cd` updates the folder for new tabs | | | |

## Phase 3: palette, context bar, error help, input box, autocomplete, workflows, notifications

`pnpm e2e` walks the main paths in a browser with a mock core, and the real-shell harness sends the input box's exact
bytes to every installed shell. "mock ✅" below means checked in that browser only.

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | ⌘K (Ctrl+Shift+P) and type `split`, `theme`, `git` | Actions with their shortcuts, themes, and past commands; choosing a past command types it, never runs it | ✅ opens and finds; rest mock | | |
| 2 | `cd` into a git repository, change a file, activate a venv | The bar under the pane shows folder, branch, number of changes, venv, Node version (Node projects) | ✅ | | |
| 3 | Run `pyhton --version` | A card suggests `python3`; its button puts the fix in the box and doesn't run it | ✅ card; click: mock | | |
| 4 | Type in the input box: click in the middle of the text, Shift+Enter, ⌘Z, Up/Down, Ctrl+C, Ctrl+D on an empty box | Mouse cursor, several lines, undo, history, a cleared line, the shell exits | ✅ except Ctrl+C and mouse | | |
| 5 | Run `sudo -k; sudo true` and type your password | It goes to `sudo`, nothing shows, and it is not in history | ✅ (`read -s`) | | |
| 6 | Run `sleep 3` and type `ls` + Enter while it runs | `ls` runs after it; the shell keeps that prompt, the box is back at the next one | ✅ | | |
| 7 | With text in the box, resize the window and split the pane | The box stays on the prompt's line and the text is kept | ✅ text kept after a split; line and drawing: `pnpm e2e` | | |
| 8 | Ctrl+Cmd+E (Ctrl+Alt+E) with text in the box | The text moves to the shell's own line editor | mock ✅ | | |
| 9 | Your own prompt: right-side prompt, two lines, p10k / starship transient prompt | The box starts where your prompt ends. If it can't tell, the shell keeps the prompt | ✅ right prompt | | |
| 10 | Type `git ch`, `ls ` + Tab, `git checkout ` in a repository, `npm run ` in a Node project | Subcommands with descriptions, files, branches, scripts. Tab inserts; Enter runs only what is typed | ✅ subcommands, branches; rest mock | | |
| 11 | Tab where nothing is known (a program with its own completion) | The line moves to the shell and its completion runs | mock ✅ | | |
| 12 | Save a block as a workflow (hover → list icon), add `{{name}}`, run it | The preview shows the final commands; values are quoted | mock ✅ | | |
| 13 | A workflow whose second step is `false`; one where you type while step 1 runs | Stops at step 2 with "Try again"; waits with "Continue" | ✅ failure; typing: tests | | |
| 14 | Copy a workflow as YAML, import it again (paste, and from a file) | Opens in the preview; runs only on Run | ✅ (paste) | | |
| 15 | Run `sleep 12` and switch to another app | macOS asks for permission the first time; then "sleep finished — After 12s" | delivered, says the system log; the banner and the permission question were not seen (a Focus mode was on) | | |
| 16 | An SSH pane | No input box, autocomplete, error help, workflows or notifications; the terminal works as before | | | |
| 17 | `cat` a 100 MB file with the box on | No freeze; the box is back at the prompt afterwards | ✅ typed in the box; output kept moving, the box came back | | |
| 18 | PowerShell and Windows PowerShell 5.1 | Steps 3, 4, 10 and 12; paths complete with `\`, names with spaces are escaped with `` ` `` | | | |

## Phase 4: danger shield, explanations, builder, lessons, AI

`pnpm e2e` walks all of this in a browser with a mock core ("mock ✅"). Use a throwaway folder for step 2.

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | First launch | A small card asks how well you know the terminal and doesn't take the keyboard; Skip means Intermediate | ✅ (Skip) | | |
| 2 | `mkdir play`, then `chmod -R 777 play` in the input box | A warning with Cancel focused. Enter cancels and nothing changes; Run anyway runs it | ✅ | | |
| 3 | The same after ⌃⌘E, at the shell's own prompt | The same warning | ✅ (cancel) | | |
| 4 | Settings → Learn: turn a rule off, run its command | No warning; the page says SSH panes aren't covered | mock ✅ | | |
| 5 | Hover a word in the input box; "Explain" on a block; ⇧⌘E | Each part explained, unknown parts say so. Works offline | mock ✅; offline: this code has no network library | | |
| 6 | Beginner, Intermediate, Pro in Settings | Hint in the context bar at Beginner only; no hover at Pro; the shield stays on | mock ✅ | | |
| 7 | Palette → "Command builder…", pick `tar` | A form; the command changes as you tick; Insert types it, never runs it | mock ✅ | | |
| 8 | Lessons → "Finding your way around", all 7 steps, with one wrong answer on the way | A new tab in a practice folder; each step ticks itself off; `ls -l` counts for `ls`; a wrong folder doesn't count | ✅ | | |
| 9 | The Git lesson, then `git config --global user.name` in a normal tab | Your own name and settings are untouched | tests only | | |
| 10 | Settings → AI: turn it on, pick Ollama and a model; palette → "Ask AI for a command…" | The exact text is shown first and nothing is sent before Send; a fake password in it reads `[removed]`; the answer is inserted, not run | ✅ (fake local server) | | |
| 11 | The same with Claude and your own API key (costs a little) | An answer that names the model; the key is never shown again | | | |
| 12 | Run something that fails → "Ask AI…" on the card | The preview has the command, exit code and the end of its output | button ✅; rest mock ✅ | | |
| 13 | Cancel while it is asking | Back to the question; nothing arrives later | ✅ | | |
| 14 | SSH pane to `cargo run -p lumen-ssh --example echo_server`: read the fingerprint for more than 15 seconds, then trust it | It connects. No shield, explanations or AI in that pane | connecting: tests only | | |
| 15 | Quit with a lesson open, start again | The lesson's tab is back in its folder | ✅ | | |
| 16 | Windows with Git Bash: lesson 1 | Step 3 (`cd photos`) ticks off | | | |

## Phase 5A: Agent panel

`pnpm e2e agent.spec.ts` walks this in a browser with a mock core ("mock ✅"). `cargo test -p lumen-claude-bridge` drives the
real `claude` against a stand-in service on this computer ("real `claude` ✅"). "app ✅" means clicked through in the release
build on macOS on 2026-12-23, with the real `claude` 2.1.356 and 2.1.357, the stand-in service and a throwaway home. Use a
throwaway Git project, and keep Lumen's window at least partly visible: macOS doesn't draw a window that is fully covered.

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | Robot button at the top right, "Turn on AI", "Start a session" | It says which folder, and that Claude Code reads and sends files itself | app ✅ | | |
| 2 | The same in a project with a hook in `.claude/settings.json` | The hook's command is listed before anything starts; "without" starts and the hook doesn't run | app ✅ | | |
| 3 | Ask for a change in two places; reject one part, accept the other | Only the accepted part is in the file, Claude says it knows, and the card marks the refused part | app ✅ | | |
| 4 | Undo it from the timeline | The files are listed first, then come back; `git status` and `git log` are as before | app ✅ (contents and status) | | |
| 5 | Ask for a command; type "yes" in the chat while the question is open | Nothing runs until a button is pressed | mock ✅ | | |
| 6 | "Accept edits", then ask for an edit and a command | The edit goes through, the command asks | mock ✅, rule: tests | | |
| 7 | Quit Lumen while Claude waits for an answer; start it again | No `claude` process is left, the file is unchanged, and nothing goes on by itself | app ✅ | | |
| 8 | Clock button: search, read, continue an earlier conversation | It goes on where it was | app ✅ | | |
| 9 | File button: change `CLAUDE.md`, a rule, a hook, a server | The file changes, other fields and their order stay; an edit made elsewhere meanwhile is not overwritten | app: `CLAUDE.md` saved, other pages opened; rest mock ✅, files: tests | | |
| 10 | Settings → AI off, with a session open | The session ends | app ✅ | | |
| 11 | From your own terminal: `cargo test -p lumen-claude-bridge --test real_claude own_servers` | Passes. It skips itself inside a Claude Code session, where Claude Code refuses to be given servers | | | |
| 12 | One small question on your own account (uses a little of your allowance): `cargo run -q -p lumen-claude-bridge --example one_question` | "Signed in with: your Claude account" and "It works." | ✅ (reported by the user, 2026-12-23) | | |

## Phase 5B: Project panel

`pnpm e2e git.spec.ts tools.spec.ts` walks this in a browser with a mock core ("mock ✅"). `cargo test -p lumen-git` does the
Git steps with the real `git` in temporary projects ("real `git` ✅"). "App ✅" was clicked through in
the real app on macOS 27 (2026-12-23). Use a throwaway project, and in Docker a container made for the test.

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | Folder button at the top right, in a project with changes | Staged and other changes; the branch; push and pull only when they make sense | app ✅, mock ✅, real `git` ✅ | | |
| 2 | Open a file with changes in two places, stage one | `git diff --cached` has only that part; the file itself is unchanged | app ✅, mock ✅, real `git` ✅ | | |
| 3 | Commit in a project whose `pre-commit` hook fails, then passes | The hook's message is shown and the text stays; then the commit is made | app ✅, mock ✅, real `git` ✅ | | |
| 4 | Switch to a branch that would overwrite a change | Git's reason is shown, nothing is lost | app ✅, mock ✅, real `git` ✅ | | |
| 5 | `git merge` with a conflict; choose for every part; commit | The file has exactly the chosen lines; the merge is finished | app ✅, mock ✅, real `git` ✅ | | |
| 6 | Push and Pull | The command runs in the terminal, and Git asks for a password there | mock ✅ | | |
| 7 | Scripts tab in a Node project, from a subfolder | The right package manager; a click runs the command in the terminal | app ✅ (npm, from the project folder), mock ✅, commands: tests | | |
| 8 | `docker run -d --name lumen-check alpine sh -c 'while :; do date; sleep 2; done'`, then the Docker tab: log, stop, start, restart, shell | Each does what it says; other containers are untouched | app ✅, mock ✅ | | |
| 9 | The core alone on that container: `LUMEN_TEST_CONTAINER=$(docker inspect -f '{{.Id}}' lumen-check) cargo test -p lumen --lib docker -- --ignored` | Passes | ✅ | | |
| 10 | Quit Docker, "Look again" | "Docker isn’t running", with what to do | mock ✅, message: tests | | |

## macOS 27: no Siri badge at the cursor

| # | Step | Expected | macOS |
|---|---|---|---|
| 1 | Type `sh`, press Enter, wait 3 seconds | No round badge over the `sh-3.2$` prompt | app ✅ 2026-12-23 (window list, Lumen in the background) |
| 2 | The same in the drop-down window | The same | |

## Phase 6: accessibility, tour, plugins, error notes, updates

`pnpm e2e` walks most of this in a browser with a mock core ("mock ✅"). "App ✅" ran in the real app on macOS 27
(2026-12-23), driven by a script inside its window (`--features drive`) while the Mac's screen was locked. So nobody has
**looked** at these screens in the real app yet. The tour replaces Phase 4's question about the skill level.

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | First start with an empty home: go through the tour, then again from the palette | Four questions, each skippable; the terminal keeps the keyboard; choices apply at once | mock ✅ | | |
| 2 | Turn on a screen reader (VoiceOver: ⌘F5), run `ls` | The output is read once; tabs, buttons and dialogs have names | mock ✅ (axe), no screen reader tried | | |
| 3 | Settings → Appearance: high contrast; then "reduce motion" in the system | Readable everywhere, no animations | mock ✅ | | |
| 4 | ⌘F6 / Ctrl+F6 several times, Tab inside each part | The keyboard goes round terminal, panel, tab bar and context bar, with a visible ring | mock ✅ | | |
| 5 | Quit with a tab in a subfolder, start again | The prompt is there almost with the window, in the right folder and width | app ✅ in two halves: Lumen leaves the right note, and a shell started from a note is used | | |
| 6 | Settings → Plugins: install `plugin-sdk/example`, run both commands, open the panel, use the theme and the lesson | Permissions are shown first; `date` is put at the prompt, not run | app ✅ (theme and lesson: mock) | themes and lessons only | themes and lessons only |
| 7 | A plugin whose panel loops forever | Within about 20 s a notification; at the next start the plugin is off, with the reason | app ✅ (notification not seen) | | |
| 8 | Settings → About: licences, folder of error notes | A long text; Finder opens the folder | mock ✅, texts are in the release build ✅ | | |
| 9 | A build with a test key and a local server (`docs/releasing.md`): look, install and restart | The new version runs, tabs are back; a changed, replayed or wrongly signed file is refused and the app stays as it is | app ✅ | | |
| 10 | On Windows: an update while Claude Code runs in the panel | No process is left behind | | | |

## Minimal: the main screen

"App" was looked at in the real app on macOS 27 (2026-12-24) with a throwaway home; "mock" is `pnpm e2e`.

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | A new tab | The logo in letters, facts about this computer that are true, recent folders, the next lesson | app ✅ | | |
| 2 | `git status`, `ls -la`, a typo such as `gti status` at level Beginner | Times on the right, one grey line below each; the typo in red with its fix, which only fills the line | app ✅ | | |
| 3 | `sleep 5`, and Ctrl+C in it | "Running" at the bottom, nothing jumps; then "stopped" | app ✅ (`sleep 20`) | | |
| 4 | `vim`, then `:q` | The whole pane while it runs; everything as before afterwards | app ✅ | | |
| 5 | A command of three lines | The strip grows upwards, and back | mock ✅ | | |
| 6 | Split a pane, and a small window | An input line each; nothing overlaps | app ✅ split; mock ✅ small window | | |
| 7 | Quit and start again | Commands and times are back above "restored" | app ✅ | | |
| 8 | The line at the bottom | The same numbers as Activity Monitor, about; the right time | app: disk as in `df`, time ✅; processor and memory not compared | | |
| 9 | Settings → Appearance: all looks and themes, and the light one | Everything can be read; the logo changes in Sun and Eclipse | app ✅ Minimal and Sun; the others mock ✅ | | |
| 10 | New theme, a name, drag in the system's colour picker | The whole window follows at once, also open terminals | by script in the app ✅; the picker itself not yet | | |
| 11 | Choose a text colour close to the background | A warning, and a click takes a better shade | by script in the app ✅ | | |
| 12 | Quit and start again; then delete the theme | It is still there; after Delete the theme it began with | restart by script in the app ✅; Delete mock ✅ | | |
| 13 | Copy to share, then Paste a theme | A second one with the same colours; other text is refused | mock ✅ | | |
| 14 | High contrast with each theme | All text stands out more | mock ✅ | | |

## Notebook: a look in Settings

"App ✅" was looked at in the real app on macOS 27 (2026-12-23) with a throwaway home; "mock ✅" is `pnpm e2e`.

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | A new tab with some history | Recent folders, three commands to try, the next lesson; a folder opens with a visible `cd` | app ✅ | | |
| 2 | `git status`, `ls -la`, a typo such as `gti add .` at level Beginner | Numbers, times, notes beside each command; the typo in red with its fix, which only fills the line | app ✅ | | |
| 3 | The same at Intermediate and Pro | A note only for the failure; no margin at all | mock ✅ | | |
| 4 | `vim`, then `:q` | The whole pane while it runs; page and headings as before afterwards | app ✅ | | |
| 5 | Ctrl+L, `clear`, a narrower and a wider window | No bare prompt shows, no heading is left behind | app ✅ (zsh, bash) | | |
| 6 | Split a pane | No margin when there is no room; the other pane is dimmed, headings too | app ✅ | | |
| 7 | Quit and start again | Numbers, headings and failures are back above "restored"; counting goes on | app ✅ | | |
| 8 | ⌘F while commands are on the page | Headings step aside, so matches are visible | mock ✅ | | |
| 9 | ⌃⌘E, then Tab at the shell's own prompt | The shell's prompt shows, and nothing covers its suggestions | mock ✅ (page steps aside) | | |
| 10 | Settings → Appearance → Classic, and back | The plain terminal as it was; then the page again | mock ✅ | | |
| 11 | Your own prompt (Starship, Powerlevel10k, two lines, right side) | Covered by the heading, or shown as it is; never half | app ✅ for two lines and right side; themes not tried | | |
| 12 | fish and PowerShell | As in zsh | not installed here | | |
| 13 | The drop-down window | The same page | | | |
| 14 | The line above the input line | The same text as the prompt in the Mac's Terminal (`name@computer ~ %`), also after `cd` | app ✅ (not after `cd`) | | |

## AI help with any key

"App ✅" was played by a script in the real macOS app (2026-12-24) with made-up keys, a stand-in for the company on this computer and a
keychain in memory. No real key was used.

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | Settings → AI, switch on, paste a key of your own, *Save and check* | It names the company, then says that the key works and picks a model | app ✅ with a stand-in | | |
| 2 | Paste a whole line, such as `LLM_API_KEY=…` | The same | app ✅ with a stand-in | | |
| 3 | A key that only starts with `sk-` | "Whose key is it?", and nothing is sent before you say so | app ✅ | | |
| 4 | A key with a wrong letter | The company doesn't accept it; it isn't saved | app ✅ with a stand-in | | |
| 5 | Ask AI for a command | The preview names company and model; the answer goes to the prompt and doesn't run | app ✅ with a stand-in | | |
| 6 | Quit, start again, ask once more | The key is still there | | | |
| 7 | *Remove* the key | It is gone from the keychain too | | | |

## The Claude Code course

"App ✅" was played by a script inside the real app on macOS 27 (2026-12-24) with a throwaway home and the screen locked, so nobody has looked at
it there yet; "mock ✅" is `pnpm e2e`.

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | First start, "I'm new to this", through the tour | It ends with "Start the first lesson" | mock ✅ | | |
| 2 | Lesson 1, only with the keyboard; a wrong answer; a dotted word | An explanation instead of a red cross; the meaning of the word | mock ✅ | | |
| 3 | Lesson 2: a wrong command, then the right one | It says what was different, and nothing breaks | mock ✅ | | |
| 4 | Lessons 4 to 7 with AI switched off and no network | They work; "Practice" stands at the top; each lesson can be finished | app ✅ (network on) | | |
| 5 | In lesson 4, `<script>` as the name | It is shown as text on the page | app ✅ | | |
| 6 | Close Lumen in the middle of lesson 5, start again, take it up | It goes on at that step, and the page is as it was | app ✅ | | |
| 7 | Lesson 7: accept the command it is right to refuse | It isn't run; the lesson says why no is better | app ✅ | | |
| 8 | Lesson 8 with Claude Code missing | Install (with the warning), path, sign in, folder; then the Agent panel | app ✅ with stand-ins | | |
| 9 | Lesson 8 with Claude Code there and signed in | Those steps are skipped | app ✅ with stand-ins | | |
| 10 | Lesson 8 on a real account to the end | Your own page in the browser | | | |
| 11 | Lessons 1 to 8 by eye, Notebook and Notebook Night, window 1100×700 | Everything can be read and reached | pictures of the mock ✅ | | |

## 37 lessons in three courses
"App ✅" was played by a script inside the real app on macOS 27 (2026-12-24) with a throwaway home: every command typed into the
real input line, every wrong answer tried once.

| # | Step | Expected | macOS | Linux | Windows |
|---|---|---|---|---|---|
| 1 | Open Lessons | Three courses; only the one to go on with is open; "Next for you" | mock ✅ | | |
| 2 | *How your computer works*, all 12 | Each can be finished; the commands say something true about this computer | app ✅ | | |
| 3 | The 12 new lessons of *The terminal* | Each can be finished | app ✅ | | |
| 4 | Finish a lesson | A button leads to the next one of the same course | mock ✅ | | |
| 5 | "When a program hangs": the program that is ended | The practice one ends; nothing else of yours does | first half: app ✅ | | |
| 6 | "Other computers": look into `~/.ssh` afterwards | Nothing new there; the key is in the practice folder | by design | | |
| 7 | All lessons by eye, both Notebook themes | Everything can be read and reached | pictures of some ✅ | | |
| 8 | A person who is new to computers takes some | They get along without help | | | |
