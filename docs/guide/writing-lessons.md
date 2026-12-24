# Writing a lesson

A lesson is one YAML file. No code is needed. Ideas and corrections are welcome too: open an issue with *Lesson idea*.

```yaml
id: copying
title: Copy a file
about: Make a second copy and look inside it.
minutes: 2
shells: [posix, fish]
setup:
  - { file: letter.txt, text: "Dear reader,\nhello.\n" }
steps:
  - title: Copy it
    text: "`cp` copies. First comes what to copy, then the new name."
    task: "Copy `letter.txt` to `backup.txt`."
    hint: "`cp`, the old name, then the new name."
    solution: cp letter.txt backup.txt
    check: { files: [letter.txt, backup.txt] }
    after: It printed nothing. In a terminal, silence means that it worked.
  - title: Look inside
    text: "`cat` prints what is in a file."
    task: "Print `backup.txt`."
    hint: "`cat`, then the name."
    solution: cat backup.txt
    check: { output: ["Dear reader"] }
```

## The lesson
| Field | Meaning |
|---|---|
| `id` | Small letters, digits and hyphens. Progress is stored under it, so don't change it later |
| `title`, `about`, `minutes` | Shown in the list |
| `shells` | Where the commands work: `posix` (bash and zsh), `fish`, `powershell` |
| `course` | `claude` or `computer`. Leave it out for *The terminal*, the course for commands |
| `windows` | `false` if it can't work on Windows (default `true`) |
| `setup` | What is in the practice folder at the start: `{ folder: name }` or `{ file: name, text: … }` |
| `steps` | In order. `after` may be left out, everything else is needed |

## Checks
A step is done when the command succeeded and everything in its `check` is true. Check the **result**, not the wording, so
that any right answer counts.

| Check | True when |
|---|---|
| `files`, `folders` | They exist |
| `missing` | They don't |
| `text: { file: a.txt, has: pattern }` | The file holds it |
| `output`, `without` | The command printed it, or didn't |
| `folder` | The shell is in this folder now (`.` is the practice folder) |
| `mode: { file: a.sh, all: "100", none: "022" }` | These permission bits are all set, and these all off |
| `fails: true` | The command must fail instead |
| `links: [name]` | They are symbolic links |
| `typed: pattern` | This was typed. Only for what lasts in the shell and shows nowhere else, such as a variable |
| `soon: true` | Not a check: Lumen looks again for half a second, because a program in the background needs a moment |

`output`, `without`, `has` and `typed` are regular expressions. In YAML, put them in quotes.

## Other kinds of steps
Lumen's own course for beginners also has steps to read, questions, practice in the Agent panel with prepared answers, and
steps that look at the computer. `lessons/computer.yaml`, `page.yaml` and `real.yaml` show them, and `crates/learn/src/lessons.rs`
describes them. Plugins can't use them yet.

## Good lessons
- One new thing per step, and one short sentence for it. Words in backticks are shown as code.
- Say why, not only how. Tell people when silence is normal.
- No word before it is explained. `lessons/words.yaml` holds the words a beginner may not know. The step that explains one
  names it in `words: [word]`, once per course, and a test finds words that come too early. Learners can click them.
- Explain wrong answers instead of only marking them.
- Everything happens inside the practice folder. Never ask for `sudo`, the internet, or someone's own files.

## Trying it and handing it in
Put the file into `lessons/` and add it to `SOURCES` in `crates/learn/src/lessons.rs`. `cargo test -p lumen-learn` runs every
`solution` in real shells and checks each step. One shell goes through the whole lesson, so variables and programs in the
background last. If `task` says Ctrl+C, the test presses it. Then see it with `pnpm tauri dev`.

A lesson can also come in a [plugin](writing-plugins.md). There, practice files can't have names that start with a dot.
