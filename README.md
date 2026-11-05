# opencode-files

OpenCode TUI plugin for managing the files AI sessions leave behind. It lists every file that recent sessions in the current project created or changed, newest first with folder and time, and lets you act on one without hunting for its path.

Sources, per assistant message:

- OpenCode's snapshot of changed files, which covers writes made through shell commands too.
- Paths from `write`, `edit`, patch and image-generation tool calls, which also catch files written outside the project (marked `↗`).

Files that no longer exist are hidden.

## Use

Open with `/files`, `<leader>f` (`ctrl+x f`), or **AI files** in the command palette.

| Key | Action |
|---|---|
| `enter` | Open in the default app |
| `ctrl+o` | Reveal in Finder (share, compress, AirDrop from there) |
| `space` | Quick Look |
| `ctrl+y` | Copy path |
| `alt+y` | Copy the file itself, for pasting into Lark or WeChat |
| `ctrl+s` | File it: ask the current session to move it to its proper home per `mj-files` (inside a session only) |

Search matches the full path and the session title. Space is reserved for Quick Look, so search one word at a time.

## Install

TUI-only, so it loads from `~/.config/opencode/cli.json`:

```json
{
  "plugins": [
    { "package": "/Users/mingjian/Documents/sync/Tuning/opencode-files", "options": { "sessions": 30, "days": 14 } }
  ]
}
```

`sessions` caps how many recent sessions are scanned; `days` drops sessions not updated within that window. Scope is the current session's project (the git repo, or the directory when there is none).

## Develop

```sh
bun install
bun test
bun run typecheck
```
