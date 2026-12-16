# opencode-continue

A server-only OpenCode V2 plugin (`continue`) that asks the model to pose blocking user decisions through the client's native question tool, including free-form answers. Most turns end without a question: optional offers and next steps are omitted, authorized work proceeds directly, and finished work needs no confirmation.

```sh
opencode plugin add 'github:nxxxsooo/opencode-plugins#main::path:plugins/continue'
```

Set options in the `plugins` array in `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": [{
    "package": "github:nxxxsooo/opencode-plugins#main::path:plugins/continue",
    "options": { "model": "provider/id", "maxNudges": 1, "questionTool": "question", "inject": true }
  }]
}
```

Options are validated at setup:

- `model`: optional decision model `provider/id` (for example `opencode-go/jev-1.14`); omit to disable the backstop, retaining injection.
- `maxNudges`: non-negative integer, default `1`, per real user prompt.
- `questionTool`: non-empty string, default `question`.
- `inject`: boolean, default `true`.

The context hook adds a rule only when the question tool is available and `session.get().parentID` is absent. A successful execution without a question call is checked by a cheap Chinese/English regex; only a hit asks the configured decision model one `blocked` predicate through `generate.decisions`. Only a probability of at least 0.8 sends a synthetic nudge with `delivery: "steer", resume: true`, bypassing user prompt hooks. Errors never trigger retries. Question-tool errors brake nudges until the next user prompt. All state is in memory and lost on reload.

Use it in a primary session with the native question tool. The backstop starts tracking a session on its next user message. State stays in memory.

Development: `bun install`, `bun test`, `bun run typecheck`.
