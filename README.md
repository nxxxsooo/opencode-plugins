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

Open a primary session and show its sidebar. **Generating…** appears while the note is being prepared. The latest note is shown first, followed by up to two older notes in muted text. Bare approvals, commands, pasted material and automated messages are skipped. OpenCode replies leave the inline EN/DE note out.

Notes stay on the OpenCode server under `~/.local/state/opencode-langbar/`. Each session keeps its latest 20 notes; notes for sessions with no new note in 14 days expire.
