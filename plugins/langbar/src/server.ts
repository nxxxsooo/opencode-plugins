import { define, type Context } from "@opencode/plugin/promise/plugin"
import type { SessionContext, SessionPrompt } from "@opencode/plugin/promise/session"
import { historyStore, localTimestamp } from "./history.ts"
import { notePrompt, parseLanguages, parseNote } from "./note.ts"
import {
  commandDirectories, commandTemplates, detectLanguage, ownText, parseReplyLanguage, replyInstruction, type ReplyLanguage,
} from "./reply.ts"
import { LanguageRpc } from "./rpc.ts"
import { noteStore } from "./store.ts"

export const SIDEBAR_INSTRUCTION = "This client shows the user's language note in a side panel. Leave any inline language note out of your replies."

export function setupServer(directory?: string) {
  return async (ctx: Context) => {
    const option: unknown = ctx.options.model
    if (option !== undefined && (typeof option !== "string" || !/^[^\s/]+\/\S+$/.test(option))) {
      throw new Error("opencode-langbar: model must be provider/model")
    }
    const split = typeof option === "string" ? option.indexOf("/") : -1
    const model = typeof option === "string"
      ? { providerID: option.slice(0, split), id: option.slice(split + 1) } as NonNullable<Parameters<Context["generate"]["text"]>[0]["model"]>
      : undefined
    const languages = parseLanguages(ctx.options.languages)
    const followReply = parseReplyLanguage(ctx.options.replyLanguage)
    const commands = commandDirectories(ctx.location.directory)
    const store = noteStore(directory)
    const history = historyStore(directory)
    history.seed()
    const lifetime = new AbortController()
    const seen = new Map<string, Set<string>>()
    const pending = new Map<string, number>()
    const replies = new Map<string, ReplyLanguage>()
    const recovered = new Map<string, Promise<ReplyLanguage | undefined>>()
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
          notes: store.read(sessionID).slice(-1).map(({ translations, reason }) => reason ? { translations, reason } : { translations }),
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
        const output = await ctx.experimental.generate.text({ model, prompt: notePrompt(source, languages) }, { signal: lifetime.signal })
        if (lifetime.signal.aborted || !seen.get(sessionID)?.has(messageID)) return
        const note = parseNote(output.text, languages)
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

    // After a reload the language comes from the Session's stored user messages, newest first.
    function recover(sessionID: SessionPrompt["sessionID"]) {
      let language = recovered.get(sessionID)
      if (!language) {
        language = ctx.session.context({ sessionID }).then(messages => {
          const templates = commandTemplates(commands)
          for (let index = messages.length - 1; index >= 0; index--) {
            const message = messages[index]!
            if (message.type !== "user") continue
            const { text } = ownText(message, templates)
            const found = text && detectLanguage(text)
            if (found) return found
          }
        }).catch(() => undefined)
        recovered.set(sessionID, language)
      }
      return language
    }

    const prompt = await ctx.session.hook("prompt", event => {
      const { sessionID, messageID } = event
      const own = ownText({ text: event.prompt.text, metadata: event.metadata }, commandTemplates(commands))
      const language = followReply && own.text ? detectLanguage(own.text) : undefined
      if (language) replies.set(sessionID, language)
      const source = own.command ? undefined : own.text
      if (!source || seen.get(sessionID)?.has(messageID)) return
      let ids = seen.get(sessionID)
      if (!ids) seen.set(sessionID, ids = new Set())
      ids.add(messageID)
      lastCreated = Math.max(Date.now(), lastCreated + 1)
      const created = lastCreated
      setImmediate(() => { void generate(sessionID, messageID, source, created) })
    })
    const context = await ctx.session.hook("context", async ({ sessionID, system, agent }) => {
      const add = (text: string) => {
        if (!system.some(part => part.type === "text" && part.text === text)) system.push({ type: "text", text })
      }
      try {
        if (!await primary(await ctx.session.get({ sessionID }), agent)) return
        add(SIDEBAR_INSTRUCTION)
        if (!followReply) return
        const stored = replies.has(sessionID) ? undefined : await recover(sessionID)
        const language = replies.get(sessionID) ?? stored
        if (language) add(replyInstruction(language))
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
          replies.delete(sessionID)
          recovered.delete(sessionID)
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
