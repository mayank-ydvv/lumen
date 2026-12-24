# What Lumen can do

Shortcuts are written for macOS, then for Windows and Linux. All of them can be changed in *Settings → Shortcuts*, which
also has the ones of VS Code and iTerm.

## Terminal
- **Tabs and split panes:** new tab ⌘T / Ctrl+Shift+T, split ⌘D / Ctrl+Shift+D. Drag the line between panes to resize.
- **Everything comes back** after a restart: tabs, panes, folders, and the last 1,000 lines. Programs are not started again.
- **Profiles:** a shell with its own folder, variables and look.
- **SSH:** saved hosts open like any other tab. Lumen shows a new server's fingerprint and stops if it changes later.
  Passwords are kept only if you ask for it, in the system's keychain.
- **Find** in a pane (⌘F / Ctrl+Shift+F), in all tabs (⇧⌘F / Ctrl+Alt+Shift+F), or in the history of everything you ran
  (⇧⌘H / Ctrl+Shift+H).
- **Links and paths** can be clicked with ⌘ / Ctrl held. Programs are shown in their folder, never started.
- **Pasting several lines** asks first when the shell would run them at once.
- **Type in all panes of a tab at once,** a drop-down window on a hotkey (*Settings → Terminal*), a message when a long
  command ends, and pictures in the terminal (iTerm2's protocol).
- **Three looks, five themes, an editor for your own, fonts, high contrast for every theme and reduced motion** in
  *Settings → Appearance*.

## Help while you work
- **The line at the bottom** shows how busy the processor is, memory, free disk space and the time. It is read on this computer,
  never sent, and not at all while the window can't be seen. *Settings → Appearance* switches it off.
- **Command palette:** ⌘K / Ctrl+Shift+P. Every action by name.
- **The page:** each command with its time, one line below that explains it or says why it failed, and a start page in each new
  tab. In the Notebook look commands are numbered, with notes in the margin. It is all back after a restart. SSH panes, `cmd` and shells without Lumen's hooks look like a plain terminal.
- **Input box:** place the cursor with the mouse, write several lines, undo. The real shell runs underneath, and
  its own prompt is shown above the box. To type straight into it, use *Edit in the shell* (⌃⌘E / Ctrl+Alt+E), or switch the box off.
- **Suggestions** for about 700 programs, files, Git branches and project scripts.
- **Explanations** of the parts of a command, from data on your computer. No internet is used.
- **Command builder:** tick options in a form and watch the command grow.
- **Danger warnings** before commands that delete or open up more than you may mean. They teach; they are not a protection
  against malicious programs, because Lumen can't see inside scripts.
- **Workflows:** several commands with blanks to fill in, saved and shared as text.
- **Lessons:** 37 short lessons in a practice folder, in three courses. *Claude Code from zero* (8) is for people who have never
  used a terminal, *How your computer works* (12) explains what is going on inside, and *The terminal* (17) goes from the first
  command to scripts, SSH and Git with others.

## AI help (off until you turn it on)
Turn plain English into a command, or ask why something failed. You see the exact text before it is sent, with secrets
removed as far as Lumen recognises them, and nothing is sent until you press *Send*. Answers are never run for you. It works
with your own key for Google Gemini, OpenAI, Claude, Groq, OpenRouter, Mistral, DeepSeek or xAI: paste it in *Settings → AI*
and Lumen sees whose it is. Or use Ollama on your own computer, without a key. The key is only for these questions. The Agent
panel runs Claude Code, which needs its own sign-in with Anthropic.

## Projects
- **Git:** stage files or parts of them, commit, switch branches, solve conflicts part by part. Your own `git` does the
  work, so hooks and signing apply.
- **Scripts** from `package.json`, `pyproject.toml` and `Cargo.toml`, one click each.
- **Docker:** containers, logs, start and stop, a shell inside.
- **Agent panel:** runs the Claude Code you installed. Accept changes part by part, and undo any of them.

## Plugins
Commands, panels, themes and lessons made by others. *Settings → Plugins* shows what a plugin may do before you install it.
See [Writing plugins](writing-plugins.md).

## Your data
History and settings are in one file on your computer. Lumen has no account and no usage statistics. It uses the internet
only when you ask it to: AI help, updates, SSH, a plugin's own servers (listed when you install it), and what your commands
do themselves.

| What | Where |
|---|---|
| macOS | `~/Library/Application Support/dev.lumen.terminal` |
| Linux | `~/.local/share/dev.lumen.terminal` |
| Windows | `%APPDATA%\dev.lumen.terminal` |

## What isn't there yet
- Code from plugins doesn't run on Windows. Themes and lessons from plugins do work.
- In SSH panes there is no input box, no explanations, no danger warnings and no AI.
- `cmd.exe` has no command blocks and no danger warnings.
- The Kitty and Sixel picture formats, and browsing files over SSH.
