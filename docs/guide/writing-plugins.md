# Writing a plugin

A plugin is a folder with a `lumen-plugin.json`. It can add commands to the palette, one panel, themes and lessons.
[`plugin-sdk/example`](../../plugin-sdk/example) has one of each: copy it and change it.

```json
{
  "id": "word-count",
  "name": "Word count",
  "version": "1.0.0",
  "about": "Counts the words the last command printed.",
  "main": "main.js",
  "commands": [{ "id": "count", "title": "Count the words of the last output" }],
  "permissions": ["pty.read"]
}
```

```js
lumen.onCommand('count', async () => {
  const last = await lumen.lastCommand();
  const words = last?.output.match(/\S+/g) ?? [];
  await lumen.notify(`${words.length} words`);
});
```

To try it: *Settings → Plugins*, type the folder's path, *Look*, *Install*. Lumen copies the folder, so install it again
after a change.

## The manifest
| Field | Meaning |
|---|---|
| `id` | Small letters, digits and hyphens |
| `name`, `version`, `about` | Shown to people; the version is `1.2.3` |
| `main` | The script that answers `commands` |
| `commands` | `id` for your code, `title` for people |
| `panel` | `{ "title": …, "page": "panel.html" }` |
| `themes`, `lessons` | Files in the folder. For lessons see [Writing a lesson](writing-lessons.md) |
| `permissions` | `pty.read` and `pty.write`, see below |
| `network` | Servers it may talk to, such as `"api.example.com"`; always `https` |

A plugin can have 300 files and 5 MB. A field Lumen doesn't know is an error, so that typing mistakes show.

## What your code can do
Everything is in `lumen`, described in [`index.d.ts`](../../plugin-sdk/index.d.ts).

| Call | Permission |
|---|---|
| `onCommand(id, handler)`, `notify(text)`, `openPanel()`, `onTheme(watcher)` | none |
| `lastCommand()`: the last command and what it printed | `pty.read` |
| `insert(text)`: puts one line at the prompt | `pty.write` |

- **Nothing can run a command.** `insert` leaves the line for the person to read and to press Enter.
- `lastCommand` works only in local terminals, and only while one of your commands runs or your panel is open.
- People see permissions and servers before installing. If an update asks for more, they are asked again.

## The sandbox
- `main` runs in a thread of its own and has no page: no `document`. A panel is an HTML page with its own scripts.
- Neither can reach Lumen's page, other plugins, files, programs, or servers that aren't in `network`. There is no storage.
- Scripts must be files. Scripts written inside the HTML don't run, and neither does `eval`.
- **A command may take one minute.** After that the plugin is stopped until it is switched on again.
- **Keep a panel quick.** It shares its thread with Lumen's window. If the window freezes while your panel is open, Lumen
  switches the plugin off.
- A panel is asleep until it is clicked, and gets the keyboard only then. A panel that keeps trying to take it is stopped.
- In a panel, the colours are there as `--lumen-background`, `--lumen-text`, `--lumen-accent` and so on, and follow the
  theme.
- **On Windows, plugins with code don't run yet.** Themes and lessons do.

## Themes
A JSON file like [`dusk.json`](../../plugin-sdk/example/dusk.json): `id`, `name`, `kind` (`dark` or `light`), `accent`, and
the `terminal` colours under their xterm.js names. `background` and `foreground` are needed. Colours are `#rrggbb`.

## Sharing it
There is no plugin store yet, and nothing checks plugins but their readers. Share the folder, for example as a Git
repository, and say what it does with what it reads.
