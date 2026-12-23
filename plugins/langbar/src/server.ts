import { define, type Context } from "@opencode/plugin/promise/plugin"
import type { SessionContext, SessionPrompt } from "@opencode/plugin/promise/session"
import { englishText, type AnalysisResult } from "../gui/model.ts"
import { analysisPrompt, analysisStore, analysisTexts, parseAnalysis, wantsTidy } from "./analysis.ts"
import { historyStore, localTimestamp, type HistoryEntry } from "./history.ts"
import { HISTORY_MODEL, judge } from "./keep.ts"
import { parseLimits, worth } from "./length.ts"
import { notePrompt, parseLanguages, parseNote } from "./note.ts"
import {
  commandDirectories, commandTemplates, detectLanguage, ownText, parseReplyLanguage, replyInstruction, type ReplyLanguage,
} from "./reply.ts"
import { LanguageRpc } from "./rpc.ts"
import { listen, readRecording, SPEECH_MODEL, SPEECH_SYSTEM, SpeechError, type SpeechNote } from "./speech.ts"
import { noteStore } from "./store.ts"

export const SIDEBAR_INSTRUCTION = "This client shows the user's language note in a side panel. Leave any inline language note out of your replies."

export const ANALYSIS_TIMEOUT = 120_000

// Shared by every location's plugin instance, so two opens of one entry make one model call.
const analysing = new Map<string, Promise<AnalysisResult>>()

function parseModel(value: unknown, option: string) {
  if (value === undefined) return
  if (typeof value !== "string" || !/^[^\s/]+\/\S+$/.test(value)) {
    throw new Error(`opencode-langbar: ${option} must be provider/model`)
  }
  const split = value.indexOf("/")
  return { providerID: value.slice(0, split), id: value.slice(split + 1) }
}

export function setupServer(directory?: string) {
  return async (ctx: Context) => {
    const model = parseModel(ctx.options.model, "model") as
      NonNullable<Parameters<Context["generate"]["text"]>[0]["model"]> | undefined
    const improveModel = parseModel(ctx.options.improveModel, "improveModel") as typeof model ?? model
    const speechModel = parseModel(ctx.options.speechModel, "speechModel") ?? parseModel(SPEECH_MODEL, "speechModel")!
    const historyModel = parseModel(ctx.options.historyModel, "historyModel") ?? parseModel(HISTORY_MODEL, "historyModel")!
    const languages = parseLanguages(ctx.options.languages)
    const limits = parseLimits(ctx.options)
    const followReply = parseReplyLanguage(ctx.options.replyLanguage)
    const commands = commandDirectories(ctx.location.directory)
    const store = noteStore(directory)
    const history = historyStore(directory)
    history.seed()
    const analyses = analysisStore(directory)
    const lifetime = new AbortController()
    const seen = new Map<string, Set<string>>()
    const pending = new Map<string, number>()
    const replies = new Map<string, ReplyLanguage>()
    const recovered = new Map<string, Promise<ReplyLanguage | undefined>>()
    let lastCreated = 0
    const listening = new Set<string>()
    const failures = new Map<string, string>()
    const temporary = new Set<string>()
    const jobs = new Set<Promise<void>>()

    async function primary(info: Awaited<ReturnType<Context["session"]["get"]>>, agent?: SessionContext["agent"]) {
      if (info.parentID) return false
      const agentID = agent ?? info.agent
      return !agentID || (await ctx.agent.get({ agentID })).data.mode !== "subagent"
    }

    // A message is the same one in the session cache and in history: same session, same time.
    // History drops many notes, so the cache is searched too.
    async function message(sessionID: string, at: number) {
      return store.read(sessionID).find(note => note.created === at) ??
        (await history.read()).entries.find(entry => entry.sessionID === sessionID && Date.parse(entry.time) === at)
    }

    async function newestTyped(sessionID: string) {
      const cached = store.read(sessionID).filter(note => note.kind !== "speech").at(-1)
      const kept = (await history.read()).entries.find(entry => entry.sessionID === sessionID && entry.kind !== "speech")
      const newest = kept && kept.kind !== "speech" && (!cached || Date.parse(kept.time) > cached.created) ? kept : cached
      if (!newest || newest.kind === "speech") return
      return {
        time: "time" in newest ? newest.time : localTimestamp(newest.created),
        text: newest.source ?? englishText(newest),
      }
    }

    // The text comes from this server's own notes; the client only names the message.
    async function analyse(sessionID: string, at: number): Promise<AnalysisResult> {
      try {
        const note = await message(sessionID, at)
        if (!note) return { error: "This note is no longer stored." }
        if (note.kind === "speech") return { error: "Speaking notes have no analysis." }
        const output = await ctx.experimental.generate.text(
          { model: improveModel, prompt: analysisPrompt(note) },
          { signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(ANALYSIS_TIMEOUT)]) },
        )
        lifetime.signal.throwIfAborted()
        const analysis = parseAnalysis(output.text, analysisTexts(note), wantsTidy(note))
        analyses.add(sessionID, at, analysis)
        return { analysis }
      } catch (error) {
        if (!lifetime.signal.aborted) {
          console.warn(`[opencode-langbar] Analysis failed: ${String((error as Error)?.message ?? error).slice(0, 200)}`)
        }
        return { error: "Could not analyse this message." }
      }
    }

    const rpc = await ctx.rpc.register(LanguageRpc, {
      get: async input => {
        const { sessionID } = input as { sessionID: string }
        const { count: historyCount } = await history.read()
        const error = failures.get(sessionID)
        const typed = await newestTyped(sessionID)
        return {
          pending: pending.has(sessionID),
          listening: listening.has(sessionID),
          ...(error ? { error } : {}),
          speechModel: `${speechModel.providerID}/${speechModel.id}`,
          historyCount,
          ...(typed ? { typed } : {}),
          notes: store.read(sessionID).slice(-1).map(note => {
            if (note.kind === "speech") {
              const { messageID: _messageID, created: _created, ...speech } = note
              return speech
            }
            const { messageID: _messageID, created: _created, ...shown } = note
            return shown
          }),
        }
      },
      speak: async input => {
        const { sessionID, path } = input as { sessionID: string; path: string }
        const busy = { error: "Still listening to the previous recording." }
        if (listening.has(sessionID)) return busy
        try {
          const info = await ctx.session.get({ sessionID: sessionID as SessionPrompt["sessionID"] })
          const recording = await readRecording(path)
          if (listening.has(sessionID)) return busy
          listening.add(sessionID)
          failures.delete(sessionID)
          changed(sessionID)
          const job = speak(sessionID, info, recording).finally(() => jobs.delete(job))
          jobs.add(job)
          return { file: recording.file }
        } catch (error) {
          return { error: error instanceof SpeechError ? error.message : "Could not start listening." }
        }
      },
      history: async () => ({ entries: (await history.read()).entries }),
      analyze: async input => {
        const { sessionID, time } = input as { sessionID: string; time: string }
        const at = Date.parse(time)
        const stored = analyses.get(sessionID, at)
        if (stored) return { analysis: stored }
        const key = JSON.stringify([directory, sessionID, at])
        let job = analysing.get(key)
        if (!job) analysing.set(key, job = analyse(sessionID, at).finally(() => analysing.delete(key)))
        return job
      },
    })

    function changed(sessionID: string) {
      void rpc.events.emit("updated", { sessionID }).catch(() => {})
    }

    // Runs after the note is shown: only what is worth rereading goes into history.
    function record(entry: HistoryEntry) {
      const job = judge(
        (input, options) => ctx.experimental.generate.decisions(
          input as Parameters<Context["experimental"]["generate"]["decisions"]>[0], options,
        ),
        historyModel, entry, lifetime.signal,
      ).then(({ keep, failed }) => {
        if (failed && !lifetime.signal.aborted) console.warn(`[opencode-langbar] History check failed, note kept: ${failed}`)
        if (!keep) return
        history.append(entry)
        if (!lifetime.signal.aborted) changed(entry.sessionID)
      }).catch(() => console.warn("[opencode-langbar] Could not save a note to history."))
        .finally(() => jobs.delete(job))
      jobs.add(job)
    }

    async function speak(
      sessionID: string,
      info: Awaited<ReturnType<Context["session"]["get"]>>,
      recording: Awaited<ReturnType<typeof readRecording>>,
    ) {
      const directory = info.location.directory ?? ctx.location.directory
      try {
        const feedback = await listen(ctx.session, {
          parentID: sessionID, directory, model: speechModel, recording, temporary, signal: lifetime.signal,
        })
        if (lifetime.signal.aborted || !listening.has(sessionID)) return
        const note: SpeechNote = { kind: "speech", file: recording.file, ...feedback }
        const created = lastCreated = Math.max(Date.now(), lastCreated + 1)
        history.append({ time: localTimestamp(created), sessionID, title: info.title ?? "", directory, ...note })
        store.append(sessionID, { ...note, messageID: `speech_${crypto.randomUUID()}`, created })
      } catch (error) {
        if (lifetime.signal.aborted || !listening.has(sessionID)) return
        const message = String((error as Error)?.message ?? error).replace(/\s+/g, " ").slice(0, 200)
        failures.set(sessionID, `Speaking feedback failed: ${message}`)
        console.warn(`[opencode-langbar] Speaking feedback failed: ${message}`)
      } finally {
        if (listening.delete(sessionID) && !lifetime.signal.aborted) changed(sessionID)
      }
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
        const note = parseNote(output.text, languages, source)
        if (note) {
          store.append(sessionID, { ...note, source, messageID, created })
          if (worth(source, limits).history) record({
            time: localTimestamp(created), sessionID, title: info.title ?? "",
            directory: info.location.directory ?? ctx.location.directory, source, ...note,
          })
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
      if (!source || !worth(source, limits).note || seen.get(sessionID)?.has(messageID)) return
      let ids = seen.get(sessionID)
      if (!ids) seen.set(sessionID, ids = new Set())
      ids.add(messageID)
      lastCreated = Math.max(Date.now(), lastCreated + 1)
      const created = lastCreated
      failures.delete(sessionID)
      setImmediate(() => { void generate(sessionID, messageID, source, created) })
    })
    // The temporary listening Session sends the prompt and the recording only: no agent prompt and no tools.
    const listener = await ctx.session.hook("generate", event => {
      if (!temporary.has(event.sessionID)) return
      event.system.splice(0, event.system.length, { type: "text", text: SPEECH_SYSTEM })
      for (const name of Object.keys(event.tools)) delete event.tools[name]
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
          listening.delete(sessionID)
          failures.delete(sessionID)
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
      // Each job removes its temporary Session before it settles.
      await Promise.all(jobs)
      await Promise.all([prompt.dispose(), listener.dispose(), context.dispose(), rpc.dispose()])
    }
  }
}

export default define({ id: "opencode-langbar", setup: setupServer() })
