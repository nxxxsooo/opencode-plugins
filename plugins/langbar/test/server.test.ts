import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Context } from "@opencode/plugin/promise/plugin"
import type { SessionContext, SessionPrompt } from "@opencode/plugin/promise/session"
import { setupServer, SIDEBAR_INSTRUCTION } from "../src/server.ts"

test("the registered context hook announces the sidebar only for a primary session", async () => {
  const hooks = new Map<string, (event: SessionContext | SessionPrompt) => unknown>()
  const dispose = async () => {}
  const directory = mkdtempSync(join(tmpdir(), "langbar-server-"))
  const cleanup = await setupServer(directory)({
    options: {},
    session: {
      get: async ({ sessionID }: { sessionID: string }) => sessionID === "ses_child" ? { parentID: "ses_primary" } : {},
      hook: async (name: string, callback: (event: SessionContext | SessionPrompt) => unknown) => {
        hooks.set(name, callback)
        return { dispose }
      },
    },
    agent: { get: async ({ agentID }: { agentID: string }) => ({ data: { mode: agentID === "worker" ? "subagent" : "primary" } }) },
    event: { subscribe: async function* () {} },
    rpc: { register: async () => ({ dispose }) },
  } as unknown as Context)
  try {
    const primary = { sessionID: "ses_primary", agent: "lead", system: [] } as unknown as SessionContext
    const child = { sessionID: "ses_child", system: [] } as unknown as SessionContext
    const worker = { sessionID: "ses_worker", agent: "worker", system: [] } as unknown as SessionContext
    const context = hooks.get("context")!
    await context(primary)
    await context(primary)
    await context(child)
    await context(worker)
    expect(primary.system).toEqual([{ type: "text", text: SIDEBAR_INSTRUCTION }])
    expect(child.system).toEqual([])
    expect(worker.system).toEqual([])
  } finally {
    await cleanup?.()
    rmSync(directory, { recursive: true, force: true })
  }
})
