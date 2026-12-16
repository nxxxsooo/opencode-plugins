# opencode-langbar

OpenCode’s **Language** sidebar shows two versions of messages you write in a primary session, with one useful correction or a short explanation when needed. The default languages are English and German.

## Install

```sh
opencode plugin add 'github:nxxxsooo/opencode-plugins#main::path:plugins/langbar'
```

To customize it, use an object entry in the `plugins` array in `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "package": "github:nxxxsooo/opencode-plugins#main::path:plugins/langbar",
  "options": { "languages": ["fr", "ja"] }
}
```

- `languages`: two distinct language tags in display order. Defaults to `["en", "de"]`.
- `model`: an optional `provider/model` override. OpenCode chooses its default model when omitted.
- `replyLanguage`: set to `"follow"` to make replies follow the language you type, Chinese or English. Off when omitted.

Use `/plugins` in OpenCode 2.4.4 to see the Server and TUI roles. Notes generate independently of the conversation.

## Read the sidebar

Open a primary session and show its sidebar. **Generating…** appears while a note is being prepared. The sidebar shows the latest note for that session. Bare approvals, commands, pasted material and automated messages are skipped, and the note for an annotation review covers only your comments. Attachment placeholders such as `[Image 1]`, `[Pasted ~12 lines]` and `[SVG: logo.svg]` are removed before the note is generated, and a message that is only attachments gets no note. OpenCode omits the inline language note from its replies.

## Follow the reply language

With `"replyLanguage": "follow"`, each request in a primary session tells the model which language your latest typed message was in, so replies stay in your language when the rest of the context is in another one. Only your own words count:

- A message with Chinese characters is Chinese; three or more English words with none is English. Code, links and quoted strings are ignored.
- A slash command counts by the arguments you typed, never by its template. Templates are read from `commands/` in the OpenCode config directory and `.opencode/commands/` in the project.
- An annotation review counts by your comments, never by the text they quote.
- A message with no language of its own (an approval, a path, a bare command, an automated message) keeps the language of the one before.

Languages other than Chinese and English are not told apart; leave the option off if you write in them.

## Browse history

Click **History (N)**, run `/language`, or press `Ctrl+X` then `H` (the binding follows your OpenCode leader key). Search the latest 500 notes by original text or translation. Press Enter on a row for the full note and Esc to go back to the list.

`~/.local/state/opencode-langbar/history.jsonl` is an append-only file on the OpenCode server. Each line contains `time` (ISO 8601 with a local offset), `sessionID`, `title`, `directory`, `source`, ordered `translations` (`language` and `text`), and `reason` when present. Each note keeps the language tags it was created with. The first run seeds history from existing session notes. Seeded entries have no `source`, and their title and directory are blank. The separate session cache keeps up to 20 notes and expires after 14 days.

If upgrading from the original English/German-only build, run `bun src/migrate-state.ts /absolute/path/to/new-backup` from this package before switching to the new build. The script backs up legacy files and preserves their expiry timestamps.
