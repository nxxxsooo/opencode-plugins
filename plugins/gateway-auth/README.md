# opencode-gateway-auth

[Source](src/index.ts) · [Tests](test/auth.test.mjs) · [MIT license](LICENSE)

Not published to npm. The plugin id, log directory and environment variable
keep the former `opencode-sub2api` name. See the [implementation log](PLAN.md)
for decisions and history.

A focused [OpenCode](https://opencode.ai) plugin that keeps the built-in
`opencode-go` provider working when its requests are routed through a
third-party gateway (such as Sub2API) while Console login is connected, and
keeps the built-in `openai`/`anthropic` providers from falling back to their
official endpoints.

For `opencode-go` it binds the provider to the Go integration, pins
OpenAI/Anthropic model endpoints and outgoing requests to the configured
gateway and uses the Go integration credential. Go Google (Gemini) models are
not supported through the gateway. For `openai`/`anthropic` it only redirects
requests that would otherwise reach `api.openai.com` / `api.anthropic.com` (see
"Official-endpoint guard" below).

## Why

Signing in to OpenCode Console makes its dynamic catalog rebind the built-in
`opencode-go` provider to the Console integration. If `opencode-go`'s `baseURL`
is overridden to a third-party gateway, requests then carry the Console token
to a server that does not accept it:

```text
Error: Invalid API key
```

Rotating keys does not help, because the wrong credential is being sent, not an
expired one. Disconnecting Console works, but costs Console MCP and free-model
access.

Model-level endpoints from the dynamic catalog can also override the provider's
gateway URL. Gemini and Anthropic models may otherwise continue to call
`opencode.ai` even when other Go models already use your gateway.

## What It Changes

- Binds the `opencode-go` provider to the Go integration, so requests made
  outside a session (plugin `generate.text`, decisions) use the Go key too.
- Applies a model transform to Go OpenAI/Anthropic models, including refreshed/new
  models, selecting `/v1` by adapter. Go Google models get no gateway endpoint.
- Registers an `http.request` hook scoped to `providerID: "opencode-go"` that
  enforces the gateway destination and
  replaces the outgoing `Authorization` header with the active `opencode-go`
  integration key and strips Console-only headers (`x-opencode-org-id`,
  `x-org-id`).
- Registers an `experimental.ws.handshake` hook with the same destination and
  credential enforcement for Responses WebSocket transport.
- Fails closed with a guidance error when no `opencode-go` key connection
  exists, instead of sending Console auth to the gateway. HTTP requests get an
  error response; WebSocket handshakes throw.
- Reuses the last valid gateway when a provider lookup races a reload, instead
  of failing Go requests intermittently.

Request bodies and model IDs are preserved. Query parameters survive, while
query credentials and alternate authentication headers are removed. HTTP
redirects on gateway requests are rejected. Unsupported endpoints, including
Gemini ones, fail before sending a request; there is no direct-to-official
fallback.

### Gateway compatibility

The gateway URL is read from the **provider**, never the model. Configure an
HTTP(S) gateway origin or path prefix, optionally ending in `/v1`. Official
`opencode.ai` endpoints and URLs containing credentials, queries or fragments
are rejected. No model allowlist is needed.

| Protocol | Gateway endpoint |
| --- | --- |
| OpenAI Chat | `/v1/chat/completions` |
| OpenAI Responses (HTTP/WS) | `/v1/responses` |
| Anthropic | `/v1/messages`, `/v1/messages/count_tokens` |

Routing coverage does not add backend protocol support. The gateway must accept
the selected protocol for the API key's group.

## Official-endpoint guard (openai / anthropic)

On v2.0.30 the server occasionally resolves a session request without the
configured provider overlay — observed during location/skill reload storms.
Built-in providers then fall back to their official hosts (`api.openai.com`,
`api.anthropic.com`) and fail auth with the locally configured gateway or proxy
credential. The plugin registers `http.request` and
`experimental.ws.handshake` hooks for `openai` and `anthropic` that rewrite any
official-host request to the provider's configured `baseURL` before it is
sent, so the request never reaches the official endpoint. Requests already on
the configured host pass through untouched; the added `http.request` hooks
also keep these providers on HTTP. Redirects and failures are appended to
`~/.local/state/opencode-sub2api/events.log` (override with
`OPENCODE_SUB2API_LOG_FILE`).

The guard remembers the last non-official `baseURL` it saw, so a racing lookup
that fails or returns the official URL still redirects to the gateway. It looks
up each provider at startup, and if no lookup has succeeded yet it reads
`baseURL` from the global config file (`$OPENCODE_CONFIG_DIR` or
`~/.config/opencode`, `opencode.jsonc` then `opencode.json`; both
`provider.<id>.options` and `providers.<id>.settings` are accepted). The
opencode-go routing uses the same fallback. With no gateway known (for example, a provider that really uses the official API), the
request passes through and the plugin logs one line, not one per request.

Redirected requests keep their headers unchanged. This assumes the configured
gateway is the only credential holder for these providers. If you also store
official OpenAI or Anthropic credentials, a redirected request could carry
them to the gateway.

## Installation

Add the source directory to `plugins` in `~/.config/opencode/opencode.jsonc`,
after running `npm ci` in `plugins/gateway-auth`:

```jsonc
{
  "plugins": ["/path/to/opencode-plugins/plugins/gateway-auth/src"],
}
```

Then make sure the pieces it relies on exist:

1. `opencode-go` keeps its gateway override, e.g. Sub2API:
   ```jsonc
   {
      "providers": {
        "opencode-go": {
          "settings": { "baseURL": "https://your-gateway.example" },
       },
     },
   }
   ```
2. OpenCode Go is connected with the gateway's key (`/connect` →
   **OpenCode Go**), so the `opencode-go` integration has an active `key`
   credential.

Console login can stay connected for MCP and free models.

## Development

```bash
npm ci
npm test   # tsc build + node:test suite
```

## Project layout

- [`src/index.ts`](src/index.ts): maintained plugin source.
- [`test/auth.test.mjs`](test/auth.test.mjs): routing and authentication regressions.
- `dist/`: TypeScript build output used by the package entrypoint and tests.
- [`PLAN.md`](PLAN.md): decisions, verification results, former `opencode-go-sub2api-auth` name and installation history.
