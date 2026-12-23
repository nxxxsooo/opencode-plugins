import { afterAll, expect, mock, test } from "bun:test"

// Drives the real desktop panel with a stand-in host: nodes are plain objects and RPC answers are queued.
type Node = { type: string; props: Record<string, any>; children: any[] }
const node = (type: string, props: Record<string, any> = {}, children: any[] = []): Node => ({ type, props, children })
const ui = new Proxy({}, {
  get: (_, type: string) => (first?: any, second?: any) =>
    type === "text" ? node(type, second, [first])
      : type === "icon" || type === "loader" ? node(type, first)
        : node(type, first, second ?? []),
})
mock.module("@opencode/ui", () => ({ default: ui }))
mock.module("@opencode/plugin", () => ({ default: { defineWindow: (setup: unknown) => setup } }))
const deferred: (() => void)[] = []
;(globalThis as any).task = { defer: (run: () => void) => deferred.push(run) }
afterAll(() => { delete (globalThis as any).task })

const path = "../gui/init.ts"
const setup = (await import(path)).default as (ctx: any) => void

const empty = { grammar: [], vocabulary: [], expression: [] }
const lesson = (head: string) => ({ ...empty, grammar: [{ pattern: head, explanation: "说明。" }] })
const older = {
  time: "2026-12-01T09:00:00.000+08:00", sessionID: "ses_old", title: "Old chat", directory: "/w",
  source: "旧消息", translations: [{ language: "en", text: "An old message." }],
}
const spoken = {
  time: "2026-12-02T09:00:00.000+08:00", sessionID: "ses_old", title: "Talk", directory: "/w", kind: "speech",
  file: "a.wav", overall: "Fine.", strength: "Clear.", pausing: [], pronunciation: [], practice: "Again.",
}

function panel() {
  let spec: any
  const signal = { Fire: () => {}, Connect: () => {}, Version: () => 0 }
  const editor = { Text: () => "", SetText: () => {}, Changed: signal, Version: () => 0 }
  const asked: { sessionID: string; time: string; answer: (output: object) => void }[] = []
  const state: any = { pending: false, historyCount: 2, notes: [] }
  const server = {
    OnEvent: (name: string) => ({ Connect: (run: (event: unknown) => void) => { if (name.startsWith("rpc.")) server.update = run } }),
    update: (_: unknown) => {},
    Connected: signal,
    IsLocal: () => true,
    RpcAsync: (_: string, method: string, input: any) => {
      const reply = (output: object) => ({ ok: true, json: { output } })
      if (method === "get") return Promise.resolve(reply(structuredClone(state)))
      if (method === "history") return Promise.resolve(reply({ entries: [older, spoken] }))
      return new Promise(resolve => asked.push({ ...input, answer: (output: object) => resolve(reply(output)) }))
    },
  }
  const services: Record<string, unknown> = {
    Server: server, Servers: { Endpoint: () => undefined }, Sessions: { Get: () => undefined, Routed: () => ({ id: "ses_now" }) },
    Workspace: {}, Layout: { OpenPanel: () => {} },
  }
  setup({
    GetService: (name: string) => services[name], CreateSignal: () => signal, CreateEditor: () => ({ ...editor }),
    AddPanel: (added: unknown) => { spec = added }, AddCommand: () => {},
  })
  const view = { Handler: (run: unknown) => run, Memo: (_: string, __: string, run: () => unknown) => run() }
  async function settle() {
    for (let i = 0; i < 5; i++) {
      for (const run of deferred.splice(0)) run()
      await Bun.sleep(0)
    }
  }
  const all = (tree: any): Node[] => !tree ? [] : [tree, ...(tree.children ?? []).flatMap((child: any) => typeof child === "object" ? all(child) : [])]
  const render = (active = true) => all(spec.render(view, { sessionId: "ses_now", directory: "/w", active }))
  async function draw(active = true) {
    render(active)
    await settle()
    const nodes = render(active)
    await settle()
    return nodes
  }
  return {
    state, asked, draw,
    text: async (active = true) => (await draw(active))
      .flatMap(item => [...(item.type === "text" ? item.children : []), item.type === "badge" ? item.props.text : undefined]).filter(Boolean).join("\n"),
    async tab(value: string) {
      (await draw()).find(item => item.type === "tabs")!.props.onChange({ value })
      await settle()
      await draw()
    },
    async press(key: string) {
      const found = (await draw()).find(item => item.props?.key === key)
      expect(found).toBeDefined()
      found!.props.onPress()
      await settle()
    },
    async buttons() { return (await draw()).filter(item => item.type === "button").map(item => item.props.key) },
    async update() {
      server.update({ data: { sessionID: "ses_now" } })
      await settle()
    },
  }
}

const first = { time: "2026-12-23T10:00:00.000+08:00", text: "第一条" }
const second = { time: "2026-12-23T10:05:00.000+08:00", text: "第二条" }

test("the latest message is analysed, a new one follows while the tab stays open, and each only once", async () => {
  const app = panel()
  app.state.typed = first
  await app.draw()
  expect(app.asked).toHaveLength(0)
  await app.tab("improve")
  expect(await app.text()).toContain("Analysing…")
  expect(app.asked.map(item => [item.sessionID, item.time])).toEqual([["ses_now", first.time]])
  app.asked[0]!.answer({ analysis: lesson("first pattern") })
  expect(await app.text()).toContain("first pattern")
  app.state.typed = second
  await app.update()
  expect(await app.text(false)).toContain("第二条")
  await app.tab("latest")
  await app.tab("improve")
  expect(app.asked.map(item => item.time)).toEqual([first.time, second.time])
})

test("a tab that is not selected asks for nothing", async () => {
  const app = panel()
  await app.draw()
  await app.tab("improve")
  app.state.typed = first
  await app.update()
  await app.draw(false)
  expect(app.asked).toHaveLength(0)
  await app.draw(true)
  expect(app.asked).toHaveLength(1)
})

test("a late result never shows under another message", async () => {
  const app = panel()
  app.state.typed = first
  await app.draw()
  await app.tab("improve")
  app.state.typed = second
  await app.update()
  await app.draw()
  expect(app.asked.map(item => item.time)).toEqual([first.time, second.time])
  app.asked[0]!.answer({ analysis: lesson("first pattern") })
  const shown = await app.text()
  expect(shown).toContain("Analysing…")
  expect(shown).not.toContain("first pattern")
})

test("no typed note, an empty result, and an error with Retry", async () => {
  const app = panel()
  await app.draw()
  await app.tab("improve")
  expect(await app.text()).toContain("No typed message in this session yet.")
  app.state.typed = first
  await app.update()
  await app.draw()
  app.asked[0]!.answer({ error: "Could not analyse this message." })
  expect(await app.text()).toContain("Could not analyse this message.")
  expect(app.asked).toHaveLength(1)
  await app.press("analyse-retry")
  expect(app.asked).toHaveLength(2)
  app.asked[1]!.answer({ analysis: empty })
  expect(await app.text()).toContain("Nothing worth adding for this message.")
  await app.tab("improve")
  expect(app.asked).toHaveLength(2)
})

test("History opens an older entry in Improve and goes back; speaking entries have no button", async () => {
  const app = panel()
  app.state.typed = first
  await app.draw()
  await app.tab("history")
  await app.press("entry-0")
  expect(await app.text()).not.toContain("Analysing…")
  expect(app.asked).toHaveLength(0)
  await app.press("improve")
  expect(await app.text()).toContain("Older note: 2026-12-01 09:00 · Old chat")
  expect(app.asked.map(item => [item.sessionID, item.time])).toEqual([["ses_old", older.time]])
  await app.press("newest")
  expect(await app.text()).not.toContain("Older note")
  expect(app.asked.at(-1)!.time).toBe(first.time)
  await app.tab("history")
  await app.press("entry-1")
  expect(await app.buttons()).not.toContain("improve")
})

test("the clearer Chinese version comes before the English points, and alone is not an empty result", async () => {
  const app = panel()
  app.state.typed = first
  await app.draw()
  await app.tab("improve")
  app.asked[0]!.answer({ analysis: { ...lesson("first pattern"), tidy: "说得更清楚的一条" } })
  const shown = await app.text()
  expect(shown).toContain("CN\n说得更清楚的一条")
  expect(shown.indexOf("说得更清楚的一条")).toBeLessThan(shown.indexOf("first pattern"))
  app.state.typed = second
  await app.update()
  await app.draw()
  app.asked[1]!.answer({ analysis: { ...empty, tidy: "第二条，更清楚" } })
  expect(await app.text()).toContain("第二条，更清楚")
  expect(await app.text()).not.toContain("Nothing worth adding")
})
