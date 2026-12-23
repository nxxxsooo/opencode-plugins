import { expect, test } from "bun:test"
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { HISTORY_LIMIT, historyStore, localTimestamp, type HistoryEntry } from "../src/history.ts"
import { noteStore } from "../src/store.ts"
import { note, speech } from "./fixtures.ts"

const start = Date.parse("2026-12-03T08:00:00Z")
function entry(index: number): HistoryEntry {
  return {
    time: localTimestamp(start + index * 1000),
    sessionID: "ses_testing",
    title: "A language session",
    directory: "/work/langbar",
    source: "第一行。\n第二行。",
    ...note(`English ${index}`, "„Deutsch“"),
  }
}

test("seeds oldest first exactly once and appends one JSON object per note", () => {
  const directory = mkdtempSync(join(tmpdir(), "langbar-history-"))
  try {
    const store = noteStore(directory)
    store.append("ses_a", { messageID: "message_2", created: start + 2000, ...note("Later", "„Später“") })
    store.append("ses_z", { messageID: "message_1", created: start + 1000, ...note("First", "„Zuerst“") })
    const history = historyStore(directory)
    history.seed()
    history.append(entry(3))
    // Future startups must not backfill anything into an existing file.
    store.append("ses_new", { messageID: "message_4", created: start + 4000, ...note("Post seed", "„Danach“") })
    historyStore(directory).seed()
    const lines = readFileSync(join(directory, "history.jsonl"), "utf8").trimEnd().split("\n")
    expect(lines).toHaveLength(3)
    const notes = lines.map(line => JSON.parse(line))
    expect(notes.map(note => note.translations[0].text)).toEqual(["First", "Later", "English 3"])
    expect(notes[0]).not.toHaveProperty("source")
    expect(notes[2]).toEqual(entry(3))
    expect(notes[2].time).toMatch(/[+-]\d\d:\d\d$/)
    expect(Date.parse(notes[2].time)).toBe(start + 3000)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("caps results at 500, sorts by time and warns once per malformed line", async () => {
  const directory = mkdtempSync(join(tmpdir(), "langbar-history-"))
  const warnings: string[] = []
  try {
    const history = historyStore(directory, warning => warnings.push(warning))
    for (let index = HISTORY_LIMIT + 1; index >= 0; index--) history.append(entry(index))
    appendFileSync(join(directory, "history.jsonl"), "broken JSON")
    const { count, entries } = await history.read()
    expect(count).toBe(HISTORY_LIMIT + 2)
    expect(entries).toEqual(Array.from({ length: HISTORY_LIMIT }, (_, i) => entry(HISTORY_LIMIT + 1 - i)))
    history.append(entry(HISTORY_LIMIT + 2))
    expect((await history.read()).entries[0]).toEqual(entry(HISTORY_LIMIT + 2))
    expect(warnings).toHaveLength(1)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("existing translation lines and caches load unchanged next to speaking entries", async () => {
  const directory = mkdtempSync(join(tmpdir(), "langbar-history-"))
  try {
    const old = "{\"time\":\"2026-12-03T17:25:00+08:00\",\"sessionID\":\"ses_old\",\"title\":\"Old\",\"directory\":\"/work\",\"source\":\"hi\",\"translations\":[{\"language\":\"en\",\"text\":\"Hi\"},{\"language\":\"de\",\"text\":\"„Hallo“\"}]}\n"
    appendFileSync(join(directory, "history.jsonl"), old)
    const cached = [{ messageID: "msg_1", created: start, ...note("Hi", "„Hallo“") }]
    appendFileSync(join(directory, "ses_old.json"), JSON.stringify(cached))
    const history = historyStore(directory, message => { throw new Error(message) })
    history.append({ time: localTimestamp(start + 86_400_000), sessionID: "ses_old", title: "Old", directory: "/work", ...speech })
    const { entries, count } = await history.read()
    expect(count).toBe(2)
    expect(entries.map(item => item.kind)).toEqual(["speech", undefined])
    expect(entries[1]).toEqual(JSON.parse(old))
    const store = noteStore(directory)
    expect(store.read("ses_old")).toEqual(cached)
    store.append("ses_old", { messageID: "speech_1", created: Date.now(), ...speech })
    expect(store.read("ses_old").map(item => item.kind)).toEqual([undefined, "speech"])
    expect(readFileSync(join(directory, "history.jsonl"), "utf8").startsWith(old)).toBe(true)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
