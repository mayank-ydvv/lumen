<p align="center">
  <img src="ui/src/design/logo.svg" width="128" alt="Lumen's logo: a winking sun whose left eye is a terminal prompt">
</p>

<h1 align="center">Lumen</h1>

<p align="center">
  <b>A terminal that explains itself.</b><br>
  Easy on the first day, fast on the thousandth. Free and open source, for macOS, Windows and Linux.
</p>

<p align="center">
  <a href="#screenshots">Screenshots</a> · <a href="#how-to-use-it">How to use it</a> · <a href="#what-it-can-do">What it can do</a> ·
  <a href="#install">Install</a> · <a href="#how-it-works">How it works</a> · <a href="#privacy">Privacy</a>
</p>

Lumen runs your real shell, like any other terminal. Around it, it adds what a terminal never had: it says what a command
does, why one failed and how to fix it, and it warns you before something dangerous. If you have never used a terminal, 37 short
lessons take you from "what is a file?" to writing scripts and working with Claude Code.

<p align="center">
  <img src="docs/images/demo.gif" width="820" alt="Demo: a suggestion while typing, an explanation below the output, a typo with its fix, a warning before deleting the home folder, a lesson, and changing the theme">
  <br><sub>Suggestions, explanations, a fix for a typo, a warning, a lesson and four themes, in half a minute.</sub>
</p>

> **Where it stands:** version 0.1, not released yet, so there is no download: you [build it yourself](#install). It has been tried on
> macOS only. It is written for Windows and Linux too, but nobody has used it there yet.
> [What isn't there yet](docs/guide/features.md#what-isnt-there-yet).

---

## Screenshots

<p align="center">
  <img src="docs/images/work.png" width="820" alt="Three commands with their output. A grey line below each says what it does; the misspelled one says why it failed and offers the right command">
  <br><sub>Below each command, one line says what it does, or why it failed and what to try. A click fills in the fix; you press Enter.</sub>
</p>

<p align="center">
  <img src="docs/images/danger.png" width="820" alt="A question before running rm -rf ~: This deletes your home folder, with a safer way">
  <br><sub>Before something dangerous runs, Lumen says what would happen and suggests a safer way. You decide.</sub>
</p>

<p align="center">
  <img src="docs/images/agent.png" width="820" alt="The Agent panel: a change by Claude Code side by side, each part with Accept and Reject">
  <br><sub>The Claude Code you installed, with every change side by side. Accept it part by part, and undo any of it.</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/start.png" alt="A new tab: the logo in letters, facts about the computer, recent folders and the next lesson">
      <br><sub>A new tab: your computer, the folders you worked in, your next lesson.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/palette.png" alt="The command palette with actions and their shortcuts">
      <br><sub>Find every action by name with ⌘K.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/lesson.png" alt="A lesson beside the terminal, with a drawing of folders inside folders">
      <br><sub>Lessons beside a real terminal, in a practice folder where nothing can break.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/explain.png" alt="The parts of a git commit command, each explained, with common uses below">
      <br><sub>Every part of a command explained, from data on your computer.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/suggestions.png" alt="A list of Git subcommands above the input line, each with a description">
      <br><sub>Suggestions that say what each one does.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/builder.png" alt="The command builder: options of git commit as a form, the finished command below">
      <br><sub>Tick what you want, and watch the command grow.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/git.png" alt="The Git panel showing a changed file, with a button to stage each part">
      <br><sub>Git: stage a file, or only parts of it.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/docker.png" alt="The Docker panel with three containers and buttons for shell, log, restart and stop">
      <br><sub>Docker: containers, logs, start and stop, a shell inside.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/panes.png" alt="Three panes in one tab: Git, a development server and a log">
      <br><sub>Tabs and split panes. Everything is back after a restart.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/history.png" alt="The history panel, with commands by day and those that failed marked">
      <br><sub>Search everything you ever ran, and what it printed.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/ai.png" alt="The exact text that would be sent to an AI, with a password removed">
      <br><sub>AI help is off until you want it. You see exactly what is sent, with secrets removed.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/theme-editor.png" alt="The theme editor with a name and three colours">
      <br><sub>Make your own theme from three colours.</sub>
    </td>
  </tr>
</table>

**Five themes:** *Minimal* (the one above) and these four, or one of your own.

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/images/theme-minimal-light.png" alt="The start page in Minimal Light"><br><sub>Minimal Light</sub></td>
    <td width="50%" align="center"><img src="docs/images/theme-sun.png" alt="The start page in Sun"><br><sub>Sun</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="docs/images/theme-eclipse.png" alt="The start page in Eclipse"><br><sub>Eclipse</sub></td>
    <td width="50%" align="center"><img src="docs/images/theme-midnight.png" alt="The start page in Midnight"><br><sub>Midnight</sub></td>
  </tr>
</table>

<sub>The pictures and the demo show Lumen's real interface with sample data instead of a real shell. Retake them with
<code>pnpm pictures</code>.</sub>

---

## How to use it

Type at the bottom, next to the `❯`, and press Enter. That's all you need. The rest is there when you want it.

| Do this | What happens |
|---|---|
| Start typing | Suggestions appear, each with what it does. **Tab** takes one; **Enter** runs exactly what you typed |
| Rest the pointer on a word of a command | It says what that part means |
| Look at the grey line below the output | What the command does. Click it for more |
| Click the fix below a failed command | The corrected command is filled in. You press Enter |
| Press **⌘K** (Ctrl+Shift+P) | Find any action by name, with its shortcut |
| Press **⇧⌘H** (Ctrl+Shift+H) | Search everything you ever ran |
| Click the cap at the top right | The lessons. Start with *Files, folders, programs* if all of this is new |
| Click the robot at the top right | The Agent panel, which runs Claude Code |
| Choose *Command builder…* from ⌘K | Build a command from a form |
| Choose *Beginner*, *Intermediate* or *Pro* in *Settings → Learn* | More help, or less |

New here? [Getting started](docs/guide/getting-started.md) takes five minutes.

## What it can do

### 💡 Help where you type
- **Explains** what each part of a command means, for about 7,500 commands, without the internet.
- **Suggests** as you type: about 700 programs with their options, files, Git branches and project scripts.
- **Says why something failed** in plain words. Typos, missing programs, missing rights and others come with a fix. A fix is only
  filled in, never run.
- **Warns before 30 kinds of dangerous commands,** such as deleting your home folder or running a script straight from the internet.
- **Command builder** for when you know what you want but not how to write it.
- **Fades away:** at *Pro* only a failed command still says why.

### 🎓 Lessons
37 lessons of 4 to 20 minutes, in a practice folder of their own. Lumen checks what your command did, so any right answer counts.

| Course | Lessons | For |
|---|---|---|
| **Claude Code from zero** | 8 | People who have never used a terminal or an AI. From what a file is to your own web page. The first seven need no account |
| **How your computer works** | 12 | Processor, memory, disks, processes, networks, staying safe |
| **The terminal** | 17 | From the first command to scripts, permissions, SSH and working with others in Git |

<p align="center">
  <img src="docs/images/lessons.png" width="700" alt="The list of lessons beside the terminal: three courses, one unfolded">
</p>

### 🖥️ A complete terminal
- **Tabs and split panes,** profiles, a drop-down window on a hotkey, typing into all panes at once.
- **Everything comes back** after a restart: tabs, panes, folders and the last 1,000 lines.
- **An input line that works like an editor:** click to place the cursor, write several lines, undo.
- **Your shell stays yours:** zsh, bash, fish and PowerShell, with your own settings files untouched.
- **SSH:** saved servers open like any other tab. Lumen stops if a server's key has changed.
- **Clickable links and paths,** pictures in the terminal, a question before pasting several lines, and a message when a long command ends.

### 🤖 Claude Code, with you in charge
The Agent panel runs the `claude` you installed (version 2) in the folder you are in. Lumen never sees your sign-in.
- **It asks first.** Review changes side by side and accept them part by part. "Accept edits" can be switched on for one session;
  it covers only files inside the project, never commands.
- **Undo points:** Lumen saves the project before every change, without touching your branches.
- **Trust:** if a project brings its own hooks, servers or rules, you see them before anything starts.
- Earlier conversations, and editors for instructions, rules, hooks and MCP servers.
- **Good to know:** Claude Code reads files and sends them to Anthropic itself, so Lumen can't remove secrets first. *Open its rules*
  offers to block files such as `.env`. Files that Git ignores can't be undone.

### 🧰 Your project beside the terminal
- **Git:** stage files or parts of them, commit, switch branches, solve conflicts part by part. Your own `git` does the work, so your
  hooks and signing apply. There is no button that throws changes away.
- **Scripts** from `package.json`, `pyproject.toml` and `Cargo.toml`, one click each, run where you can see them.
- **Docker:** containers and images, logs, start, stop, restart, a shell inside.

### ✨ AI help, if you want it
Say what you want in plain words and get a command, or ask why something failed. **Off until you turn it on.**
- **Paste any key:** Google Gemini, OpenAI, Claude, Groq, OpenRouter, Mistral, DeepSeek or xAI. Lumen sees whose it is, and asks if it
  isn't sure. Or use [Ollama](https://ollama.com) on your own computer, without a key.
- **You see the exact text first,** with secrets removed as far as Lumen recognises them. Nothing is sent until you press *Send*.
- **An answer is never run for you.**
- What a company does with your text differs, and Lumen says it. On Google's free tier, Google may use it and people may read it.

### 🎨 Yours to change
- **Five themes and a theme editor:** pick a background, a text colour and an accent; Lumen works out the rest and says when
  something would be hard to read. Copy a theme as text to share it.
- **Three main screens:** *Minimal*, *Notebook* with numbered commands and notes in the margin, and *Classic*, a plain terminal.
- **Fonts, high contrast, less motion,** everything by keyboard, and names for screen readers.
- **Plugins** with commands, a panel, themes and lessons. You see what a plugin may do before you install it.

The full list: [What Lumen can do](docs/guide/features.md).

---

## Shortcuts

| Action | macOS | Windows and Linux |
|---|---|---|
| Find any action | **⌘K** | **Ctrl+Shift+P** |
| History of all commands | **⇧⌘H** | **Ctrl+Shift+H** |
| New tab / close pane | **⌘T** / **⌘W** | **Ctrl+Shift+T** / **Ctrl+Shift+W** |
| Split right / down | **⌘D** / **⇧⌘D** | **Ctrl+Shift+D** / **Ctrl+Shift+E** |
| Go to another pane | **⌥⌘ arrows** | **Ctrl+Shift+arrows** |
| Find in pane / in all tabs | **⌘F** / **⇧⌘F** | **Ctrl+Shift+F** / **Ctrl+Alt+Shift+F** |
| Explain this command | **⇧⌘E** | **Ctrl+Shift+X** |
| Type straight into the shell | **⌃⌘E** | **Ctrl+Alt+E** |
| Settings | **⌘,** | **Ctrl+,** |

All of them can be changed in *Settings → Shortcuts*, which also has the ones of VS Code and iTerm2.

---

## Install

There is no ready-made download yet, so you build Lumen from its source. The first build takes several minutes and needs a few
gigabytes of free space.

**1. Get the tools.** On every system: [Rust](https://rustup.rs) (the right version installs itself), [Node.js](https://nodejs.org) 20
or newer, and pnpm (`npm install -g pnpm`). Then, for your system:

<details open>
<summary><b>macOS</b></summary>

```bash
xcode-select --install
```
</details>

<details>
<summary><b>Windows</b></summary>

1. Install [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) and tick **Desktop development with
   C++**.
2. Install the **WebView2 runtime** if you don't have it. Windows 11, and Windows 10 from version 1803, already do.
3. Keep the default **MSVC** toolchain when installing Rust (`rustup default stable-msvc`).
</details>

<details>
<summary><b>Linux</b></summary>

Debian and Ubuntu:

```bash
sudo apt update
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

Fedora:

```bash
sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel
sudo dnf group install "c-development"
```

Arch:

```bash
sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg xdotool
```
</details>

**2. Get Lumen.**

```bash
git clone https://github.com/mayank-ydvv/lumen.git
cd lumen
pnpm install
```

**3. Build it.** On macOS this makes `target/release/bundle/macos/Lumen.app`; drag it into Applications.

```bash
pnpm tauri build --bundles app
```

On Windows and Linux use `pnpm tauri build`, which puts installers into `target/release/bundle/`.

To try it without installing, or to work on it: `pnpm tauri dev`.

On the first start a short tour asks how much help you want, which look, which shell, and whether AI help may be used.

---

## How it works

```
 you type ─► input line ─► danger check ─► your real shell (zsh, bash, fish, PowerShell)
                 ▲                                   │
    suggestions, explanations                        ▼  output, with invisible marks from Lumen's hooks
          (offline data)                reader thread ─► batches, every 8 ms or 64 KB
                 ▲                                   │
                 │                ┌──────────────────┼────────────────────┐
                 │                ▼                  ▼                    ▼
              history ◄──  command blocks    terminal on screen   error help, lessons
         (SQLite, on disk)  (time, result)    (once per frame)    (what did it do?)
```

**The real shell always runs underneath.** Small hooks tell Lumen where a command starts and ends; they are added when the shell
starts, and your own files stay as they are. Without them Lumen is a plain terminal. The interface only draws: everything else
happens in Rust.

| Area | Tech |
|---|---|
| App | [Tauri 2](https://tauri.app), Rust, React and TypeScript |
| Terminal | [xterm.js](https://xtermjs.org) with WebGL, `portable-pty` |
| Input line | [CodeMirror 6](https://codemirror.net) |
| Understanding commands | [tree-sitter](https://tree-sitter.github.io), the [tldr pages](https://github.com/tldr-pages/tldr), [Fig's command specs](https://github.com/withfig/autocomplete) |
| History and settings | SQLite with full-text search |
| SSH / Git | [russh](https://github.com/Eugeny/russh) / libgit2 for reading, your own `git` for every change |
| Agent panel | the `claude` you installed, over its own message format |

```
src-tauri/    the app: windows, commands the interface may call, settings
crates/       the core in Rust: pty, shell-integration, blocks, storage, complete, learn, ai, claude-bridge,
              ssh, git, diff, tools, plugins
ui/           the interface in React
shell/        the hooks for each shell
lessons/      the 37 lessons, in YAML
data/         rules for warnings and error help, and the scripts that build the command data
plugin-sdk/   what plugins can use, with an example
tests/        browser tests, speed limits, a stand-in for Anthropic's service
docs/         guides, plans, measurements
```

---

## Work on it

```bash
pnpm tauri dev                # run it
cargo test --workspace        # 380+ tests of the core, some in real shells
pnpm test                     # about 300 tests of the interface
pnpm e2e                      # 120+ browser tests with sample data (uses your Chrome)
cargo fmt --all --check && pnpm lint
cargo clippy --workspace --all-targets -- -D warnings
```

<details>
<summary><b>More commands: measuring, command data, pictures</b></summary>

```bash
pnpm perf:ui                                     # the interface against the limits in tests/perf/limits.json
pnpm perf:app target/release/lumen               # a release build against them
node scripts/make-bench-file.mjs 100             # makes a 100 MB test file in the temp folder
cargo run --release -p lumen-pty --example cat_bench -- <that file>
cargo bench -p lumen-pty

node data/build-specs.mjs                        # rebuilds the data for suggestions (crates/complete/specs.db)
node data/build-explain.mjs                      # rebuilds the explanations (crates/learn/explain.db)
pnpm pictures                                    # retakes this page's pictures (the demo needs ffmpeg)
```

- Both databases are committed, so a normal build downloads neither.
- `cargo test` also writes the TypeScript side of the commands, `ui/src/ipc/bindings.ts`. Commit it when it changes.
- `cargo test -p lumen-claude-bridge` runs your installed `claude` against a stand-in on this computer, without an account or cost.
</details>

[Contributing](CONTRIBUTING.md) · [Writing a lesson](docs/guide/writing-lessons.md) · [Writing a plugin](docs/guide/writing-plugins.md) ·
[Testing by hand](docs/manual-tests.md) · [Making a release](docs/releasing.md) · [Decisions, and why](CLAUDE.md)

### Performance
On a MacBook Air (Apple silicon), December 2026. Start, memory and size are of a release build; scrolling and keys were measured
in Chrome with the same interface. Two goals are met and three are not, yet.

| Goal | Measured | |
|---|---|---|
| Scrolling: under 16 ms of work per frame | about 8 ms | ✅ |
| App, compressed: under 20 MB | 14.8 MB | ✅ |
| Start to first prompt: under 300 ms | 339 ms | ❌ |
| Key to screen: under 10 ms | about 12 ms at the shell, 13 ms in the input line | ❌ |
| Memory with one tab: under 80 MB | 146 MB, most of it the system's web view | ❌ |

How it was measured, and every earlier number: [`docs/perf.md`](docs/perf.md).

---

## Privacy

- **No account and no usage statistics.** History and settings stay on your computer, in one file.
- **Lumen goes online only when you ask it to:** AI help, updates, SSH, a plugin's own servers (listed when you install it), and
  whatever your commands and Claude Code do themselves.
- **Keys and saved passwords** are kept in the system's keychain. What you type at a password prompt is never stored or sent.
- **AI help** is off until you turn it on, and shows you every text before it is sent.
- **The warnings are help, not protection.** Lumen can't see inside scripts, and programs you run have your rights, as in any terminal.
- **In SSH panes** Lumen keeps out of the way: no explanations, no warnings, no AI.

Found a security problem? Please report it as [`SECURITY.md`](SECURITY.md) says, not in a public issue.

---

## Credits and licence

Explanations come from the [tldr pages](https://github.com/tldr-pages/tldr) (CC BY 4.0) and suggestions from
[Fig's autocomplete specs](https://github.com/withfig/autocomplete) (MIT). The font is JetBrains Mono (OFL). Everything else Lumen builds
on is listed in [`NOTICE`](NOTICE) and in *Settings → About*.

Lumen itself is free under [MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE), as you prefer.
