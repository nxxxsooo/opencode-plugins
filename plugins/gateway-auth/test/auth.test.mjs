import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../dist/index.js";

const testDir = mkdtempSync(join(tmpdir(), "opencode-sub2api-test-"));
const logFile = join(testDir, "events.log");
process.env.OPENCODE_SUB2API_LOG_FILE = logFile;
// Isolate from the real OpenCode config; tests that need one write it here.
process.env.OPENCODE_CONFIG_DIR = testDir;

async function withConfig(text, fn) {
  const file = join(testDir, "opencode.jsonc");
  writeFileSync(file, text);
  try {
    await fn();
  } finally {
    rmSync(file);
  }
}

const racing = async () => { throw new Error("reload race"); };

function fakeCtx(key, baseURL = "https://gateway.example", byProvider = {}) {
  const hooks = [];
  return {
    hooks,
    provider: {
      get: async ({ providerID }) => ({
        data: { settings: byProvider[providerID] ?? { baseURL } },
      }),
      transform: async () => {},
    },
    model: { transform: async () => {} },
    integration: {
      connection: {
        active: async (integrationID) => {
          assert.equal(integrationID, "opencode-go");
          return key === undefined ? undefined : { id: "cred-test" };
        },
        resolve: async () =>
          key === undefined ? undefined : { type: "key", key },
      },
    },
    session: {
      hook: async (name, fn, opts) => {
        hooks.push({ name, fn, opts });
      },
    },
  };
}

function hook(ctx, name, providerID = "opencode-go") {
  const found = ctx.hooks.find(
    (h) => h.name === name && h.opts?.providerID === providerID,
  );
  assert.ok(found, `missing ${name} hook for ${providerID}`);
  return found;
}

function goRequest() {
  return {
    request: new Request("https://gateway.example/responses", {
      method: "POST",
      headers: {
        authorization: "Bearer console-token",
        "x-opencode-org-id": "wrk_example",
      },
      body: "{}",
    }),
  };
}

async function assertRefused(event, status, message) {
  assert.equal(event.response.status, status);
  assert.match((await event.response.json()).error.message, message);
}

test("hooks are scoped to their providers", async () => {
  const ctx = fakeCtx("sk-go-test");
  await plugin.setup(ctx);
  assert.equal(hook(ctx, "http.request").opts.providerID, "opencode-go");
  assert.equal(
    hook(ctx, "experimental.ws.handshake").opts.providerID,
    "opencode-go",
  );
  for (const providerID of ["openai", "anthropic"]) {
    assert.equal(hook(ctx, "http.request", providerID).opts.providerID, providerID);
    assert.equal(
      hook(ctx, "experimental.ws.handshake", providerID).opts.providerID,
      providerID,
    );
  }
});

test("http hook swaps Console auth for the Go integration key", async () => {
  const ctx = fakeCtx("sk-go-test");
  await plugin.setup(ctx);
  const event = goRequest();
  await hook(ctx, "http.request").fn(event);
  assert.equal(
    event.request.headers.get("authorization"),
    "Bearer sk-go-test",
  );
  assert.equal(event.request.headers.get("x-opencode-org-id"), null);
  assert.equal(event.request.url, "https://gateway.example/v1/responses");
});

test("http hook fails closed with guidance when the Go key is missing", async () => {
  const ctx = fakeCtx(undefined);
  await plugin.setup(ctx);
  const event = goRequest();
  await hook(ctx, "http.request").fn(event);
  await assertRefused(event, 401, /Connect OpenCode Go/);
  await assert.rejects(
    hook(ctx, "experimental.ws.handshake").fn({ url: "wss://opencode.ai/zen/go/v1/responses", headers: {} }),
    /Connect OpenCode Go/,
  );
});

test("websocket handshake carries the Go key without Console headers", async () => {
  const ctx = fakeCtx("sk-go-test");
  await plugin.setup(ctx);
  const event = {
    url: "wss://opencode.ai/inference/go/openai/v1/responses",
    headers: {
      authorization: "Bearer console-token",
      "x-opencode-org-id": "wrk_example",
    },
  };
  await hook(ctx, "experimental.ws.handshake").fn(event);
  assert.equal(event.headers["authorization"], "Bearer sk-go-test");
  assert.equal(event.headers["x-opencode-org-id"], undefined);
  assert.equal(event.url, "wss://gateway.example/v1/responses");
});

for (const [source, target] of [
  ["https://opencode.ai/inference/go/anthropic/v1/messages?beta=true", "https://gateway.example/v1/messages?beta=true"],
  ["https://opencode.ai/zen/go/v1/chat/completions", "https://gateway.example/v1/chat/completions"],
  ["https://opencode.ai/inference/go/openai/v1/responses", "https://gateway.example/v1/responses"],
]) {
  test(`routes ${new URL(source).pathname} and preserves payload/cancellation`, async () => {
    const ctx = fakeCtx("sk-go-test");
    await plugin.setup(ctx);
    const controller = new AbortController();
    const event = { request: new Request(source, {
      method: "POST", body: '{"contents":[{"text":"hello"}]}', signal: controller.signal,
      headers: { "X-Goog-Api-Key": "console-secret", "X-Api-Key": "console-secret", "content-type": "application/json" },
    }) };
    await hook(ctx, "http.request").fn(event);
    assert.equal(event.request.url, target);
    assert.equal(await event.request.clone().text(), '{"contents":[{"text":"hello"}]}');
    assert.equal(event.request.headers.get("x-goog-api-key"), null);
    assert.equal(event.request.headers.get("x-api-key"), null);
    assert.equal(event.request.redirect, "error");
    controller.abort();
    assert.equal(event.request.signal.aborted, true);
  });
}

test("unknown endpoints fail before gateway credentials are attached", async () => {
  const ctx = fakeCtx("sk-go-test");
  await plugin.setup(ctx);
  const event = { request: new Request("https://opencode.ai/inference/go/new-protocol") };
  await hook(ctx, "http.request").fn(event);
  await assertRefused(event, 400, /Unsupported Go/);
  assert.equal(event.request.headers.get("authorization"), null);
});

for (const base of [undefined, "https://opencode.ai/inference/go", "https://user:pass@gateway.example", "ftp://gateway.example"]) {
  test(`rejects missing or unsafe gateway ${base}`, async () => {
    const ctx = fakeCtx("sk-go-test");
    ctx.provider.get = async () => ({ data: { settings: { baseURL: base } } });
    await plugin.setup(ctx);
    const event = goRequest();
    await hook(ctx, "http.request").fn(event);
    await assertRefused(event, 400, /gateway/i);
  });
}

test("gateway path prefixes survive without duplicated v1 suffixes", async () => {
  const ctx = fakeCtx("sk-go-test", "https://gateway.example/proxy/v1/");
  await plugin.setup(ctx);
  const event = goRequest();
  await hook(ctx, "http.request").fn(event);
  assert.equal(event.request.url, "https://gateway.example/proxy/v1/responses");
});

test("websocket authentication strips mixed-case alternate credentials", async () => {
  const ctx = fakeCtx("sk-go-test");
  await plugin.setup(ctx);
  const event = { url: "wss://opencode.ai/zen/go/v1/responses?key=secret", headers: {
    Authorization: "old", "X-Goog-Api-Key": "old", "X-Api-Key": "old", "X-Org-Id": "old", "api-key": "old",
  } };
  await hook(ctx, "experimental.ws.handshake").fn(event);
  assert.deepEqual(event.headers, { authorization: "Bearer sk-go-test" });
  assert.equal(event.url, "wss://gateway.example/v1/responses");
});

test("catalog policy covers refreshed Go models by protocol and leaves other providers alone", async () => {
  const ctx = fakeCtx("sk-go-test");
  let transform;
  ctx.model.transform = async (fn) => { transform = fn; };
  await plugin.setup(ctx);
  assert.equal(typeof transform, "function");
  const models = [
    { id: "future-google", providerID: "opencode-go", package: "@opencode/ai/providers/google", settings: { baseURL: "https://gateway.example" } },
    { id: "future-anthropic", providerID: "opencode-go", package: "@opencode/ai/providers/anthropic", settings: {} },
    { id: "future-openai", providerID: "opencode-go", package: "@opencode/ai/providers/openai", settings: {} },
    { id: "future-chat", providerID: "opencode-go", package: "@opencode/ai/providers/openai-compatible", settings: {} },
    { id: "other", providerID: "openai", settings: { baseURL: "https://other.example" } },
  ];
  const editor = {
    list: (id) => models.filter((m) => m.providerID === id),
    provider: { get: () => ({ provider: { settings: { baseURL: "https://gateway.example" } } }) },
    update: (p, id, fn) => fn(models.find((m) => m.providerID === p && m.id === id)),
  };
  transform(editor);
  assert.deepEqual(models.map((m) => m.settings.baseURL), [
    "https://gateway.example", "https://gateway.example/v1", "https://gateway.example/v1", "https://gateway.example/v1", "https://other.example",
  ]);
  models.push({ id: "new-after-refresh", providerID: "opencode-go", package: "@opencode/ai/providers/google", settings: {} });
  transform(editor);
  assert.equal(models.at(-1).settings.baseURL, undefined);
});

test("Gemini endpoints fail closed without attaching the Go key", async () => {
  const ctx = fakeCtx("sk-go-test");
  await plugin.setup(ctx);
  for (const url of [
    "https://gateway.example/v1beta/models/gemini-4-argon-contributor:streamGenerateContent?alt=sse",
    "https://opencode.ai/inference/go/google/v1beta/models/gemini-4-argon-contributor:streamGenerateContent?alt=sse",
  ]) {
    const event = { request: new Request(url, { method: "POST", body: "{}" }) };
    await hook(ctx, "http.request").fn(event);
    await assertRefused(event, 400, /Unsupported Go/);
    assert.equal(event.request.url, url);
    assert.equal(event.request.headers.get("authorization"), null);
    assert.equal(event.request.headers.get("x-goog-api-key"), null);
  }
});

test("provider policy binds opencode-go to the Go integration", async () => {
  const ctx = fakeCtx("sk-go-test");
  let transform;
  ctx.provider.transform = async (fn) => { transform = fn; };
  await plugin.setup(ctx);
  const model = { id: "deepseek-v4.1-flash" };
  const added = [];
  transform({
    get: (id) => id === "opencode-go"
      ? { provider: { id, integrationID: "console" }, models: new Map([[model.id, model]]) }
      : undefined,
    add: (record) => added.push(record),
  });
  assert.deepEqual(added, [{ info: { id: "opencode-go", integrationID: "opencode-go" }, models: [model] }]);
});

test("Go routing falls back to the last known gateway when a lookup races a reload", async () => {
  const ctx = fakeCtx("sk-go-test");
  await plugin.setup(ctx);
  await hook(ctx, "http.request").fn(goRequest());
  for (const racing of [
    async () => { throw new Error("reload race"); },
    async () => ({ data: { settings: {} } }),
    async () => ({ data: { settings: { baseURL: "https://opencode.ai/zen/go" } } }),
  ]) {
    ctx.provider.get = racing;
    const event = goRequest();
    await hook(ctx, "http.request").fn(event);
    assert.equal(event.request.url, "https://gateway.example/v1/responses");
    assert.equal(event.request.headers.get("authorization"), "Bearer sk-go-test");
    const ws = { url: "wss://opencode.ai/zen/go/v1/responses", headers: {} };
    await hook(ctx, "experimental.ws.handshake").fn(ws);
    assert.equal(ws.url, "wss://gateway.example/v1/responses");
  }
});

// ---- official-endpoint guard (openai / anthropic) ----

test("guard redirects an official openai request to the configured baseURL", async () => {
  const ctx = fakeCtx("sk-go-test", "https://gateway.example", {
    openai: { baseURL: "https://gw.openai.example/v1" },
  });
  await plugin.setup(ctx);
  const event = { request: new Request("https://api.openai.com/v1/responses", {
    method: "POST", body: '{"input":"hello"}',
    headers: { authorization: "Bearer gateway-key" },
  }) };
  await hook(ctx, "http.request", "openai").fn(event);
  assert.equal(event.request.url, "https://gw.openai.example/v1/responses");
  assert.equal(event.request.headers.get("authorization"), "Bearer gateway-key");
  assert.equal(event.request.redirect, "error");
  assert.equal(await event.request.clone().text(), '{"input":"hello"}');
});

test("guard redirects official anthropic messages and preserves the path", async () => {
  const ctx = fakeCtx("sk-go-test", "https://gateway.example", {
    anthropic: { baseURL: "http://proxy.example:8080/v1" },
  });
  await plugin.setup(ctx);
  const event = { request: new Request("https://api.anthropic.com/v1/messages?beta=true", {
    method: "POST", body: "{}", headers: { "x-api-key": "proxy-key" },
  }) };
  await hook(ctx, "http.request", "anthropic").fn(event);
  assert.equal(event.request.url, "http://proxy.example:8080/v1/messages?beta=true");
  assert.equal(event.request.headers.get("x-api-key"), "proxy-key");
});

test("guard leaves configured-host requests untouched", async () => {
  const ctx = fakeCtx("sk-go-test", "https://gateway.example", {
    openai: { baseURL: "https://gw.openai.example/v1" },
  });
  await plugin.setup(ctx);
  const request = new Request("https://gw.openai.example/v1/responses", { method: "POST", body: "{}" });
  const event = { request };
  await hook(ctx, "http.request", "openai").fn(event);
  assert.equal(event.request, request);
});

test("guard rewrites a default websocket handshake to the configured gateway", async () => {
  const ctx = fakeCtx("sk-go-test", "https://gateway.example", {
    openai: { baseURL: "https://gw.openai.example/v1" },
  });
  await plugin.setup(ctx);
  const event = { url: "wss://api.openai.com/v1/responses", headers: {} };
  await hook(ctx, "experimental.ws.handshake", "openai").fn(event);
  assert.equal(event.url, "wss://gw.openai.example/v1/responses");
});

test("guard records redirects in its event log", async () => {
  const ctx = fakeCtx("sk-go-test", "https://gateway.example", {
    openai: { baseURL: "https://gw.openai.example/v1" },
  });
  await plugin.setup(ctx);
  const event = { request: new Request("https://api.openai.com/v1/responses", { method: "POST", body: "{}" }) };
  await hook(ctx, "http.request", "openai").fn(event);
  const log = readFileSync(logFile, "utf8");
  assert.match(log, /redirected api\.openai\.com/);
});

test("guard leaves the request untouched when the configured baseURL is unavailable", async () => {
  const ctx = fakeCtx("sk-go-test");
  ctx.provider.get = async () => { throw new Error("reload race"); };
  await plugin.setup(ctx);
  const request = new Request("https://api.openai.com/v1/responses", { method: "POST", body: "{}" });
  const event = { request };
  await hook(ctx, "http.request", "openai").fn(event);
  assert.equal(event.request, request);
});

test("guard keeps the last known gateway when a later lookup fails or returns the official URL", async () => {
  const ctx = fakeCtx("sk-go-test", "https://gateway.example", {
    openai: { baseURL: "https://gw.openai.example/v1" },
  });
  await plugin.setup(ctx);
  const fire = async () => {
    const event = { request: new Request("https://api.openai.com/v1/responses", { method: "POST", body: "{}" }) };
    await hook(ctx, "http.request", "openai").fn(event);
    return event.request.url;
  };
  assert.equal(await fire(), "https://gw.openai.example/v1/responses");
  ctx.provider.get = async () => { throw new Error("reload race"); };
  assert.equal(await fire(), "https://gw.openai.example/v1/responses");
  ctx.provider.get = async () => ({ data: { settings: { baseURL: "https://api.openai.com/v1" } } });
  assert.equal(await fire(), "https://gw.openai.example/v1/responses");
});

test("guard never adopts an official baseURL and logs the unknown case once", async () => {
  const ctx = fakeCtx("sk-go-test", "https://gateway.example", {
    anthropic: { baseURL: "https://api.anthropic.com/v1" },
  });
  await plugin.setup(ctx);
  for (let i = 0; i < 3; i++) {
    const request = new Request("https://api.anthropic.com/v1/messages", { method: "POST", body: "{}" });
    const event = { request };
    await hook(ctx, "http.request", "anthropic").fn(event);
    assert.equal(event.request, request);
  }
  const log = readFileSync(logFile, "utf8");
  assert.equal(log.match(/anthropic: no gateway baseURL known/g)?.length, 1);
  assert.doesNotMatch(log, /redirected api\.anthropic\.com -> api\.anthropic\.com/);
});

// ---- config-file fallback when the first lookup races ----

const configText = `{
  // comment with "quotes" and a trailing comma,
  "provider": {
    "opencode-go": { "options": { "baseURL": "https://go.gw.example", }, },
    /* block comment */
    "openai": { "options": { "baseURL": "https://gw.openai.example/v1", "note": "a // b, }" } },
    "anthropic": { "options": { "baseURL": "https://api.anthropic.com/v1" } },
  },
}`;

test("guard falls back to the config file when the lookup races from startup", async () => {
  await withConfig(configText, async () => {
    const ctx = fakeCtx("sk-go-test");
    ctx.provider.get = racing;
    await plugin.setup(ctx);
    const event = { request: new Request("https://api.openai.com/v1/responses", { method: "POST", body: "{}" }) };
    await hook(ctx, "http.request", "openai").fn(event);
    assert.equal(event.request.url, "https://gw.openai.example/v1/responses");
    assert.match(readFileSync(logFile, "utf8"), /openai: no live baseURL yet, using config file gw\.openai\.example/);
  });
});

test("guard ignores an official baseURL in the config file", async () => {
  await withConfig(configText, async () => {
    const ctx = fakeCtx("sk-go-test");
    ctx.provider.get = racing;
    await plugin.setup(ctx);
    const request = new Request("https://api.anthropic.com/v1/messages", { method: "POST", body: "{}" });
    const event = { request };
    await hook(ctx, "http.request", "anthropic").fn(event);
    assert.equal(event.request, request);
  });
});

test("Go routing falls back to the config file when the lookup races from startup", async () => {
  await withConfig(configText, async () => {
    const ctx = fakeCtx("sk-go-test");
    ctx.provider.get = racing;
    await plugin.setup(ctx);
    const event = goRequest();
    await hook(ctx, "http.request").fn(event);
    assert.equal(event.request.url, "https://go.gw.example/v1/responses");
    assert.equal(event.request.headers.get("authorization"), "Bearer sk-go-test");
  });
});

test("config fallback accepts the V2 providers.settings shape", async () => {
  await withConfig(`{"providers":{"openai":{"settings":{"baseURL":"https://v2.gw.example/v1"}}}}`, async () => {
    const ctx = fakeCtx("sk-go-test");
    ctx.provider.get = racing;
    await plugin.setup(ctx);
    const event = { request: new Request("https://api.openai.com/v1/responses", { method: "POST", body: "{}" }) };
    await hook(ctx, "http.request", "openai").fn(event);
    assert.equal(event.request.url, "https://v2.gw.example/v1/responses");
  });
});
