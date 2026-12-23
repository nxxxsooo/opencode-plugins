import { englishText } from "../gui/model.ts"
import type { HistoryEntry } from "./history.ts"

export const HISTORY_MODEL = "opencode-go/jev-1.14"
const TEXT_LIMIT = 4000
const TIMEOUT = 60 * 1000

export const QUESTIONS = [
  {
    type: "predicate" as const,
    name: "opinion",
    instructions: "In `typed`, the writer explains a view, a judgement, a problem or a proposal together with a reason, condition or contrast.",
  },
  {
    type: "predicate" as const,
    name: "narrative",
    instructions: "`typed` explains at some length what happened, how something works, or what the writer wants and why.",
  },
  {
    type: "predicate" as const,
    name: "hard",
    instructions: "An intermediate learner translating `typed` into English would struggle: it needs subordinate clauses, hedging, hypotheticals or a multi-step argument.",
  },
  {
    type: "predicate" as const,
    name: "idiom",
    instructions: "`english` contains at least one natural expression worth memorising, such as an idiom, phrasal verb or set phrase like 'blend in', 'what was I supposed to', 'it is meant to', 'end up'.",
  },
  {
    type: "predicate" as const,
    name: "mistake",
    instructions: "`typed` is written mainly in English, not Chinese, and has a grammar or word-choice mistake a learner should study. A missing apostrophe or article, or another minor slip, does not count.",
  },
  {
    type: "predicate" as const,
    name: "routine",
    instructions: "`typed` is only a short command, a simple question, a plain statement or a status remark.",
  },
  {
    type: "predicate" as const,
    name: "list",
    instructions: "`typed` is mainly a list of items or steps, or pasted material such as logs, commands, addresses, an announcement or a document.",
  },
]

export type Probabilities = Record<string, number>

export interface Judgement {
  keep: boolean
  probabilities?: Probabilities
  failed?: string
}

export type Model = { providerID: string; id: string }

export type Decide = (
  input: { model: Model; input: { type: "json"; value: any }[]; questions: typeof QUESTIONS },
  options: { signal: AbortSignal },
) => Promise<{ answers: readonly { name: string; type: string; probability?: number }[] }>

// Thresholds come from hand-labelled history entries.
export function keeps(p: Probabilities): boolean {
  if (p.list! >= 0.7) return false
  const complex = (p.opinion! + p.narrative! + p.hard!) / 3
  return complex >= 0.56 || p.mistake! >= 0.85 || (p.idiom! >= 0.85 && p.routine! < 0.5)
}

/** Speaking notes are always kept, and so is anything that could not be judged. */
export async function judge(decide: Decide, model: Model, entry: HistoryEntry, signal?: AbortSignal): Promise<Judgement> {
  if (entry.kind === "speech") return { keep: true }
  const limit = AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(signal ? [signal] : [])])
  let abort!: () => void
  const aborted = new Promise<never>((_, reject) => {
    abort = () => reject(limit.reason)
    if (limit.aborted) abort()
    else limit.addEventListener("abort", abort, { once: true })
  })
  try {
    const value = {
      ...(entry.source ? { typed: entry.source.slice(0, TEXT_LIMIT) } : {}),
      english: englishText(entry).slice(0, TEXT_LIMIT),
    }
    const result = await Promise.race([
      decide({ model, input: [{ type: "json", value }], questions: QUESTIONS }, { signal: limit }), aborted,
    ])
    const probabilities: Probabilities = {}
    for (const { name } of QUESTIONS) {
      const answer = result.answers.find(item => item.name === name)
      if (answer?.type !== "predicate" || typeof answer.probability !== "number") throw new Error(`No answer for ${name}`)
      probabilities[name] = answer.probability
    }
    return { keep: keeps(probabilities), probabilities }
  } catch (error) {
    return { keep: true, failed: String((error as Error)?.message ?? error).replace(/\s+/g, " ").slice(0, 200) }
  } finally {
    limit.removeEventListener("abort", abort)
  }
}
