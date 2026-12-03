# opencode-langbar

OpenCode’s **Language** sidebar shows a short English and German note for messages you write in a primary session. It gives you an idiomatic English version or one useful correction, an equivalent German sentence, and a short explanation when needed.

## Install

Run `bun install` in this directory. Add this entry to the `plugins` array in `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "package": "/Users/mingjian/Documents/sync/Tuning/opencode-langbar",
  "options": { "model": "openai/gpt-6.2-sol-ultrafast" }
}
```

Use `/plugins` in OpenCode 2.4.4 to see the Server and TUI roles. The model runs separately from the conversation, so you can keep working while the note is generated.

## Read the sidebar

Open a primary session and show its sidebar. **Generating…** appears while a note is being prepared. The sidebar shows the latest note for that session. Bare approvals, commands, pasted material and automated messages are skipped. Attachment placeholders such as `[Image 1]`, `[Pasted ~12 lines]` and `[SVG: logo.svg]` are removed before the note is generated, and a message that is only attachments gets no note. OpenCode replies leave the inline EN/DE note out.

## Browse history

Click **History (N)**, run `/language`, or press `Ctrl+X` then `H` (the binding follows your OpenCode leader key). Search the latest 500 notes by original text, English or German. Press Enter on a row for the full note and Esc to go back to the list.

`~/.local/state/opencode-langbar/history.jsonl` is an append-only file on the OpenCode server. Each line contains `time` (ISO 8601 with a local offset), `sessionID`, `title`, `directory`, `source`, `en`, `de`, and `reason` when present. The first run seeds it from the existing session notes. Seeded entries have no `source`, and their title and directory are blank. The history file stays intact when the separate session cache drops notes beyond its 20-note or 14-day limit.
