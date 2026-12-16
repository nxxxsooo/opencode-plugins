import { define, type Context } from "@opencode/plugin/promise/plugin";
import type { SessionPrompt } from "@opencode/plugin/promise/session";
import { Closer, looksOpen, parseOptions, shouldInject } from "./closer.ts";
import { blocked, nudge, rule } from "./rule.ts";

type SessionID = SessionPrompt["sessionID"];
const THRESHOLD = 0.8;

export async function setup(ctx: Context) {
  const options = parseOptions(ctx.options);
  const state = new Closer();
  const aborter = new AbortController();
  const parents = new Map<string, Promise<boolean>>();
  const primary = (sessionID: SessionID) => {
    let result = parents.get(sessionID);
    if (!result) {
      result = ctx.session.get({ sessionID }).then(info => !info.parentID);
      parents.set(sessionID, result);
      void result.catch(() => parents.delete(sessionID));
    }
    return result;
  };
  const registrations = [
    await ctx.session.hook("prompt", event => { state.prompt(event.sessionID); }),
    await ctx.session.hook("context", async event => {
      if (!options.inject || !Object.hasOwn(event.tools, options.questionTool)) return;
      if (shouldInject(options, event.tools, await primary(event.sessionID)))
        event.system.push({ type: "text", text: rule(options.questionTool) });
    }),
    await ctx.tool.hook("execute.after", event => {
      if (event.tool === options.questionTool) state.question(event.sessionID, event.status === "error");
    }),
  ];
  async function succeeded(sessionID: SessionID) {
    if (!options.model) return;
    const messageID = state.claim(sessionID, options.maxNudges);
    if (!messageID) return;
    try {
      if (!await primary(sessionID)) return;
      const messages = await ctx.session.context({ sessionID });
      const message = messages.findLast(item => item.type === "assistant");
      if (!message || message.id !== messageID || message.type !== "assistant") return;
      const text = message.content.filter(part => part.type === "text").map(part => part.text).join("\n");
      if (!looksOpen(text) || !state.current(sessionID, messageID, options.maxNudges) || aborter.signal.aborted) return;
      const split = options.model.indexOf("/");
      const result = await ctx.experimental.generate.decisions({
        model: { providerID: options.model.slice(0, split), id: options.model.slice(split + 1) } as
          Parameters<Context["experimental"]["generate"]["decisions"]>[0]["model"],
        input: [{ type: "text", text }],
        questions: [blocked],
      }, { signal: aborter.signal });
      const answer = result.answers.find(item => item.name === blocked.name);
      if (answer?.type !== "predicate" || answer.probability < THRESHOLD || aborter.signal.aborted) return;
      if (!state.consume(sessionID, messageID, options.maxNudges)) return;
      await ctx.session.synthetic({ sessionID, text: nudge(options.questionTool), delivery: "steer", resume: true });
    } catch (error) {
      console.warn(`[continue] Closure check or nudge failed; no retry: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  void (async () => {
    try {
      for await (const event of ctx.event.subscribe({ signal: aborter.signal })) {
        switch (event.type) {
          case "session.step.ended":
            state.ended(event.data.sessionID, event.data.assistantMessageID, event.data.finish);
            break;
          case "session.execution.succeeded":
            // Do not block interrupts or prompt admission behind model I/O.
            void succeeded(event.data.sessionID as SessionID);
            break;
          case "session.execution.started": state.clear(event.data.sessionID, true); break;
          case "session.execution.failed":
          case "session.execution.interrupted": state.clear(event.data.sessionID); break;
          case "session.deleted":
            state.delete(event.data.sessionID);
            parents.delete(event.data.sessionID);
            break;
        }
      }
    } catch {
      if (!aborter.signal.aborted) console.warn("[continue] Event stream failed.");
    }
  })();
  return async () => {
    aborter.abort();
    state.dispose();
    parents.clear();
    await Promise.all(registrations.map(registration => registration.dispose()));
  };
}

export default define({ id: "continue", setup });
