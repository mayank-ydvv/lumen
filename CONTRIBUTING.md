# Contributing to Lumen

Thank you for helping! You don't have to write Rust. These need no knowledge of the code:

| | Where |
|---|---|
| **Lessons** | one YAML file: [Writing a lesson](docs/guide/writing-lessons.md) |
| **Help for errors** | `data/errors.yaml`: what a message means and how to fix it. Each rule has examples, which are its tests |
| **Danger warnings** | `data/danger-rules.yaml`: each rule needs examples that must warn and some that must not |
| **Themes** | a [plugin](docs/guide/writing-plugins.md#themes) |
| **Wording** | anything in Lumen that is hard to understand is a bug |

Good first steps are labelled [`good first issue`](../../labels/good%20first%20issue).

## Before you start on something big
Open an issue first, so that nobody works in vain. [`CLAUDE.md`](CLAUDE.md) holds the principles, the architecture and why
things are the way they are. The ones that decide most questions:

- The real shell always runs underneath.
- Explain, don't block. Nothing that AI writes ever runs by itself.
- Nothing leaves the computer unless the person asks for it.
- A feature that breaks a speed budget is redesigned or left out.

## Setting up
[README: Build it yourself](README.md#build-it-yourself), step 1, then `pnpm install` and `pnpm tauri dev`. For work on the look alone, the UI
runs in a browser without Rust: `VITE_LUMEN_MOCK_CORE=1 pnpm --filter @lumen/ui exec vite --port 1421`.

## Before a pull request
```bash
cargo fmt --all
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm lint
pnpm test
pnpm e2e
```

- A new behaviour comes with a test, and so does a fixed bug.
- One change per pull request, with a [conventional](https://www.conventionalcommits.org) title: `feat:`, `fix:`, `docs:` …
- Ask in the issue before adding a library: why it's needed, its size, and whether it's looked after.
- If you change what the UI and the core say to each other, commit the regenerated `ui/src/ipc/bindings.ts`.
- Say what you tested it on. Windows and Linux testers are especially welcome.
- AI tools are fine. You are the author: understand and test what you hand in.

## Licence
Lumen is under the [MIT](LICENSE-MIT) or the [Apache 2.0](LICENSE-APACHE) licence, whichever a user prefers. By contributing
you agree that your work is offered under both.

Please be kind: the [code of conduct](CODE_OF_CONDUCT.md) applies everywhere in the project. Found a security problem? Don't
open an issue; see [SECURITY.md](SECURITY.md).
