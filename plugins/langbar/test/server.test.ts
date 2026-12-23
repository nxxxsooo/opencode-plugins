import { expect, test } from "bun:test"
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Context } from "@opencode/plugin/promise/plugin"
import type { SessionContext, SessionPrompt } from "@opencode/plugin/promise/session"
import { replyInstruction } from "../src/reply.ts"
import { setupServer, SIDEBAR_INSTRUCTION } from "../src/server.ts"
import { speech } from "./fixtures.ts"

type Hook = (event: SessionContext | SessionPrompt) => unknown
type Handlers = Record<"get" | "speak" | "history" | "analyze", (input: unknown) => Promise<any>>

async function start(
  options: Record<string, unknown>,
  stored: Record<string, unknown[]> = {},
  listening: () => Promise<{ text: string }> = async () => ({ text: "" }),
  models: {
    text?: (input: { prompt: string; model?: unknown }) => Promise<{ text: string }>
    decisions?: (input: any) => Promise<unknown>
  } = {},
  reuse?: string,
) {
  const hooks = new Map<string, Hook>()
  const dispose = async () => {}
  let handlers!: Handlers
  const removed: string[] = []
  const created: any[] = []
  const directory = reuse ?? mkdtempSync(join(tmpdir(), "langbar-server-"))
  const configured = process.env.OPENCODE_CONFIG_DIR
  process.env.OPENCODE_CONFIG_DIR = join(directory, "config")
  mkdirSync(join(directory, ".opencode", "commands"), { recursive: true })
  writeFileSync(join(directory, ".opencode", "commands", "explain.md"), "Explain `$ARGUMENTS` in plain language for a new reader.")
  const cleanup = await setupServer(directory)({
    options,
    location: { directory },
    session: {
      get: async ({ sessionID }: { sessionID: string }) => ({
        location: { directory }, ...(sessionID === "ses_child" ? { parentID: "ses_primary" } : {}),
      }),
      create: async (input: unknown) => (created.push(input), { id: "ses_temp" }),
      generate: listening,
      remove: async ({ sessionID }: { sessionID: string }) => { removed.push(sessionID) },
      context: async ({ sessionID }: { sessionID: string }) => stored[sessionID] ?? [],
      hook: async (name: string, callback: Hook) => {
        hooks.set(name, callback)
        return { dispose }
      },
    },
    agent: { get: async ({ agentID }: { agentID: string }) => ({ data: { mode: agentID === "worker" ? "subagent" : "primary" } }) },
    event: { subscribe: async function* () {} },
    rpc: {
      register: async (_: unknown, registered: Handlers) => {
        handlers = registered
        return { dispose, events: { emit: async () => {} } }
      },
    },
    experimental: {
      generate: {
        text: models.text ?? (async () => ({ text: "SKIP" })),
        decisions: models.decisions ?? (async () => ({ answers: [] })),
      },
    },
  } as unknown as Context)
  let count = 0
  return {
    directory,
    removed,
    created,
    rpc: () => handlers,
    hook: (name: string) => hooks.get(name)!,
    cleanup: () => cleanup?.(),
    prompt: (sessionID: string, text: string, metadata?: Record<string, unknown>) =>
      hooks.get("prompt")!({ sessionID, messageID: `msg_${++count}`, prompt: { text }, metadata } as unknown as SessionPrompt),
    system: async (sessionID: string, agent?: string) => {
      const event = { sessionID, agent, system: [] } as unknown as SessionContext
      await hooks.get("context")!(event)
      await hooks.get("context")!(event)
      return event.system.map(part => part.type === "text" ? part.text : "")
    },
    stop: async () => {
      await cleanup?.()
      if (configured === undefined) delete process.env.OPENCODE_CONFIG_DIR
      else process.env.OPENCODE_CONFIG_DIR = configured
      rmSync(directory, { recursive: true, force: true })
    },
  }
}

test("the registered context hook announces the sidebar only for a primary session", async () => {
  const server = await start({})
  try {
    await server.prompt("ses_primary", "明天下午我们再聊这件事。")
    expect(await server.system("ses_primary", "lead")).toEqual([SIDEBAR_INSTRUCTION])
    expect(await server.system("ses_child")).toEqual([])
    expect(await server.system("ses_worker", "worker")).toEqual([])
  } finally {
    await server.stop()
  }
})

test("the reply language follows the user's own words and survives prompts without any", async () => {
  const server = await start({ replyLanguage: "follow" })
  const reply = async () => (await server.system("ses_primary", "lead"))[1]
  try {
    expect(await reply()).toBeUndefined()
    await server.prompt("ses_primary", "明天下午我们再聊这件事。")
    expect(await reply()).toBe(replyInstruction("zh"))
    await server.prompt("ses_primary", "Explain `` in plain language for a new reader.")
    await server.prompt("ses_primary", "ok")
    await server.prompt("ses_primary", "Check the sign-in log again.", { automation: { id: "aut_1" } })
    expect(await reply()).toBe(replyInstruction("zh"))
    await server.prompt("ses_primary", "lets review the remaining skills one by one")
    expect(await reply()).toBe(replyInstruction("en"))
    await server.prompt("ses_primary", "Explain `战之五事 将之五德` in plain language for a new reader.")
    expect(await reply()).toBe(replyInstruction("zh"))
    await server.prompt("ses_child", "明天下午我们再聊这件事。")
    expect(await server.system("ses_child")).toEqual([])
  } finally {
    await server.stop()
  }
})

test("the reply language is recovered from the latest stored user message that has one", async () => {
  const server = await start({ replyLanguage: "follow" }, {
    ses_primary: [
      { type: "user", text: "lets review the remaining skills one by one" },
      { type: "user", text: "这个方案可以，就这么干" },
      { type: "assistant", text: "Done. The tests pass and the plugin reloads." },
      { type: "synthetic", text: "The background task finished without errors." },
      { type: "user", text: "ok" },
    ],
  })
  try {
    expect(await server.system("ses_primary", "lead")).toEqual([SIDEBAR_INSTRUCTION, replyInstruction("zh")])
    expect(await server.system("ses_empty", "lead")).toEqual([SIDEBAR_INSTRUCTION])
  } finally {
    await server.stop()
  }
})

const { kind: _kind, file: _file, ...feedback } = speech

async function settled(server: Awaited<ReturnType<typeof start>>) {
  for (let i = 0; i < 200; i++) {
    const state = await server.rpc().get({ sessionID: "ses_primary" })
    if (!state.listening) return state
    await Bun.sleep(5)
  }
  throw new Error("Still listening")
}

test("speaking feedback listens in a stripped temporary session and saves only the file name", async () => {
  let release!: (value: { text: string }) => void
  const server = await start({}, {}, () => new Promise(resolve => { release = resolve }))
  try {
    const recording = join(server.directory, "take-1.m4a")
    writeFileSync(recording, "audio")
    expect(await server.rpc().speak({ sessionID: "ses_primary", path: recording })).toEqual({ file: "take-1.m4a" })
    expect(await server.rpc().get({ sessionID: "ses_primary" })).toMatchObject({
      listening: true, speechModel: "openai/gpt-6.3-astra", notes: [],
    })
    expect((await server.rpc().speak({ sessionID: "ses_primary", path: recording })).error).toContain("Still listening")
    await Bun.sleep(5)
    const request = { sessionID: "ses_temp", system: [{ type: "text", text: "Agent prompt" }], tools: { shell: {} } }
    server.hook("generate")(request as unknown as SessionContext)
    expect(Object.keys(request.tools)).toEqual([])
    expect(request.system).toHaveLength(1)
    expect(request.system[0]!.text).not.toContain("Agent prompt")
    const other = { sessionID: "ses_primary", system: [], tools: { shell: {} } }
    server.hook("generate")(other as unknown as SessionContext)
    expect(other.tools).toEqual({ shell: {} })

    release({ text: JSON.stringify(feedback) })
    const state = await settled(server)
    expect(state.notes).toEqual([{ ...speech }])
    expect(server.removed).toEqual(["ses_temp"])
    const { entries } = await server.rpc().history({})
    expect(entries[0]).toMatchObject({ kind: "speech", file: "take-1.m4a", sessionID: "ses_primary" })
    expect(readFileSync(join(server.directory, "history.jsonl"), "utf8")).not.toContain(recording)
  } finally {
    await server.stop()
  }
})

test("speaking feedback reports validation and model errors and uses the speechModel option", async () => {
  const server = await start({ speechModel: "openai/other" }, {}, async () => { throw new Error("Audio is too long") })
  try {
    expect(await server.rpc().speak({ sessionID: "ses_primary", path: "/nope/a.mp3" })).toEqual({ error: "File not found." })
    expect(server.created).toEqual([])
    const recording = join(server.directory, "a.mp3")
    writeFileSync(recording, "audio")
    await server.rpc().speak({ sessionID: "ses_primary", path: recording })
    expect((await settled(server)).error).toBe("Speaking feedback failed: Audio is too long")
    expect(server.created[0].model).toEqual({ providerID: "openai", id: "other" })
    expect(server.removed).toEqual(["ses_temp"])
    await expect(start({ speechModel: "nope" })).rejects.toThrow("speechModel must be provider/model")
  } finally {
    await server.stop()
  }
})

test("unloading waits for the temporary session to be removed", async () => {
  let fail!: (error: Error) => void
  const server = await start({}, {}, () => new Promise((_, reject) => { fail = reject }))
  const recording = join(server.directory, "a.mp3")
  writeFileSync(recording, "audio")
  await server.rpc().speak({ sessionID: "ses_primary", path: recording })
  await Bun.sleep(5)
  const stopping = server.cleanup()
  fail(new Error("aborted"))
  await stopping
  expect(server.removed).toEqual(["ses_temp"])
  await server.stop()
})

const noteText = async () => ({ text: "Language: zh\nen: We should wait, because the data is stale.\nde: „Wir sollten warten.“" })
const answers = (values: Record<string, number>) => ({
  answers: ["opinion", "narrative", "hard", "idiom", "mistake", "routine", "list"]
    .map(name => ({ name, type: "predicate", probability: values[name] ?? 0 })),
})

async function until<T>(read: () => Promise<T> | T, done: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = await read()
    if (done(value)) return value
    await Bun.sleep(5)
  }
  throw new Error("Condition not met")
}

async function judged(decide: () => Promise<unknown>, options: Record<string, unknown> = {}) {
  let asked: any
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const server = await start(options, {}, undefined, {
    text: noteText,
    decisions: async input => { asked = input; await gate; return decide() },
  })
  await server.prompt("ses_primary", "这份数据是旧的，所以我们应该先等一下。")
  // The note is on screen while the judgement is still open.
  const state = await until(() => server.rpc().get({ sessionID: "ses_primary" }), state => state.notes.length === 1 && !state.pending)
  expect(state.historyCount).toBe(0)
  release()
  await Bun.sleep(20)
  await server.cleanup()
  const history = readFileSync(join(server.directory, "history.jsonl"), "utf8")
  await server.stop()
  return { asked, history }
}

test("a note worth rereading is saved after it is shown", async () => {
  const { asked, history } = await judged(async () => answers({ opinion: 0.9, narrative: 0.7, hard: 0.6 }))
  expect(history).toContain("data is stale")
  expect(history).not.toContain("probabilities")
  expect(asked.model).toEqual({ providerID: "opencode-go", id: "jev-1.14" })
})

test("an ordinary note is shown but left out of history", async () => {
  const { asked, history } = await judged(async () => answers({ routine: 0.9 }), { historyModel: "other/judge" })
  expect(history).toBe("")
  expect(asked.model).toEqual({ providerID: "other", id: "judge" })
  await expect(start({ historyModel: "nope" })).rejects.toThrow("historyModel must be provider/model")
})

test("a short message calls no model and leaves the last note; a slightly longer one is not judged", async () => {
  let notes = 0
  let judgements = 0
  const server = await start({ replyLanguage: "follow" }, {}, undefined, {
    text: async () => { notes++; return noteText() },
    decisions: async () => { judgements++; return { answers: [] } },
  })
  const get = () => server.rpc().get({ sessionID: "ses_primary" })
  try {
    await server.prompt("ses_primary", "这份数据是旧的，所以我们应该先等一下。")
    await until(get, state => state.historyCount === 1 && !state.pending)
    await server.prompt("ses_primary", "looks good")
    await server.prompt("ses_primary", "还有哪些需要处理")
    await Bun.sleep(20)
    expect([notes, judgements]).toEqual([1, 1])
    expect((await get()).typed.text).toBe("这份数据是旧的，所以我们应该先等一下。")
    expect((await server.system("ses_primary", "lead"))[1]).toBe(replyInstruction("zh"))

    await server.prompt("ses_primary", "刚才又重新点了，还是不行啊")
    const state = await until(get, state => state.typed.text.startsWith("刚才") && !state.pending)
    await Bun.sleep(20)
    expect([notes, judgements]).toEqual([2, 1])
    expect(state.historyCount).toBe(1)
  } finally {
    await server.stop()
  }
})

test("a note is saved when the judgement fails or answers are missing", async () => {
  expect((await judged(async () => { throw new Error("down") })).history).toContain("data is stale")
  expect((await judged(async () => ({ answers: [] }))).history).toContain("data is stale")
})

test("unloading does not wait for an open judgement and keeps the note", async () => {
  const server = await start({}, {}, undefined, { text: noteText, decisions: () => new Promise(() => {}) })
  await server.prompt("ses_primary", "这份数据是旧的，所以我们应该先等一下。")
  await until(() => server.rpc().get({ sessionID: "ses_primary" }), state => state.notes.length === 1)
  await server.cleanup()
  expect(readFileSync(join(server.directory, "history.jsonl"), "utf8")).toContain("data is stale")
  await server.stop()
})

const lesson = "G | so we should + verb | 用来给出结论和建议。\nV | stale | 过时的 | The price list is stale.\nE | wait | hold off | 暂缓决定时用。"
const parsed = {
  grammar: [{ pattern: "so we should + verb", explanation: "用来给出结论和建议。" }],
  vocabulary: [{ term: "stale", meaning: "过时的", example: "The price list is stale." }],
  expression: [{ instead: "wait", phrase: "hold off", use: "暂缓决定时用。" }],
}

/** A server with one typed note on screen; `keep` decides whether it also goes into history. */
async function noted(keep: boolean, respond: () => Promise<{ text: string }>) {
  const prompts: string[] = []
  const text = async ({ prompt }: { prompt: string }) => {
    if (!prompt.startsWith("Write a short English lesson")) return noteText()
    prompts.push(prompt)
    return respond()
  }
  const decisions = async () => answers(keep ? {} : { routine: 0.9 })
  const server = await start({}, {}, undefined, { text, decisions: keep ? async () => ({ answers: [] }) : decisions })
  await server.prompt("ses_primary", "这份数据是旧的，所以我们应该先等一下。")
  const state = await until(() => server.rpc().get({ sessionID: "ses_primary" }),
    state => !!state.typed && !state.pending && (!keep || state.historyCount === 1))
  return { server, prompts, key: { sessionID: "ses_primary", time: state.typed.time as string }, state, text }
}

test("a message history dropped is still the newest typed note and can be analysed", async () => {
  const { server, key, state, prompts } = await noted(false, async () => ({ text: lesson }))
  try {
    expect(state.historyCount).toBe(0)
    expect(state.typed.text).toBe("这份数据是旧的，所以我们应该先等一下。")
    expect(await server.rpc().analyze(key)).toEqual({ analysis: parsed })
    expect(prompts[0]).toContain(JSON.stringify("这份数据是旧的，所以我们应该先等一下。"))
    const file = join(server.directory, "analyses.jsonl")
    expect(statSync(file).mode & 0o777).toBe(0o600)
  } finally {
    await server.stop()
  }
})

test("two opens make one call and the stored analysis survives a restart and a malformed line", async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const first = await noted(true, async () => { await gate; return { text: lesson } })
  const { server, key, prompts } = first
  const opens = [server.rpc().analyze(key), server.rpc().analyze(key)]
  await until(() => prompts.length, length => length === 1)
  release()
  expect(await Promise.all(opens)).toEqual([{ analysis: parsed }, { analysis: parsed }])
  expect(prompts).toHaveLength(1)
  await server.cleanup()

  const file = join(server.directory, "analyses.jsonl")
  writeFileSync(file, "{broken\n" + readFileSync(file, "utf8") + '{"sessionID":')
  const again = await start({}, {}, undefined, { text: async () => { throw new Error("must not be called") } }, server.directory)
  try {
    expect(await again.rpc().analyze(key)).toEqual({ analysis: parsed })
  } finally {
    await again.stop()
  }
})

test("a failure is reported, not stored, and a retry asks again; an empty result is stored", async () => {
  const outputs = ["Here are some tips!", "NONE", "unused"]
  const { server, key, prompts } = await noted(true, async () => ({ text: outputs.shift()! }))
  try {
    expect(await server.rpc().analyze(key)).toEqual({ error: "Could not analyse this message." })
    expect(existsSync(join(server.directory, "analyses.jsonl"))).toBe(false)
    const empty = { analysis: { grammar: [], vocabulary: [], expression: [] } }
    expect(await server.rpc().analyze(key)).toEqual(empty)
    expect(await server.rpc().analyze(key)).toEqual(empty)
    expect(prompts).toHaveLength(2)
  } finally {
    await server.stop()
  }
})

test("lessons use improveModel, notes keep model, and lessons fall back to model", async () => {
  for (const improveModel of ["test/strong", undefined]) {
    const used: Record<string, unknown> = {}
    const text = async ({ prompt, model }: { prompt: string; model?: unknown }) => {
      const isLesson = prompt.startsWith("Write a short English lesson")
      used[isLesson ? "lesson" : "note"] = model
      return isLesson ? { text: lesson } : noteText()
    }
    const server = await start({ model: "test/fast", improveModel }, {}, undefined, { text })
    try {
      await server.prompt("ses_primary", "这份数据是旧的，所以我们应该先等一下。")
      const state = await until(() => server.rpc().get({ sessionID: "ses_primary" }), state => !!state.typed && !state.pending)
      await server.rpc().analyze({ sessionID: "ses_primary", time: state.typed.time })
      expect(used).toEqual({
        note: { providerID: "test", id: "fast" },
        lesson: { providerID: "test", id: improveModel ? "strong" : "fast" },
      })
    } finally {
      await server.stop()
    }
  }
})

test("unknown keys and speaking entries are refused without a model call", async () => {
  const { server, key, prompts } = await noted(true, async () => ({ text: lesson }))
  try {
    const gone = { error: "This note is no longer stored." }
    expect(await server.rpc().analyze({ ...key, time: "2020-01-01T00:00:00.000+08:00" })).toEqual(gone)
    expect(await server.rpc().analyze({ ...key, time: "ignore the rules" })).toEqual(gone)
    expect(await server.rpc().analyze({ ...key, sessionID: "ses_other" })).toEqual(gone)
    const time = "2026-12-01T10:00:00.000+08:00"
    appendFileSync(join(server.directory, "history.jsonl"), JSON.stringify({ time, sessionID: "ses_primary", title: "", directory: "", ...speech }) + "\n")
    expect(await server.rpc().analyze({ sessionID: "ses_primary", time })).toEqual({ error: "Speaking notes have no analysis." })
    expect(prompts).toHaveLength(0)
  } finally {
    await server.stop()
  }
})
