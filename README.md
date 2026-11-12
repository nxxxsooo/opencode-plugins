# continue

A server-only OpenCode V2 plugin (`continue`) that asks the model to close real loose ends using the client's native question tool, including free-form answers. Authorized work should proceed directly; finished conversations need no confirmation.

Load manually through `opencode.jsonc` (this repository does not enable itself):

```jsonc
{
  "plugins": [{
    "package": "/absolute/path/to/opencode-continue",
    "options": { "model": "provider/id", "maxNudges": 1, "questionTool": "question", "inject": true }
  }]
}
```

Options are validated at setup:

- `model`: optional `provider/id`; omit to disable the backstop, retaining injection.
- `maxNudges`: non-negative integer, default `1`, per real user prompt.
- `questionTool`: non-empty string, default `question`.
- `inject`: boolean, default `true`.

The context hook adds a rule only when the question tool is available and `session.get().parentID` is absent. A successful execution without a question call is checked by a cheap Chinese/English regex; only a hit calls the configured model. Only an exact `YES` sends a synthetic nudge with `delivery: "steer", resume: true`, bypassing user prompt hooks. Errors never trigger retries. Question-tool errors brake nudges until the next user prompt. All state is in memory and lost on reload.

Limits: instructions cannot guarantee model compliance; regexes can miss loose ends, and confirmation can misclassify them. The installed API exposes only `completed`/`error` tool outcomes: cancellation/dismissal is braked when surfaced as `error`; successful custom-tool dismissal payloads have no standard shape. Runtime dismissal, parent-session detection, and synthetic resume still need live-session verification. No TUI component or storage is used.

Backstop events are scoped to sessions observed by this instance's location-scoped user prompt hook; server-wide events cannot enroll other sessions.
Sessions started before the plugin loaded become eligible for the backstop from their next user message.

Development: `bun install`, `bun test`, `bunx tsc --noEmit`.

API baseline: `@opencode-ai/plugin` 0.0.0-beta-19271, matching toodo's installed version and manifest range. Keep `bun.lock`: an unlocked install of the caret range resolves an unrelated `windows-fix` prerelease. Installed types use `define` from `@opencode-ai/plugin/promise/plugin`, not the docs' `Plugin.define` from `@opencode/plugin`. They lack `experimental.generate.decisions`, so this plugin uses `generate.text`. The context hook has no request-kind field; it is the agent-loop hook, distinct from auxiliary requests. Event payloads expose `data.sessionID`, and step-ended also exposes `data.assistantMessageID` and `data.finish`.
