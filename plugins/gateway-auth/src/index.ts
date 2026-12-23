import { Plugin } from "@opencode/plugin"
import { appendFileSync, mkdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

// One plugin for every OpenCode <-> Sub2API concern:
//
// 1. opencode-go routing. Signing in to OpenCode Console rebinds the built-in
//    opencode-go provider to the Console integration; with a gateway override
//    the requests then carry Console credentials to a gateway that does not
//    accept them. The provider transform binds it back to the Go integration,
//    the model transform pins per-protocol gateway endpoints and the session
//    hooks enforce the gateway destination and the Go key.
// 2. Official-endpoint guard. Observed on v2.0.30: when the server resolves a
//    model request without the configured overlay (coincides with
//    location/skill reload storms), built-in providers fall back to their
//    official host — openai -> api.openai.com, anthropic -> api.anthropic.com —
//    and fail auth with the local credential. The guard rewrites any such
//    request to the provider's configured baseURL before it is sent, and the
//    added http.request hooks also keep those providers on HTTP.
//
// Normal traffic on configured endpoints passes through untouched.

const credentialHeaders = new Set([
  "authorization", "x-api-key", "x-goog-api-key", "api-key",
  "x-opencode-org-id", "x-org-id",
])

function providerError(error: unknown, status = 400): Response {
  const message = error instanceof Error ? error.message : String(error)
  const type = status === 401 ? "authentication_error" : "invalid_request_error"
  // OpenAI, Anthropic and Google all read error.message.
  return Response.json({ type: "error", error: { type, message, code: status } }, { status })
}

function gatewayRoot(value: unknown): URL {
  let url: URL
  try {
    if (typeof value !== "string") throw new Error()
    url = new URL(value)
  } catch {
    throw new Error("Configure opencode-go provider baseURL with a gateway URL.")
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || /(^|\.)opencode\.ai$/i.test(url.hostname)) {
    throw new Error("Go gateway must be an HTTP(S) URL without credentials, query or fragment, outside opencode.ai.")
  }
  url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/v1(?:beta)?$/, "")
  return url
}

// Google-protocol packages get no gateway base: Sub2API cannot serve Go Gemini
// (its Gemini adapter drops x-opencode-session), so those models stay disabled.
function protocolBase(root: URL, pkg: string | undefined): string | undefined {
  const name = pkg?.split("/").at(-1)
  const version = ["openai", "openai-compatible", "anthropic"].includes(name ?? "") ? "v1" : undefined
  return version ? `${root.href.replace(/\/$/, "")}/${version}` : undefined
}

function routeURL(source: string, root: URL, websocket = false): string {
  const input = new URL(source)
  if (!(websocket ? ["ws:", "wss:"] : ["http:", "https:"]).includes(input.protocol)) {
    throw new Error("Unsupported Go transport; refusing direct upstream access.")
  }
  const endpoint = input.pathname.match(/\/(chat\/completions|responses|messages(?:\/count_tokens)?)$/)
  if (!endpoint || (websocket && endpoint[1] !== "responses")) {
    throw new Error("Unsupported Go endpoint; refusing direct upstream access.")
  }
  const output = new URL(root)
  output.pathname = root.pathname.replace(/\/$/, "") +
    `/v1/${endpoint[1]}`
  output.search = input.search
  for (const name of [...output.searchParams.keys()]) {
    if (["key", "api_key", "api-key", "access_token"].includes(name.toLowerCase())) output.searchParams.delete(name)
  }
  if (websocket) output.protocol = root.protocol === "https:" ? "wss:" : "ws:"
  return output.href
}

// Official-endpoint guard. Providers whose requests must never fall back to
// their built-in official host; the configured baseURL is the only allowed
// destination.
const OFFICIAL: Record<string, string[]> = {
  openai: ["api.openai.com"],
  anthropic: ["api.anthropic.com"],
}

// Redirects and failures are logged; flip to true temporarily to trace every
// request when verifying hook firing.
let verbose = false

const LOG_DIR = join(homedir(), ".local", "state", "opencode-sub2api")

let logReady = false
function log(line: string): void {
  const file = process.env.OPENCODE_SUB2API_LOG_FILE ?? join(LOG_DIR, "events.log")
  try {
    if (!logReady) {
      mkdirSync(LOG_DIR, { recursive: true })
      logReady = true
    }
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`)
  } catch {
    // never let logging break request handling
  }
  console.error(`[opencode-sub2api] ${line}`)
}

// Removes comments and trailing commas outside strings.
function stripJsonc(text: string): string {
  const scan = (input: string, visit: (i: number) => [string, number]) => {
    let out = ""
    for (let i = 0; i < input.length; i++) {
      if (input[i] === '"') {
        let j = i + 1
        while (j < input.length && input[j] !== '"') j += input[j] === "\\" ? 2 : 1
        out += input.slice(i, j + 1)
        i = j
        continue
      }
      const [emit, next] = visit(i)
      out += emit
      i = next
    }
    return out
  }
  const noComments = scan(text, (i) => {
    if (text.startsWith("//", i)) {
      const end = text.indexOf("\n", i)
      return ["\n", end < 0 ? text.length : end]
    }
    if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2)
      return [" ", end < 0 ? text.length : end + 1]
    }
    return [text[i], i]
  })
  return scan(noComments, (i) =>
    noComments[i] === "," && /^\s*[}\]]/.test(noComments.slice(i + 1)) ? ["", i] : [noComments[i], i])
}

// Last-resort source when the provider lookup races a reload before any
// lookup has succeeded: the provider's settings from the global config file.
function configSettings(providerID: string): Record<string, unknown> | undefined {
  const dir = process.env.OPENCODE_CONFIG_DIR ??
    join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "opencode")
  for (const name of ["opencode.jsonc", "opencode.json"]) {
    let text: string
    try {
      text = readFileSync(join(dir, name), "utf8")
    } catch {
      continue
    }
    try {
      const config = JSON.parse(stripJsonc(text))
      return config?.providers?.[providerID]?.settings ?? config?.provider?.[providerID]?.options
    } catch {
      return undefined
    }
  }
  return undefined
}

function baseRoot(baseURL: unknown): URL | undefined {
  try {
    if (typeof baseURL !== "string" || baseURL === "") return undefined
    const url = new URL(baseURL)
    if (!["http:", "https:"].includes(url.protocol)) return undefined
    return url
  } catch {
    return undefined
  }
}

function redirect(base: URL, source: URL, websocket: boolean): string {
  const out = new URL(base)
  out.pathname = base.pathname.replace(/\/+$/, "").replace(/\/v1(?:beta)?$/, "") + source.pathname
  out.search = source.search
  if (websocket) out.protocol = base.protocol === "https:" ? "wss:" : "ws:"
  return out.href
}

// Model policy fixes the catalog; transport hooks enforce the destination even
// for cached model settings. Never infer the gateway from a model-level URL.
export default Plugin.define({
  id: "opencode-sub2api",
  async setup(ctx) {
    // Logs once per episode; a successful lookup clears the key.
    const warned = new Set<string>()
    const warnOnce = (key: string, line: string) => {
      if (warned.has(key)) return
      warned.add(key)
      log(line)
    }

    // -- opencode-go routing --

    // The provider lookup can race a reload; fall back to the last valid
    // gateway instead of failing requests intermittently.
    let lastGo: { root: URL } | undefined
    const goSettings = async () => {
      try {
        const settings = (await ctx.provider.get({ providerID: "opencode-go" })).data.settings
        lastGo = { root: gatewayRoot(settings?.baseURL) }
        warned.delete("opencode-go")
        return lastGo
      } catch (error) {
        if (lastGo) {
          warnOnce("opencode-go", `opencode-go: gateway lookup failed (${String(error)}), using last known ${lastGo.root.host}`)
          return lastGo
        }
        const settings = configSettings("opencode-go")
        try {
          lastGo = { root: gatewayRoot(settings?.baseURL) }
        } catch {
          throw error
        }
        warnOnce("opencode-go", `opencode-go: gateway lookup failed (${String(error)}), using config file ${lastGo.root.host}`)
        return lastGo
      }
    }
    goSettings().catch(() => {})

    // The Console config binds opencode-go to the Console integration, so a
    // request made outside a session (plugin generate.text, decisions) skips
    // the session hooks and carries the Console token to the gateway. Binding
    // the provider to the Go integration makes the Go key its own credential.
    // The record is re-added without its Console source connection: OpenCode
    // hides a provider whose source connection is not the bound integration's.
    await ctx.provider.transform((editor) => {
      const record = editor.get("opencode-go")
      if (!record) return
      editor.add({
        info: { ...record.provider, integrationID: "opencode-go" } as typeof record.provider,
        models: [...record.models.values()],
      })
    })

    await ctx.model.transform((editor) => {
      const provider = editor.provider.get("opencode-go")?.provider
      let root: URL
      try { root = gatewayRoot(provider?.settings?.baseURL) } catch { return }
      for (const model of editor.list("opencode-go")) {
        const baseURL = protocolBase(root, String(model.package ?? provider?.package ?? ""))
        if (baseURL) editor.update("opencode-go", String(model.id), (draft) => {
          draft.settings = { ...draft.settings, baseURL }
        })
      }
    })

    const goKey = async () => {
      const connection = await ctx.integration.connection.active("opencode-go")
      const credential = connection
        ? await ctx.integration.connection.resolve(connection)
        : undefined
      return credential?.type === "key" ? credential.key || undefined : undefined
    }
    const missingGoKey = "Connect OpenCode Go with its Sub2API API key before using Go models."

    await ctx.session.hook("http.request", async (event) => {
      try {
        const url = routeURL(event.request.url, (await goSettings()).root)
        const key = await goKey()
        if (!key) {
          event.response = providerError(missingGoKey, 401)
          return
        }
        const request = new Request(url, event.request)
        for (const name of credentialHeaders) request.headers.delete(name)
        request.headers.set("authorization", `Bearer ${key}`)
        event.request = new Request(request, { redirect: "error" })
      } catch (error) {
        event.response = providerError(error)
      }
    }, { providerID: "opencode-go" })

    await ctx.session.hook("experimental.ws.handshake", async (event) => {
      const url = routeURL(event.url, (await goSettings()).root, true)
      const key = await goKey()
      if (!key) throw new Error(missingGoKey)
      event.url = url
      for (const name of Object.keys(event.headers)) {
        if (credentialHeaders.has(name.toLowerCase())) delete event.headers[name]
      }
      event.headers["authorization"] = `Bearer ${key}`
    }, { providerID: "opencode-go" })

    // -- official-endpoint guard --

    const cache = new Map<string, URL>()

    // Only non-official destinations are cached: a racing lookup that returns
    // the built-in official URL must not replace the last known gateway.
    const target = async (providerID: string): Promise<URL | undefined> => {
      try {
        const base = baseRoot((await ctx.provider.get({ providerID })).data.settings?.baseURL)
        if (base && !OFFICIAL[providerID].includes(base.hostname)) cache.set(providerID, base)
      } catch {
        // The lookup can race a reload as well; fall back to the last known value.
      }
      const cached = cache.get(providerID)
      if (cached) return cached
      const fromConfig = baseRoot(configSettings(providerID)?.baseURL)
      if (!fromConfig || OFFICIAL[providerID].includes(fromConfig.hostname)) return undefined
      warnOnce(`${providerID}:config`, `${providerID}: no live baseURL yet, using config file ${fromConfig.host}`)
      cache.set(providerID, fromConfig)
      return fromConfig
    }

    // Prime the cache now, so a race on the first request has a value to use.
    for (const providerID of Object.keys(OFFICIAL)) void target(providerID)

    const guard = async (providerID: string, source: string, websocket: boolean): Promise<string | undefined> => {
      let url: URL
      try {
        url = new URL(source)
      } catch {
        return undefined
      }
      if (verbose) log(`${providerID} ${websocket ? "ws" : "http"} host=${url.host}`)
      if (!OFFICIAL[providerID].includes(url.hostname)) return undefined
      const base = await target(providerID)
      if (!base) {
        warnOnce(providerID, `${providerID}: no gateway baseURL known, leaving ${url.host} untouched`)
        return undefined
      }
      warned.delete(providerID)
      const next = redirect(base, url, websocket)
      log(`${providerID}: redirected ${url.host} -> ${new URL(next).host}`)
      return next
    }

    for (const providerID of Object.keys(OFFICIAL)) {
      await ctx.session.hook(
        "http.request",
        async (event) => {
          try {
            // Headers are kept as-is: the configured gateway is the only
            // credential holder, so the request already carries its key.
            const next = await guard(providerID, event.request.url, false)
            if (next) event.request = new Request(new Request(next, event.request), { redirect: "error" })
          } catch (error) {
            log(`${providerID} http hook failed: ${String(error)}`)
            event.response = providerError(error)
          }
        },
        { providerID },
      )

      await ctx.session.hook(
        "experimental.ws.handshake",
        async (event) => {
          try {
            const next = await guard(providerID, event.url, true)
            if (next) event.url = next
          } catch (error) {
            log(`${providerID} ws hook failed: ${String(error)}`)
          }
        },
        { providerID },
      )
    }
  },
})
