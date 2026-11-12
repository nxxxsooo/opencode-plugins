export interface Options {
  model?: string;
  maxNudges: number;
  questionTool: string;
  inject: boolean;
}

export function parseOptions(input: Record<string, unknown>): Options {
  const { model, maxNudges = 1, questionTool = "question", inject = true } = input;
  if (model !== undefined && (typeof model !== "string" || !/^[^/\s]+\/[^\s]+$/.test(model)))
    throw new Error("model must be a provider/id string");
  if (typeof maxNudges !== "number" || !Number.isSafeInteger(maxNudges) || maxNudges < 0)
    throw new Error("maxNudges must be a non-negative integer");
  if (typeof questionTool !== "string" || !questionTool.trim() || questionTool !== questionTool.trim())
    throw new Error("questionTool must be a non-empty, trimmed string");
  if (typeof inject !== "boolean") throw new Error("inject must be a boolean");
  return { model, maxNudges, questionTool, inject };
}

export function looksOpen(text: string): boolean {
  return /[?？][\s"'”’）)*`]*$|要不要|是否|需要我|你认可|下一步|待决|\b(?:let me know|if you want|would you like|should I|next steps|shall I)\b/i.test(text);
}

export function shouldInject(options: Options, tools: Record<string, unknown>, primary: boolean): boolean {
  return options.inject && primary && Object.hasOwn(tools, options.questionTool);
}

interface State {
  nudges: number;
  dismissed: boolean;
  asked: boolean;
  pending?: string;
  handled?: string;
}

export class Closer {
  private sessions = new Map<string, State>();
  isKnown(id: string): boolean { return this.sessions.has(id); }
  prompt(id: string) {
    const s = this.sessions.get(id) ?? { nudges: 0, dismissed: false, asked: false };
    this.sessions.set(id, s);
    s.nudges = 0;
    s.dismissed = false;
    s.asked = false;
    s.pending = undefined;
  }
  clear(id: string, started = false) {
    const s = this.sessions.get(id);
    if (!s) return;
    s.pending = undefined;
    if (started) s.asked = false;
  }
  question(id: string, error: boolean) {
    const s = this.sessions.get(id);
    if (!s) return;
    s.asked = true;
    if (error) s.dismissed = true;
  }
  ended(id: string, message: string, finish: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    s.pending = ["tool-calls", "error", "content-filter"].includes(finish) ? undefined : message;
  }
  claim(id: string, max: number): string | undefined {
    const s = this.sessions.get(id);
    if (!s) return;
    const message = s.pending;
    if (!message || s.asked || s.dismissed || s.nudges >= max || s.handled === message) return;
    s.handled = message;
    return message;
  }
  current(id: string, message: string, max: number): boolean {
    const s = this.sessions.get(id);
    return !!s && s.pending === message && !s.asked && !s.dismissed && s.nudges < max;
  }
  consume(id: string, message: string, max: number): boolean {
    const s = this.sessions.get(id);
    if (!s || !this.current(id, message, max)) return false;
    s.nudges++;
    s.pending = undefined;
    return true;
  }
  delete(id: string) { this.sessions.delete(id); }
  dispose() { this.sessions.clear(); }
}
