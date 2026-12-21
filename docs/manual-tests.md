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
