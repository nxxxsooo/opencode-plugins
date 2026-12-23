import { afterEach, beforeEach, expect, test } from "bun:test"
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { filterHistory } from "../src/filter-history.ts"
import type { HistoryEntry } from "../src/history.ts"
import { judge, keeps, QUESTIONS, type Decide } from "../src/keep.ts"
import { speech } from "./fixtures.ts"

const model = { providerID: "test", id: "judge" }
const base = { time: "2026-12-23T09:12:00+08:00", sessionID: "ses_one", title: "", directory: "" }
const typed = (english: string): HistoryEntry => ({
  ...base, source: english,
  translations: [{ language: "en", text: english }, { language: "de", text: "„x“" }],
})
const none = Object.fromEntries(QUESTIONS.map(question => [question.name, 0]))
const answer = (values: Record<string, number>) => ({
  answers: Object.entries({ ...none, ...values }).map(([name, probability]) => ({ name, type: "predicate", probability })),
})
// Keeps the entries whose translation says so.
const decide: Decide = async input => {
  const { english } = input.input[0]!.value
  if (english.includes("broken")) throw new Error("no answer")
  return answer(english.includes("keep") ? { opinion: 1, narrative: 1 } : { routine: 1 })
}

let directory: string
let file: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "langbar-keep-"))
  file = join(directory, "history.jsonl")
})
afterEach(() => { rmSync(directory, { recursive: true, force: true }) })
const line = (entry: HistoryEntry) => JSON.stringify(entry) + "\n"

test("complex thought, expressions and real mistakes are kept; lists and routine lines are not", () => {
  expect(keeps({ ...none, opinion: 0.9, narrative: 0.6, hard: 0.3 })).toBe(true)
  expect(keeps({ ...none, opinion: 0.9, narrative: 0.6, hard: 0.3, list: 0.9 })).toBe(false)
  expect(keeps({ ...none, mistake: 0.9, routine: 0.9 })).toBe(true)
  expect(keeps({ ...none, idiom: 0.9, routine: 0.3 })).toBe(true)
  expect(keeps({ ...none, idiom: 0.9, routine: 0.8 })).toBe(false)
})

test("speaking notes are kept without asking", async () => {
  const fail: Decide = async () => { throw new Error("must not be called") }
  expect(await judge(fail, model, { ...base, ...speech })).toEqual({ keep: true })
})

const entries = [typed("keep this"), typed("drop this"), typed("broken one"), { ...base, ...speech }]
const content = entries.map(line).join("") + "not json\n"

test("a dry run reports both sides and leaves the history alone", async () => {
  writeFileSync(file, content)
  const output = join(directory, "dry")
  expect(await filterHistory({ file, output, decide, model })).toEqual({ total: 5, kept: 4, dropped: 1, failed: 1, malformed: 1 })
  expect(readFileSync(file, "utf8")).toBe(content)
  expect(readFileSync(join(output, "dropped.jsonl"), "utf8")).toContain("\"routine\":1")
  expect(readFileSync(join(output, "kept.jsonl"), "utf8")).toContain("keep this")
  await expect(filterHistory({ file, output, decide, model })).rejects.toThrow("already exists")
})

test("apply backs up first and keeps lines appended while it runs, even a half-written one", async () => {
  const late = line(typed("drop appended later"))
  writeFileSync(file, content)
  const output = join(directory, "apply")
  let appended = false
  await filterHistory({
    file, output, apply: true, model, concurrency: 1,
    decide: async (input, options) => {
      expect(readFileSync(join(output, "history.backup.jsonl"), "utf8")).toBe(content)
      if (!appended) appendFileSync(file, late + late.slice(0, 20))
      appended = true
      return decide(input, options)
    },
  })
  appendFileSync(file, late.slice(20))
  expect(readFileSync(file, "utf8")).toBe([entries[0]!, entries[2]!, entries[3]!].map(line).join("") + "not json\n" + late + late)
})

test("apply refuses a history that was rewritten underneath it", async () => {
  writeFileSync(file, content)
  await expect(filterHistory({
    file, output: join(directory, "apply"), apply: true, model,
    decide: async (input, options) => {
      writeFileSync(file, line(typed("replaced")))
      return decide(input, options)
    },
  })).rejects.toThrow("changed in place")
  expect(readFileSync(file, "utf8")).toBe(line(typed("replaced")))
})
