# opencode-files

OpenCode TUI plugin for managing the files AI sessions leave behind on macOS. It lists files that recent sessions in the current project created or changed, newest first with folder and time.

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
| `alt+y` | Copy the file itself |
| `ctrl+s` | File it: ask the current session to organize the file (inside a session only) |

Search matches the full path and the session title. Space is reserved for Quick Look, so search one word at a time.

## Install

```sh
opencode plugin add 'github:nxxxsooo/opencode-plugins#main::path:plugins/files'
```

This TUI plugin loads from `~/.config/opencode/cli.json`. To set options, use an object in its `plugins` array:

```json
{
  "plugins": [
    {
      "package": "github:nxxxsooo/opencode-plugins#main::path:plugins/files",
      "options": { "sessions": 30, "days": 14, "filingInstruction": "Move `{path}` into the project archive." }
    }
  ]
}
```

- `sessions`: maximum recent sessions scanned. Default: `30`.
- `days`: how far back to look. Default: `14`.
- `filingInstruction`: text sent by **File it**, with `{path}` replaced by the selected path. If the template has no `{path}`, the path is appended. The default asks the session to file it in the appropriate project directory, update references, and report where it went.

Files are scoped to the current project or directory.

## Develop

```sh
bun install
bun test
bun run typecheck
```
