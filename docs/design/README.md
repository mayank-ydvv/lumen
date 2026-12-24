# Lumen design system

Screenshots for review live next to this file (`1b-*.jpg`, newest last). Tell me what to change; tokens are in one
file, so most changes are one line.

## Idea
One warm light (the "lumen") in a calm, dark workspace. Chrome stays quiet and slightly darker than the terminal, so
the terminal reads as the brightest surface. The accent is used sparingly: the cursor, the active-tab underline,
focus rings and, later, activity dots.

## Tokens (`ui/src/design/tokens.css`)
Every colour derives from three theme inputs: terminal background, foreground and accent. A new terminal theme
gets matching chrome automatically, and light themes work the same way.

| Token | Use |
|---|---|
| `chrome` | Title/tab bar and the window frame (bg darkened 22% dark / 5% light) |
| `canvas` | Terminal panel (= terminal background) |
| `raised`, `hover` | Inactive-tab hover, menus, popovers |
| `line`, `line-strong` | Panel border, dividers |
| `fg`, `fg-muted`, `fg-faint` | Text; `fg-faint` only for decoration |
| `accent`, `accent-soft`, `accent-glow` | Cursor, active underline, focus |

Type: system UI font at 12.5 px for chrome; bundled **JetBrains Mono** (OFL) at 13.5 px for the terminal, so it
looks the same on every OS. Radii: 6 controls, 8 tabs, 10 panels. Motion: 100–150 ms ease-out on hover;
everything turns off under `prefers-reduced-motion`.

## Window
- macOS: overlay title bar; the traffic lights sit in the tab bar.
- Windows: no native title bar; Lumen draws minimise/maximise/close (the close hover is red, as Windows users
  expect).
- Linux: native decorations kept (window managers differ too much), with the tab bar below.

## Designing without the Rust core
`VITE_LUMEN_MOCK_CORE=1 pnpm --filter @lumen/ui exec vite --port 1421` runs the UI in a browser against a toy
in-browser "shell" (`ui/src/dev/mockCore.ts`). It is never part of a release build.

## Screens (Phase 1B)
| File | What |
|---|---|
| `1b-01-chrome-dark.jpg` | Window chrome, tab bar, terminal panel |
| `1b-02-tabs-mock.jpg` | Several tabs, hover and active states |
| `1b-03-splits-mock.jpg` | Split panes; inactive panes dimmed |
| `1b-04-settings-appearance.jpg` | Settings sheet: theme gallery, font, size |
| `1b-05-pane-menu.jpg` | Right-click menu on a pane, with its shortcuts |
| `1b-06-profiles.jpg` | Profiles editor with live preview |
| `1b-07-shell-picker.jpg` | "New tab with…" picker beside `+` |
| `1b-08-session-restored.jpg` | Restored panes (browser mock) |
| `1b-09-native-restore.jpg` | Restored split in the real app: folders and output back, under a "restored" divider |
| `1c-01-find.jpg` | Find bar over a pane: highlights, "n of m", case/word/regex toggles |
| `1c-02-paste-warning.jpg` | Asking before a 5-line paste that would run line by line |
| `1c-03-links.jpg` | Hovering a URL: underline plus a hint saying what a click does |
| `1c-04-link-menu.jpg` | Right-click on a script path: Show in Finder, cd here, Copy path (no Open: programs never run from a click) |
| `1c-05-broadcast.jpg` | Broadcast on: amber bar with Stop, amber outline on every pane (stronger on the focused one), radio icon on the tab |
| `1c-06-inline-image.jpg` | An image shown inline with the iTerm2 protocol (`imgcat`) |
| 1c-07 | Search all tabs (⇧⌘F): matches grouped by tab and pane, newest first |
| 1c-08 | After Enter on a result: that tab and pane are shown with its find bar on the same query |
| `2-01-blocks.jpg` | Command blocks: a gutter bar per command (grey ok, red failed), `exit 127` badge, hover toolbar with exit code, time, Copy command, Copy output, Re-run, Copy as Markdown |
| `2-02-sticky-header.png` | A long-running command whose start scrolled away: sticky header with the command and elapsed time; the toolbar moves below it |
| `2-03-history.jpg` | Command history (⇧⌘H / Ctrl+Shift+H): search over commands and output, This folder / Failed only, day headings, exit codes, output preview of the selected command |
| `2-04-native-blocks.jpg` | The real app on macOS, zsh with a theme that rebuilds its prompt before every command: blocks, `exit 1` / `exit 127`, a running loop; `cat` of a file with forged OSC 133 marks makes no block |
| `2-05-native-history.jpg` | The real app's history: the leading-space `echo secret` and the forged command were never recorded (the time column wrapping in 12-hour locales is fixed since) |
| `2-06-native-no-hooks-hint.jpg` | The real app when the shell's startup files wipe Lumen's hooks: a plain terminal and a dismissible hint |
| `3-01-palette.jpg` | Command palette (⌘K / Ctrl+Shift+P, or the title-bar search button): actions that apply now with their shortcuts, shells, profiles, SSH servers and themes; past commands are typed, never run |
| `3-02-context-bar.jpg` | Context bar under each pane: folder, git branch with changes and commits to push, Node version, exit code of the last command; fixed height, can be turned off |
| `3-03-error-help.jpg` | Help after a failed command: the cause in plain words and a fix that is put at the prompt, never run; on a full screen the card sits above the prompt, at the right |
| `3-04-autocomplete.jpg` | Input box with autocomplete: subcommands with one-line descriptions, the matched letters marked, and which key does what; Enter always runs what is typed |
| `3-05-workflow-preview.jpg` | Running a workflow: fill in the blanks and see the exact commands; values are coloured, unquoted ones are highlighted with a warning |
| `3-06-workflow-run.jpg` | A workflow's progress over its pane; it stopped at a failed step, which can be tried again |
| `3-07-autocomplete-native.jpg` | Autocomplete in the real macOS app, opening upwards near the bottom of the window |
| `4-01-danger-shield.jpg` | The danger shield: what the command would do, why that matters and something safer; Cancel has the focus, and each warning can be turned off in Settings → Learn |
| `4-02-skill-level.jpg` | Asked once: how much to explain. It never takes the keyboard from the terminal; closing it means Intermediate |
| `4-03-hover.jpg` | Pointing at a part of the command in the input box explains it; for beginners the context bar also explains the part at the cursor |
| `4-04-explain.jpg` | “Explain this command” (⇧⌘E / Ctrl+Shift+X, or the ? on a command block): every part in plain words, and common uses that are put at the prompt, never run |
| `4-05-command-builder.jpg` | The command builder: options as a form, the command below it live with every value quoted. Its only action is Insert |
| `4-06-lessons.jpg` | Lessons in a drawer beside the terminal, with points and days in a row. One that can't run here says why |
| `4-07-lesson-step.jpg` | One step at a time: what there is to learn, what to do, a hint on request, and what the last try didn't do yet |
| `4-08-ai-preview.jpg` | Asking AI for a command: the exact text, who gets it, and what was removed, before anything is sent |
| `4-09-ai-answer.jpg` | The answer names its model; Lumen's own offline explanation stands beside it. It goes to the prompt, it doesn't run |
| `4-10-ai-settings.jpg` | AI help as it was in Phase 4, for Claude and Ollama only; now `ai-key-1` to `ai-key-3` |
| `5-01-agent-trust.jpg` | Agent panel: what a project would run by itself, asked before anything starts |
| `5-02-agent-chat.jpg` | A finished change, with the way back on its card; meters below |
| `5-03-agent-command.jpg` | A command waits for a yes; Lumen's own warning makes "Run anyway" the quieter button |
| `5-04-agent-review.jpg` | A change, part by part, in one column |
| `5-05-agent-review-wide.jpg` | The same in two columns, one part rejected |
| `5-06-agent-undo.jpg` | Going back lists the files first |
| `5-07-agent-past.jpg` | Earlier conversations of the project, searched on demand |
| `5-08-agent-past-read.jpg` | Reading one; it goes on only when asked, also as a copy or in the terminal |
| `5-09-agent-files.jpg` | Claude Code's instructions with a preview; unsaved text stays while you look elsewhere |
| `5-10-agent-rules.jpg` | What Claude may do; every change is saved at once and can be undone |
| `5-11-agent-hooks.jpg` | Commands that run by themselves |
| `5-12-agent-server.jpg` | An MCP server; values are hidden until clicked |
| `5-13-agent-hidden.jpg` | A command with a hidden character: written out, with a warning |
| `5-14-agent-part-refused.jpg` | The finished card says which part was refused |
| `5-15-git-files.jpg` | Git panel: what is staged, what isn't, and the next commit |
| `5-16-git-parts.jpg` | One file, staged part by part |
| `5-17-git-conflict.jpg` | A conflict: keep yours, theirs or both |
| `5-18-docker.jpg` | Docker: containers with their state, and images |
| `5-19-docker-log.jpg` | The end of a container's log |
| `5-20-scripts.jpg` | What the project can run, with the command that a click runs |
| `6-1-high-contrast.png` | The high-contrast switch, here with Minimal: all text at least 7:1, edges that can be seen |
| `6-2-tour.png` | First launch: the welcome tour, beside a terminal that already works |
| `6-3-tour-look.png` | Picking a look, applied at once |
| `6-4-plugin-install.png` | What a plugin may do, shown before it is installed |
| `6-5-plugin-panel.png` | A plugin’s panel and message, both always with its name |
| `6-6-about.png` | About: version, licences, and the error notes that stay on this computer |
| `6-7-update.png` | A new version: what changed, and what a restart means, before the click |

## Notebook, the main screen (pictures of the real app on macOS)
| File | Screen |
|---|---|
| `notebook/app-start.jpg` | A fresh tab: recent folders, commands to try, the next lesson |
| `notebook/app-page.jpg` | Numbered commands over the real terminal, without the margin |
| `notebook/app-margin.jpg` | Beginner: what each command does, why one failed, and its fix |
| `notebook/app-night.jpg` | Notebook Night: a command of several lines, two failures, after a restart |
| `notebook/app-restart.jpg` | Two panes after a restart: numbers and headings are back |

## The course “Claude Code from zero” (browser, mock core, real texts)

| File | What |
|---|---|
| `course/list.jpg` | Lessons, with the course on top |
| `course/question.jpg` | A drawing, a question, and a wrong answer explained |
| `course/commands.jpg` | The first commands, in Notebook Night |
| `course/practice.jpg` | Practice in the Agent panel: the step on top, prepared answers below |
| `course/review.jpg` | Taking only part of a change, in Notebook Night |
| `course/warning.jpg` | A command to say no to, in a small window |
| `course/undo.jpg` | Going back to before a change |
| `course/install.jpg` | The lesson for real: the official install command, for the learner to run |
| `course/session.jpg` | The same lesson in the real Agent panel, in Notebook Night |

## Redesign proposals (pictures only, nothing built)
`redesign/make.mjs` draws them; pick one before any of it goes into the app.

| Files | Direction |
|---|---|
| `redesign/a-start.png`, `redesign/a-work.png` | A, Lamp: named sidebar, a card per command, a lit input bar at the bottom |
| `redesign/b-start.png`, `redesign/b-work.png` | B, Notebook: a light page of numbered commands with explanations in the margin |
| `redesign/c-start.png`, `redesign/c-work.png` | C, Control room: a list of everything you ran, one result in full, Git alongside |
| `ai-key-1-recognised.jpg` | One box for any AI key: Lumen says whose it is, and what that company does with your text, before anything is sent |
| `ai-key-2-unclear.jpg` | A key that doesn't show whose it is: Lumen asks, instead of trying it at several companies |
| `ai-key-3-saved.jpg` | The key works; who answers, and with which model |
| `lessons-1-computer.jpg` | Lessons in three courses that fold, and the first lessons of “How your computer works” with their drawings |
| `lessons-2-computer.jpg` | More of that course: file endings, the way to a server, and a message that pretends to come from a bank |

## Minimal, the main screen since 2026-12-24
What you wanted: minimal, with few colours. One background, three greys, and the logo's yellow only for the prompt, the
cursor and what you can click; a soft red only for a command that failed. From your pictures it keeps the logo in
letters with the facts about the computer. The first two proposals, a colourful one and a black and red one, are now the
themes *Sun* and *Eclipse*. `minimal/make.mjs` draws the proposal; names and numbers in it are made up.

| File | Shows |
|---|---|
| `minimal/start.png`, `minimal/work.png` | The proposal you approved |
| `minimal/app-start.png` | The interface (mock core): a fresh tab |
| `minimal/app-work.png` | The interface: commands with their output, a grey note below, the computer in one line |
| `minimal/app-themes.png` | *Settings → Appearance*: the looks and the five themes |
| `minimal/app-editor.png` | The theme editor, with a warning about text that is hard to read |
| `minimal/app-own.png` | A theme of one's own, made from *Sun*; the logo takes its accent |
| `minimal/app-sun.png`, `minimal/app-eclipse.png` | The themes *Sun* and *Eclipse*, with their own logos |

The pictures of the main README are in [`docs/images`](../images); `pnpm pictures` retakes them.
