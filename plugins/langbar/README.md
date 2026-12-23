# opencode-langbar

OpenCode’s **Language** sidebar shows what you typed in a primary session next to the same message in your other languages, with one correction when what you typed has a real mistake. The default languages are Chinese, English and German. `/speak` adds feedback on how you say something in a recording you pick.

## Install

```sh
opencode plugin add 'github:nxxxsooo/opencode-plugins#main::path:plugins/langbar'
```

To customize it, use an object entry in the `plugins` array in `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "package": "github:nxxxsooo/opencode-plugins#main::path:plugins/langbar",
  "options": { "languages": ["zh", "en", "fr"] }
}
```

- `languages`: two or three distinct language tags in display order. Defaults to `["zh", "en", "de"]`. See **Cards**.
- `model`: an optional `provider/model` override. OpenCode chooses its default model when omitted.
- `improveModel`: the `provider/model` that writes the **Improve** lessons. Defaults to `model`; a stronger model finds more real mistakes.
- `historyModel`: the `provider/model` decision model that picks which notes go into history. Defaults to `opencode-go/jev-1.14`.
- `speechModel`: the `provider/model` that listens to recordings. Defaults to `openai/gpt-6.3-astra`; it must accept audio.
- `minCharacters` (11), `minHistoryCharacters` (16), `minWords` (3): how long a message must be. See **Short messages**. `0` switches a limit off.
- `replyLanguage`: set to `"follow"` to make replies follow the language you type, Chinese or English. Off when omitted.

Use `/plugins` in OpenCode 2.6.7 to see the Server and TUI roles. Notes generate independently of the conversation.

## Desktop app

The same package adds a **Language** panel to the OpenCode desktop app. The first time, the app asks **Enable plugin "Language"?**; its only capability is `server-rpc` (calling langbar's own server methods). Nothing from the panel runs until you click **Enable**. The desktop app runs GUI plugins only from its own local server, not from one you connect to by URL.

Open the side panel and pick **Language** (under **More…** in a narrow window). It is offered in primary sessions only and has four tabs:

- **Latest**: **Generating…**, **Listening…**, errors, and the newest note in full.
- **Improve**: grammar, vocabulary and expression points from one message. See **Improve**.
- **Speak**: choose one recording with **Choose recording…**, drop one from Finder, or enter its path. The panel shows the file name and the model, and nothing is sent until you click **Send**. There is no microphone recording.
- **History**: search, then click a row for the full note. **Improve** there opens that message in the Improve tab.

`/speak` opens the **Speak** tab and `/language` opens **History**.

The panel sends the server a path, not the file, so the format and size rules below apply unchanged. For a session on a server on another computer, the picker and drop area are hidden and you enter a path on that server.

## Read the sidebar

Open a primary session and show its sidebar. **Generating…** appears while a note is being prepared. The sidebar shows the latest note for that session. Bare approvals, commands, pasted material and automated messages are skipped, and the note for an annotation review covers only your comments. Attachment placeholders such as `[Image 1]`, `[Pasted ~12 lines]` and `[SVG: logo.svg]` are removed before the note is generated, and a message that is only attachments gets no note. OpenCode omits the inline language note from its replies.

## Cards

A note starts with **ORG**, your message as typed (attachment placeholders removed), followed by the configured languages it is not written in, in configured order:

| You type | Cards |
| --- | --- |
| Chinese | ORG, EN, DE |
| English | ORG, CN, DE |
| German | ORG, CN, EN |
| any other language | ORG, CN, EN (the first two configured) |

The note model names the message’s main language, so Chinese with English terms mixed in counts as Chinese. With two languages, a message written in one of them gets ORG and the other one only: with `["en", "de"]`, Chinese gives ORG, EN, DE and English gives ORG, DE.

When a message in one of your languages has a real mistake, the ORG card also shows the corrected sentence and a short reason. A long original starts folded. CN, EN and DE each keep one colour. Notes saved before this have their English and German cards as they were, with ORG when the message was stored.

## Improve

The desktop panel’s **Improve** tab studies the English of one message: what you typed if it was English, otherwise the English version and what a Chinese speaker would likely get wrong saying it. It shows the newest typed message of the session, or an older one opened from History, with up to 2 grammar patterns, 4 words or collocations and 2 better expressions, explained in Simplified Chinese. A part with nothing worth saying is left out. The TUI has no analysis.

A Chinese message of 26 characters or more also gets a **CN** card at the top: the same message said more clearly, to practise putting things well. It adds nothing you did not say and keeps your questions and doubts. It is only for you to read; the conversation always receives your message exactly as typed. It comes from the same model call, and is left out when the message is already clear.

Nothing is generated until the tab is on screen. The message goes to `improveModel` once; the result, including “nothing worth adding”, is stored in `~/.local/state/opencode-langbar/analyses.jsonl` (`sessionID`, `time`, `analysis`, mode 0600) and reused. Failures are not stored; use **Retry**. The message is read from the server’s own session notes or history, so a note that has expired from the session cache and was left out of history can no longer be analysed.

## Speaking feedback

In an open session, run `/speak` (also **Speaking feedback on a recording** in the command palette), type or drag in the path of one recording, and press Enter. The dialog shows the file name and the model before you do; Enter is your consent to send that file. Nothing is recorded, watched or sent on its own.

- Formats: WAV, MP3, M4A and Ogg. WebM is refused because OpenCode 2.6.7 treats it as video. For an MP4-branded `.m4a`, the brand in the sent copy is set to `M4A ` for the same reason; your file is not changed. Up to 20 minutes and 50 MiB after base64 encoding, about 37 MiB on disk. Length is checked up front for WAV only; for other formats an overlong recording is reported by the model.
- The path may be absolute or start with `~`, quoted or backslash-escaped. It is read on the OpenCode server machine.

The sidebar shows **Listening…**, then the note: an overall comment, one strength, up to 3 pausing or stress points, up to 5 pronunciation items and a practice sentence with `/` marking pauses. It gives no score. A newer language note takes its place in the sidebar; the speaking note stays in history.

**What is sent where.** The whole audio file and a fixed feedback prompt go to `speechModel` through your OpenCode provider. The file name, its path, your conversation, agent instructions and tools are not sent. OpenCode only accepts files in a Session call, so langbar creates a child Session of the current one for the request and removes it when the request succeeds, fails or the plugin unloads.

## Follow the reply language

With `"replyLanguage": "follow"`, each request in a primary session tells the model which language your latest typed message was in, so replies stay in your language when the rest of the context is in another one. Only your own words count:

- A message with Chinese characters is Chinese; three or more English words with none is English. Code, links and quoted strings are ignored.
- A slash command counts by the arguments you typed, never by its template. Templates are read from `commands/` in the OpenCode config directory and `.opencode/commands/` in the project.
- An annotation review counts by your comments, never by the text they quote.
- A message with no language of its own (an approval, a path, a bare command, an automated message) keeps the language of the one before.

Languages other than Chinese and English are not told apart; leave the option off if you write in them.

## Short messages

Short messages are skipped by counting, without calling a model. A Chinese character, an English word and a number each count as 1, and Chinese with English terms mixed in counts as Chinese.

| Message | Note | History check |
| --- | --- | --- |
| Chinese, under `minCharacters` | no | no |
| Chinese, under `minHistoryCharacters` | yes | no, not saved |
| English or another Latin-script language, under `minWords` | no | no |
| anything longer | yes | yes |

After a skipped message, **Latest** and **Improve** stay on the previous note. The reply language still follows short messages.

## Browse history

History keeps what is worth rereading. A message left out of history still gets its note in the sidebar, unless it is too short (see **Short messages**). After the note is shown, `historyModel` checks the message and its translation, and the note is saved when the message explains a view or a problem with its reasons, would be hard to put into English, has an expression worth learning, or is written in English with a real mistake. Short commands, simple questions, status remarks and lists are left out. Speaking notes are always saved, and so is any note the check could not judge. The message text goes to `historyModel` through your OpenCode provider.

To apply the same check to an existing history, run this from the package while OpenCode is running:

```sh
bun src/filter-history.ts /absolute/path/to/new-directory          # dry run: writes kept.jsonl and dropped.jsonl
bun src/filter-history.ts /absolute/path/to/other-directory --apply # backs up history.jsonl there, then replaces it
```

Notes added while it runs are kept. `--model provider/model`, `--concurrency 8` and `--history /path/to/history.jsonl` are optional.

Click **History (N)**, run `/language`, or press `Ctrl+X` then `H` (the binding follows your OpenCode leader key). Search the latest 500 notes by original text, translation or speaking feedback. Each row shows the message as typed. Speaking entries are marked **♪ Speaking**. Press Enter on a row for the full note and Esc to go back to the list.

`~/.local/state/opencode-langbar/history.jsonl` is an append-only file on the OpenCode server. Each line contains `time` (ISO 8601 with a local offset), `sessionID`, `title`, `directory`, `source`, ordered `translations` (`language` and `text`), and `reason` when present. Each note keeps the language tags it was created with. Speaking lines have `"kind": "speech"` and, instead of `source`, `translations` and `reason`: `file` (the file name only, never the path or audio), `overall`, `strength`, `pausing` (`at`, `phrase`, `heard`, `aim`), `pronunciation` (the same plus `word`) and `practice`. The first run seeds history from existing session notes. Seeded entries have no `source`, and their title and directory are blank. The separate session cache keeps up to 20 notes and expires after 14 days.

If upgrading from the original English/German-only build, run `bun src/migrate-state.ts /absolute/path/to/new-backup` from this package before switching to the new build. The script backs up legacy files and preserves their expiry timestamps.
