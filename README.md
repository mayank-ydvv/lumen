<img src="ui/src/design/logo.svg" alt="" width="96">

# Lumen

A terminal that explains itself. Easy on the first day, fast on the thousandth. Free and open source, for macOS, Windows
and Linux.

![Commands with their output; a grey line below each says what it does, or why it failed and what to try](docs/design/minimal/app-work.png)

- **Your real shell** in tabs and split panes, with everything back after a restart, and SSH hosts next to it.
- **Help where you type:** suggestions, what each part of a command means, why something failed, and a warning before
  something dangerous. All offline.
- **37 lessons** in a practice folder, where nothing can break: how a computer works, the terminal, and Claude Code from zero.
- **Your tools beside it:** Git, project scripts, Docker, and the Claude Code you installed, with reviewable changes and undo.
- **Private:** no account, no statistics. AI is off until you turn it on, and never runs anything by itself.

**Guides:** [Getting started](docs/guide/getting-started.md) · [What Lumen can do](docs/guide/features.md) ·
[Writing a lesson](docs/guide/writing-lessons.md) · [Writing a plugin](docs/guide/writing-plugins.md) ·
[Contributing](CONTRIBUTING.md)

> **Status:** not released yet. It has been tried on macOS only. It is written for Windows and Linux
> too, but nobody has used it there yet. Known gaps: [what isn't there yet](docs/guide/features.md#what-isnt-there-yet).

## Prerequisites

All platforms:

- **Rust** via [rustup](https://rustup.rs). The exact toolchain is pinned in `rust-toolchain.toml` and installs
  automatically the first time you run `cargo`.
- **Node.js 20+** and **pnpm** (`corepack enable` or `npm i -g pnpm`).

### macOS

```bash
xcode-select --install
```

### Linux

Debian / Ubuntu:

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

### Windows

1. Install [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) and tick
   **Desktop development with C++**.
2. Install the **WebView2 runtime** (already present on Windows 10 1803+ and Windows 11; otherwise get the
   Evergreen Bootstrapper from Microsoft).
3. Install Rust with `rustup-init.exe` and keep the default **MSVC** toolchain
   (`rustup default stable-msvc`).

## Run

```bash
pnpm install
pnpm tauri dev
```

On the first start, a short tour asks how much help you want.

## Test and lint

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm lint
pnpm test
pnpm e2e       # Playwright over the browser mock; uses the installed Chrome
```

Debug build without an installer:

```bash
pnpm tauri build --debug --no-bundle
```

## Benchmarks

```bash
pnpm perf:ui                                     # the UI against the limits in tests/perf/limits.json
pnpm perf:app target/release/lumen               # a release build against them
node scripts/make-bench-file.mjs 100                                   # 100 MB test file in the temp dir
cargo run --release -p lumen-pty --example cat_bench -- <that file>    # headless PTY throughput
cargo bench -p lumen-pty                                               # batcher throughput (criterion)
VITE_LUMEN_BENCH=1 pnpm tauri build --no-bundle                        # app with the frame-time overlay
```

## AI help

Off until you switch it on in Settings → AI. You see the exact text, with secrets removed as far as Lumen recognises them,
and nothing is sent until you press Send. Answers are put at the prompt, never run.

- **Paste any key:** Google Gemini, OpenAI, Claude, Groq, OpenRouter, Mistral, DeepSeek or xAI. Lumen sees whose it is by how it
  starts, or by the name in a line such as `GROQ_API_KEY=…`. If that isn't certain it asks you; it never tries a key at several
  companies. Keys are kept in the system keychain, one per company. Lumen reads none from the environment.
- **What a company does with your text** differs, and Settings says it. On Google's free tier Google may use it, and people may
  read it.
- **Ollama** is reached on `127.0.0.1` only. Models that run on Ollama's own servers are refused.

## Agent panel (runs Claude Code)

The robot button at the top right opens a panel that runs the `claude` installed on your computer (version 2) in the
folder of the current pane. Lumen never sees your Claude sign-in.

- **You decide.** Edits and commands ask first. A change can be accepted part by part. "Accept edits" can be switched on for
  one session; it covers only files inside the project, and never commands.
- **Undo.** Lumen saves the project before every change. In a Git project the copies are under `refs/lumen/checkpoints/`;
  your branches and staging area aren't touched. Files that Git ignores aren't covered. Outside Git, only files that Claude
  edits are.
- **Trust.** If a project brings its own hooks, servers or rules, Lumen lists them before anything starts.
- **Secrets.** Claude Code reads files and sends them to Anthropic itself, so Lumen can't remove secrets first. "Open its
  rules" offers to block files such as `.env`.
- **Not in SSH panes,** and only with Lumen's shell integration.

`cargo test -p lumen-claude-bridge` drives the installed `claude` against a stand-in service on this computer, without an
account or cost.

## Project panel (Git, scripts, Docker)

The folder button at the top right opens it for the project in the current pane.

- **Git.** Stage files or single parts of them, commit, change the last commit, make and switch branches, and resolve
  conflicts part by part. Changes go through your own `git`, so your hooks, signing and large-file rules apply. Push and pull
  run in the terminal, where you can see them and answer Git's questions. There is no button that throws changes away.
- **Scripts.** What `package.json`, `pyproject.toml` and `Cargo.toml` offer, each with the exact command. A click runs it in
  the terminal.
- **Docker.** Containers and images through your own `docker` command: start, stop, restart, read the log, open a shell.
- **Not in SSH panes,** and only with Lumen's shell integration.

## Command data for autocomplete

`crates/complete/specs.db` (names, flags and descriptions of about 700 commands) is committed, so normal builds need
no download. To rebuild it from the pinned Fig specs (macOS or Linux; they run offline in a sandbox):

```bash
node data/build-specs.mjs
```

`crates/learn/explain.db` (what about 7,600 commands do, with examples) works the same way. It comes from the
[tldr pages](https://github.com/tldr-pages/tldr) (CC BY 4.0, see `NOTICE`):

```bash
node data/build-explain.mjs
```

Results and how they were measured: [`docs/perf.md`](docs/perf.md). Manual test steps per OS:
[`docs/manual-tests.md`](docs/manual-tests.md).

`cargo test` also regenerates the TypeScript IPC bindings in `ui/src/ipc/bindings.ts`. Commit that file when it
changes, because CI fails on stale bindings.

## Layout

```
src-tauri/   Tauri app: entry point, IPC registration (src/ipc), capabilities, config
crates/      Rust core: pty, shell-integration, blocks, storage, complete, learn, ai, claude-bridge, ssh, git,
             diff, tools, plugins
ui/          React UI: src/{terminal,blocks,palette,learn,claude,git,docker,scripts,tools,settings,store,ipc}
shell/       Shell hook scripts
tests/agent/ Stand-in for Anthropic's service, for tests
lessons/     YAML lessons
data/        Error-help and danger rules, and the scripts that build the command data
plugin-sdk/  What plugins can use, and an example
tests/perf/  Speed and size limits
tests/e2e/   End-to-end tests
docs/        Build plan and design notes
```

Project rules, architecture and the decisions log are in [`CLAUDE.md`](CLAUDE.md).

How a release is made: [`docs/releasing.md`](docs/releasing.md).

## Licence
[MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE), as you prefer. Other people's work in Lumen, and its licences, are listed
in [`NOTICE`](NOTICE) and in *Settings → About*.
