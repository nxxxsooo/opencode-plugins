# Go gateway routing

Scope update: user explicitly requested restoring official direct access for
Gemini after the Go-group incompatibility was confirmed. Explicitly pin its native
endpoint and preserve original authentication; all other supported protocols
continue through the gateway.

- [x] Inspect live catalog, plugin API and current authentication hooks.
- [x] Reproduce protocol routing leaks in tests.
- [x] Route model defaults and HTTP/WS requests through the configured gateway; fail closed on unknown protocols.
- [x] Run the complete test suite and typecheck.
- [x] Sync the installed plugin and verify the live catalog and representative requests where supported.

Verification: literal Gemini/Anthropic/OpenAI/WS paths, preserved bodies/query/cancellation, credential stripping, invalid gateway rejection, unknown endpoint rejection, refreshed models and non-Go isolation. Backend acceptance is separate from client routing coverage.

## Verified final state — 2026-10-14

- Live catalog: 30 Go models use Sub2API `/v1`; Argon uses
  `https://opencode.ai/inference/go/google/v1beta`.
- Argon direct `session.generate` returned `OK` after the exception was installed.
  DeepSeek Chat and Qwen Anthropic gateway calls also returned `OK` in this session.
- `npm test`: 16 passed. `npm run typecheck`: passed. Coverage includes preserving
  Gemini's original request and Console credentials, refreshed model policy,
  gateway authentication, endpoint rejection, payloads and cancellation.
- Gemini gateway routing was tested and deliberately superseded: Sub2API rejected
  the Go key with `API key group platform is not gemini`. Native Gemini gateway
  support is deferred; do not re-enable it based only on client-side route tests.
- WebSocket routing is unit-tested; live WS generation remains unverified.

## Missing native catalog regression — 2026-10-14

- A Go-only installation inherited the provider-wide gateway URL for Gemini.
  The HTTP exception already recognized the official Google route, but could not
  match that inherited URL, producing `Unsupported Go endpoint`.
- `protocolBase()` now explicitly pins Go Google models to the native endpoint.
  No host-specific paths or credentials are required by the fix.
- Regression coverage includes both missing and inherited model URLs, catalog
  refresh, native request/auth preservation, and unchanged non-Go provider URLs.
- The expanded repository suite failed three cases before the source fix.
  After the fix, `npm test` passed all 18 tests and `npm run typecheck` passed.
- The target Windows installation was already patched separately: its five
  focused tests passed, the live Gemini URL was restored, and the other 30 Go
  models remained on the gateway. No live Gemini inference was performed there.

## Gateway Argon via Sub2API — 2026-10-16

Goal: route Go Argon (`gemini-4-argon-contributor`) through Sub2API instead of
the official-endpoint exception. User direction: the Go group itself must serve
it; a composite group with Antigravity accounts was explicitly rejected.

- Service-side finding (verified against v0.2.17 and main): Sub2API cannot serve
  Gemini from `opencode_go` accounts. The standard endpoints reject `gemini-*`
  models ("gemini models require Google SDK endpoint"), the `/v1beta` gate only
  accepts platform `gemini` groups or composite groups that route to
  `antigravity`, and the platform has no Google upstream protocol. The release's
  "Gemini 4 Argon" support covers Antigravity / Gemini API / Gemini CLI
  accounts; "Gemini 兼容入口思考档位" is the reverse direction (gemini-platform
  groups called through chat/messages). Serving Go Argon through the gateway
  needs an upstream Sub2API feature for the OpenCode Google SDK endpoint.
- An interim composite path (a test group combining a Go account and Antigravity accounts, route
  `gemini-4-argon` → antigravity, argon entries in the account mappings, test
  key) was built and verified to reach the Antigravity upstream, then fully
  reverted at the user's direction (group, route, memberships, mappings and key
  deleted; verified clean).
- Antigravity Argon status observed while testing: v0.2.17 already sends
  `antigravity/hub/2.23.0` (issue #8062's fix); both accounts' upstream catalog
  still reports `gemini-4-argon-disabled` and direct calls 404. Open upstream
  issues #8144 / #8146 report the same; a commenter attributes it to non-paid
  Pro. Not pursued further.
- Plugin: `geminiViaGateway` / `OPENCODE_GO_GEMINI_GATEWAY=1` remains as the
  client half — default off, so behavior is unchanged. Flip it (plus a key that
  can serve Gemini) if the gateway ever serves Gemini on the Go group.

## Recovery

Start with `README.md`, then `src/index.ts` and `test/auth.test.mjs`.
The active local install is
`~/.config/opencode/plugins/opencode-sub2api/index.ts` (renamed 2026-10-16; was
`go-sub2api-auth`). Since the 2026-10-16 review it is a verbatim copy of
`src/index.ts`; sync explicitly after each change. `index.ts.pre-routing.bak`
beside the install is the original auth-only plugin, not the final
Gemini-exception version.

This project directory has no `.git` metadata; changes are saved on disk only,
with no commit, push or npm publication performed.

## Merge with the official-endpoint guard, rename — 2026-10-16

User direction: merge the separate `provider-endpoint-guard` plugin into this
one and rename the merged plugin to `opencode-sub2api`.

- Guard scope: `openai` / `anthropic` requests that fall back to the official
  endpoints (`api.openai.com`, `api.anthropic.com`) during reload races are
  rewritten to each provider's configured `baseURL` via `http.request` and
  `experimental.ws.handshake` hooks before they leave the client; requests on
  configured hosts pass through untouched.
- Event log: `~/.local/state/opencode-sub2api/events.log` (redirects and
  failures only; `OPENCODE_SUB2API_LOG_FILE` overrides the path).
- Installed copy renamed to `~/.config/opencode/plugins/opencode-sub2api/`;
  previous runtime dirs archived under
  `~/.local/share/opencode/archives/plugin-merge-20261016/`.
- Package renamed to `opencode-sub2api` (1.1.0). The GitHub repository does not
  exist; nothing is published to npm.
- Verification: `npm test` 29/29 (tsc build + node:test; 7 new guard cases),
  live smoke on the merged install: `opencode-go/deepseek-v4.1-flash`,
  `openai/gpt-6.1-sol-ultrafast`, `anthropic/claude-sonnet-5` all returned `OK`.

## Review fixes — 2026-10-16

- Go routing reuses the last valid gateway (and `geminiViaGateway` value) when
  the provider lookup throws or returns a missing/official URL during a reload
  race. With no previous success it still fails closed.
- Guard caches only non-official `baseURL` values, so a racing lookup that
  returns `api.openai.com` / `api.anthropic.com` can't disable the redirect.
- The "no gateway baseURL known" log fires once per episode instead of per
  request; the self-redirect log line is gone.
- Default mode rejects a stale gateway Gemini URL before attaching the Go key
  (previously it was sent to the gateway and failed with `platform is not
  gemini`). No official fallback: that could send the Go key to opencode.ai.
- Decision (user): redirected openai/anthropic requests keep their headers.
  The gateway is the only credential holder; no official keys are in use.
- Verification: `npm test` 33/33, typecheck clean; installed copy synced.
- Startup-race gap (seen in events.log 08:04–08:14: "baseURL unknown" before
  any lookup succeeded): the plugin now primes each provider lookup at setup
  and, when no lookup has succeeded yet, falls back to `baseURL` in the global
  `opencode.jsonc` (string-aware JSONC parsing; V1 `provider.<id>.options` and
  V2 `providers.<id>.settings`). Official hosts in the file are ignored. Same
  fallback for opencode-go. Tests isolate `OPENCODE_CONFIG_DIR`. `npm test`
  37/37; against the real config with every lookup failing, openai and Go
  resolved to Sub2API and anthropic to its configured LAN proxy.
- Still open (minor): custom `OPENCODE_SUB2API_LOG_FILE` directory isn't
  created; `opencode.ai.` trailing-dot bypass of the gateway check;
  `@opencode/plugin` should be a peer dependency; `dist/` not ignored.

## Workspace organization — 2026-10-22

- The maintained home remains `GitHub/opencode-sub2api`, with its native
  `src/`, `test/`, `dist/` and package files. The former
  `opencode-go-sub2api-auth` name is historical, not a second source checkout.
- README now identifies this directory as local-only source and links the
  implementation, tests and this log. Unavailable release badges and npm
  installation instructions were removed.
- Source and installed `index.ts` were verified byte-identical. No source,
  runtime configuration, Git initialization or publication changed in this
  organization pass.
