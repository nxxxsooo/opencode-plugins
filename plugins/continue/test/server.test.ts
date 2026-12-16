import { expect, test } from "bun:test";
import type { Context } from "@opencode/plugin/promise/plugin";
import { setup } from "../server/index.ts";

async function harness(options: Record<string, unknown> = { model: "test/model" }, known = true) {
  const hooks: Record<string, (event: any) => any> = {};
  const queue: any[] = [];
  let wake = () => {};
  let signal: AbortSignal;
  const h = {
    text: "Which database should I use?", answer: 0.95 as number | string, child: false,
    fail: false, calls: 0, gets: 0, reads: 0, nudges: [] as any[], message: "m",
    hold: undefined as undefined | Promise<void>,
    emit(type: string, data: object = {}) { queue.push({ type, data: { sessionID: "s", ...data } }); wake(); },
    hooks,
  };
  const hook = async (name: string, fn: any) => { hooks[name] = fn; return { dispose: async () => {} }; };
  const ctx = {
    options,
    session: {
      hook,
      get: async () => { h.gets++; return { parentID: h.child ? "parent" : undefined }; },
      context: async () => { h.reads++; return [{ id: h.message, type: "assistant", content: [{ type: "text", text: h.text }] }]; },
      synthetic: async (input: unknown) => { h.nudges.push(input); },
    },
    tool: { hook },
    experimental: { generate: { decisions: async () => {
      h.calls++; await h.hold; if (h.fail) throw Error("offline");
      return { answers: [typeof h.answer === "number" ? { type: "predicate", name: "blocked", probability: h.answer } : { type: "error", name: "blocked", reason: h.answer }] };
    } } },
    event: { subscribe: async function* (input: { signal: AbortSignal }) {
      signal = input.signal;
      signal.addEventListener("abort", () => wake(), { once: true });
      while (!signal.aborted) {
        if (queue.length) yield queue.shift();
        else await new Promise<void>(resolve => { wake = resolve; });
      }
    } },
  } as unknown as Context;
  const cleanup = await setup(ctx);
  if (known) hooks.prompt!({ sessionID: "s" });
  const flush = () => new Promise(resolve => setTimeout(resolve, 5));
  const end = async (id = "m") => {
    h.message = id;
    h.emit("session.step.ended", { assistantMessageID: id, finish: "stop" });
    h.emit("session.execution.succeeded");
    await flush();
  };
  return { ...h, h, cleanup, flush, end };
}

test("server-wide events do no I/O until this instance admits a prompt", async () => {
  const { h, end, cleanup } = await harness({ model: "p/m" }, false);
  h.emit("session.execution.started");
  h.hooks["execute.after"]!({ sessionID: "s", tool: "question", status: "error" });
  await end();
  expect(h.gets).toBe(0);
  expect(h.reads).toBe(0);
  expect(h.calls).toBe(0);
  expect(h.nudges).toHaveLength(0);
  h.hooks.prompt!({ sessionID: "s" });
  await end("m2");
  expect(h.reads).toBe(1);
  expect(h.calls).toBe(1);
  expect(h.nudges).toHaveLength(1);
  await cleanup();
});

test("injection uses actual hook and cached parent lookup", async () => {
  const { h, cleanup } = await harness();
  const event = { sessionID: "s", tools: {}, system: [] as unknown[] };
  await h.hooks.context!(event);
  expect(h.gets).toBe(0);
  event.tools = { question: {} };
  await h.hooks.context!(event);
  await h.hooks.context!({ ...event, system: [] });
  expect(event.system).toHaveLength(1);
  expect(h.gets).toBe(1);
  h.child = true;
  const child = { ...event, sessionID: "child", system: [] };
  await h.hooks.context!(child);
  expect(child.system).toHaveLength(0);
  await cleanup();
});
test("confirmed hit nudges exactly once, with synthetic steer/resume; cap resets on prompt", async () => {
  const { h, end, flush, cleanup } = await harness();
  await end();
  h.emit("session.execution.succeeded");
  await flush();
  await end("m2");
  expect(h.calls).toBe(1);
  expect(h.nudges).toHaveLength(1);
  expect(h.nudges[0]).toMatchObject({ sessionID: "s", delivery: "steer", resume: true });
  h.hooks.prompt!({ sessionID: "s" });
  await end("m3");
  expect(h.nudges).toHaveLength(2);
  await cleanup();
});
test("prefilter miss, question used, child, absent model and zero cap skip model", async () => {
  for (const mode of ["prefilter", "question", "child", "disabled", "zero"]) {
    const { h, end, cleanup } = await harness(mode === "disabled" ? {} : { model: "p/m", maxNudges: mode === "zero" ? 0 : 1 });
    if (mode === "prefilter") h.text = "All done.";
    if (mode === "child") h.child = true;
    if (mode === "question") h.hooks["execute.after"]!({ sessionID: "s", tool: "question", status: "completed" });
    await end();
    expect(h.calls).toBe(0);
    expect(h.nudges).toHaveLength(0);
    await cleanup();
  }
});
test("dismissal error survives execution boundaries until a real prompt", async () => {
  const { h, end, cleanup } = await harness();
  h.hooks["execute.after"]!({ sessionID: "s", tool: "question", status: "error" });
  h.emit("session.execution.started");
  await end();
  expect(h.calls).toBe(0);
  h.hooks.prompt!({ sessionID: "s" });
  await end("m2");
  expect(h.nudges).toHaveLength(1);
  await cleanup();
});
test("interrupt/failure/start/delete cancel an in-flight check", async () => {
  for (const type of ["session.execution.interrupted", "session.execution.failed", "session.execution.started", "session.deleted"]) {
    const { h, end, flush, cleanup } = await harness();
    let release!: () => void;
    h.hold = new Promise<void>(resolve => { release = resolve; });
    await end();
    expect(h.calls).toBe(1);
    h.emit(type);
    await flush();
    release();
    await flush();
    expect(h.nudges).toHaveLength(0);
    await cleanup();
  }
});
test("model error, error answer and low probability never nudge", async () => {
  for (const answer of ["error", "refused", 0.2, 0.79] as const) {
    const { h, end, cleanup } = await harness();
    h.fail = answer === "error";
    h.answer = answer;
    await end();
    expect(h.calls).toBe(1);
    expect(h.nudges).toHaveLength(0);
    await cleanup();
  }
});
