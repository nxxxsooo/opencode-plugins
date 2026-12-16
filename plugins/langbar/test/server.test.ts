import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Context } from "@opencode/plugin/promise/plugin"
import type { SessionContext, SessionPrompt } from "@opencode/plugin/promise/session"
import { replyInstruction } from "../src/reply.ts"
import { setupServer, SIDEBAR_INSTRUCTION } from "../src/server.ts"

type Hook = (event: SessionContext | SessionPrompt) => unknown

async function start(options: Record<string, unknown>, stored: Record<string, unknown[]> = {}) {
  const hooks = new Map<string, Hook>()
  const dispose = async () => {}
  const directory = mkdtempSync(join(tmpdir(), "langbar-server-"))
  const configured = process.env.OPENCODE_CONFIG_DIR
  process.env.OPENCODE_CONFIG_DIR = join(directory, "config")
  mkdirSync(join(directory, ".opencode", "commands"), { recursive: true })
  writeFileSync(join(directory, ".opencode", "commands", "explain.md"), "Explain `$ARGUMENTS` in plain language for a new reader.")
  const cleanup = await setupServer(directory)({
    options,
    location: { directory },
    session: {
      get: async ({ sessionID }: { sessionID: string }) => sessionID === "ses_child" ? { parentID: "ses_primary" } : {},
      context: async ({ sessionID }: { sessionID: string }) => stored[sessionID] ?? [],
      hook: async (name: string, callback: Hook) => {
        hooks.set(name, callback)
        return { dispose }
      },
    },
    agent: { get: async ({ agentID }: { agentID: string }) => ({ data: { mode: agentID === "worker" ? "subagent" : "primary" } }) },
    event: { subscribe: async function* () {} },
    rpc: { register: async () => ({ dispose, events: { emit: async () => {} } }) },
    experimental: { generate: { text: async () => ({ text: "SKIP" }) } },
  } as unknown as Context)
  let count = 0
  return {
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
