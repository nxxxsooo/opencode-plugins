import { define, type Context } from "@opencode/plugin/promise/plugin"
import type { SessionContext, SessionPrompt } from "@opencode/plugin/promise/session"
import { historyStore, localTimestamp } from "./history.ts"
import { notePrompt, parseNote, typedText } from "./note.ts"
import { LanguageRpc } from "./rpc.ts"
import { noteStore } from "./store.ts"

const DEFAULT_MODEL = "openai/gpt-6.2-sol-ultrafast"
export const SIDEBAR_INSTRUCTION = "This client shows Mingjian's language note (EN/DE) in the opencode-langbar side panel. Leave the `*EN: … · DE: …*` line out of your replies."

export function setupServer(directory?: string) {
  return async (ctx: Context) => {
    const option: unknown = ctx.options.model ?? DEFAULT_MODEL
    if (typeof option !== "string" || !/^[^\s/]+\/\S+$/.test(option)) {
      throw new Error("opencode-langbar: model must be provider/model")
    }
    const split = option.indexOf("/")
    const model = { providerID: option.slice(0, split), id: option.slice(split + 1) } as
      NonNullable<Parameters<Context["generate"]["text"]>[0]["model"]>
    const store = noteStore(directory)
    const history = historyStore(directory)
    history.seed()
    const lifetime = new AbortController()
    const seen = new Map<string, Set<string>>()
    const pending = new Map<string, number>()
    let lastCreated = 0

    async function primary(info: Awaited<ReturnType<Context["session"]["get"]>>, agent?: SessionContext["agent"]) {
      if (info.parentID) return false
      const agentID = agent ?? info.agent
      return !agentID || (await ctx.agent.get({ agentID })).data.mode !== "subagent"
    }

    const rpc = await ctx.rpc.register(LanguageRpc, {
      get: async input => {
        const { sessionID } = input as { sessionID: string }
        const { count: historyCount } = await history.read()
        return {
          pending: pending.has(sessionID),
          historyCount,
          notes: store.read(sessionID).slice(-1).map(({ en, de, reason }) => reason ? { en, de, reason } : { en, de }),
        }
      },
      history: async () => ({ entries: (await history.read()).entries }),
    })

    function changed(sessionID: string) {
      void rpc.events.emit("updated", { sessionID }).catch(() => {})
    }

    async function generate(sessionID: SessionPrompt["sessionID"], messageID: string, source: string, created: number) {
      let generating = false
      try {
        if (lifetime.signal.aborted) return
        const info = await ctx.session.get({ sessionID })
        if (!await primary(info)) return
        if (lifetime.signal.aborted || !seen.get(sessionID)?.has(messageID)) return
        if (store.read(sessionID).some(note => note.messageID === messageID)) return
        generating = true
        pending.set(sessionID, (pending.get(sessionID) ?? 0) + 1)
        changed(sessionID)
        const output = await ctx.generate.text({ model, prompt: notePrompt(source.trim()) }, { signal: lifetime.signal })
        if (lifetime.signal.aborted || !seen.get(sessionID)?.has(messageID)) return
        const note = parseNote(output.text)
        if (note) {
          history.append({
            time: localTimestamp(created), sessionID, title: info.title ?? "",
            directory: info.location.directory ?? ctx.location.directory, source, ...note,
          })
          store.append(sessionID, { ...note, messageID, created })
        }
      } catch {
        if (!lifetime.signal.aborted) console.warn(`[opencode-langbar] Language note failed for ${messageID}.`)
      } finally {
        if (generating && pending.has(sessionID)) {
          const remaining = pending.get(sessionID)! - 1
          if (remaining) pending.set(sessionID, remaining)
          else pending.delete(sessionID)
          if (!lifetime.signal.aborted) changed(sessionID)
        }
      }
    }

    const prompt = await ctx.session.hook("prompt", event => {
      const { sessionID, messageID } = event
      const source = event.prompt.text
      if (!typedText({ text: source, metadata: event.metadata }) || seen.get(sessionID)?.has(messageID)) return
      let ids = seen.get(sessionID)
      if (!ids) seen.set(sessionID, ids = new Set())
      ids.add(messageID)
      lastCreated = Math.max(Date.now(), lastCreated + 1)
      const created = lastCreated
      setImmediate(() => { void generate(sessionID, messageID, source, created) })
    })
    const context = await ctx.session.hook("context", async ({ sessionID, system, agent }) => {
      if (system.some(part => part.type === "text" && part.text === SIDEBAR_INSTRUCTION)) return
      try {
        if (await primary(await ctx.session.get({ sessionID }), agent)) system.push({ type: "text", text: SIDEBAR_INSTRUCTION })
      } catch {
        // Session or agent lookup errors leave the model request unchanged.
      }
    })

    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ types: ["session.deleted"], signal: lifetime.signal })) {
          const { sessionID } = event.data
          seen.delete(sessionID)
          pending.delete(sessionID)
        }
      } catch {
        if (!lifetime.signal.aborted) console.warn("[opencode-langbar] Session event stream ended.")
      }
    })()
    const prune = () => {
      try {
        store.prune()
      } catch {
        console.warn("[opencode-langbar] Could not prune expired notes.")
      }
    }
    prune()
    const timer = setInterval(prune, 24 * 60 * 60 * 1000).unref()

    return async () => {
      lifetime.abort()
      clearInterval(timer)
      await Promise.all([prompt.dispose(), context.dispose(), rpc.dispose()])
    }
  }
}

export default define({ id: "opencode-langbar", setup: setupServer() })
