import {
  closeSync, createReadStream, existsSync, fstatSync, linkSync, mkdirSync,
  openSync, readFileSync, readSync, readdirSync, statSync, unlinkSync, writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { isNote } from "./note.ts"
import { isFeedback, speechKeys } from "./speech.ts"
import { STATE_DIRECTORY, type SidebarNote, type StoredNote } from "./store.ts"

export type HistoryEntry = SidebarNote & {
  time: string
  sessionID: string
  title: string
  directory: string
  source?: string
}

export const HISTORY_LIMIT = 500
const required = ["time", "sessionID", "title", "directory"]
const fields = new Set([...required, "source", "translations", "reason", "language", "correction"])
const speechFields = new Set([...required, "kind", "file", ...speechKeys])

export function localTimestamp(ms: number): string {
  const offset = -new Date(ms).getTimezoneOffset()
  const pad = (value: number) => String(value).padStart(2, "0")
  return new Date(ms + offset * 60_000).toISOString().replace(
    /Z$/, `${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`,
  )
}

export function isEntry(value: unknown): value is HistoryEntry {
  if (!value || typeof value !== "object") return false
  const entry = value as Record<string, unknown>
  const speech = entry.kind === "speech"
  return required.every(key => typeof entry[key] === "string") &&
    Object.keys(entry).every(key => (speech ? speechFields : fields).has(key)) &&
    Number.isFinite(Date.parse(entry.time as string)) &&
    (speech
      ? typeof entry.file === "string" && isFeedback(entry)
      : (entry.source === undefined || typeof entry.source === "string") && isNote(entry))
}

const encode = (entry: HistoryEntry) => JSON.stringify(entry) + "\n"

export function appendLine(directory: string, file: string, line: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const fd = openSync(file, "a+", 0o600)
  try {
    const { size } = fstatSync(fd)
    const tail = Buffer.alloc(1)
    // Preserve an incomplete line left by an interrupted write; the reader
    // can skip it without losing the first successful append after it.
    const separator = size > 0 && readSync(fd, tail, 0, 1, size - 1) === 1 && tail[0] !== 10 ? "\n" : ""
    writeFileSync(fd, separator + line)
  } finally {
    closeSync(fd)
  }
}

export function historyStore(directory = STATE_DIRECTORY, warn = console.warn) {
  const file = join(directory, "history.jsonl")
  let snapshot: { key: string; result: ReturnType<typeof scan> } | undefined
  let warnedThrough = 0

  function seed() {
    if (existsSync(file)) return
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const entries: HistoryEntry[] = []
    for (const name of readdirSync(directory)) {
      if (!/^[\w-]+\.json$/.test(name)) continue
      try {
        const notes = JSON.parse(readFileSync(join(directory, name), "utf8")) as StoredNote[]
        for (const { created, messageID: _messageID, ...note } of notes) {
          const entry = { sessionID: name.slice(0, -5), directory: "", title: "", time: localTimestamp(created), ...note }
          if (isEntry(entry)) entries.push(entry)
        }
      } catch {
        warn(`[opencode-langbar] Cannot seed history from ${name}.`)
      }
    }
    entries.sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    const temp = join(directory, `history.${crypto.randomUUID()}.tmp`)
    writeFileSync(temp, entries.map(encode).join(""), { mode: 0o600, flag: "wx" })
    try {
      // Publish the complete seed once, without replacing a file another location created.
      linkSync(temp, file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
    } finally {
      unlinkSync(temp)
    }
  }

  async function scan(size: number) {
    let notes: { entry: HistoryEntry; time: number; line: number }[] = []
    let count = 0
    if (size === 0) return { count, entries: [] }
    const newestFirst = (a: (typeof notes)[number], b: (typeof notes)[number]) => b.time - a.time || b.line - a.line
    const input = createReadStream(file, { end: size - 1, encoding: "utf8" })
    let line = 0
    for await (const text of createInterface({ input, crlfDelay: Infinity })) {
      line++
      try {
        const entry: unknown = JSON.parse(text)
        if (!isEntry(entry)) throw new Error("Invalid history entry")
        notes.push({ entry, time: Date.parse(entry.time), line })
        count++
        if (notes.length === HISTORY_LIMIT * 2) notes = notes.sort(newestFirst).slice(0, HISTORY_LIMIT)
      } catch {
        if (line > warnedThrough) warn(`[opencode-langbar] Skipping malformed history line ${line}.`)
      }
    }
    warnedThrough = Math.max(warnedThrough, line)
    return { count, entries: notes.sort(newestFirst).slice(0, HISTORY_LIMIT).map(note => note.entry) }
  }

  return {
    seed,
    append(entry: HistoryEntry) {
      seed()
      appendLine(directory, file, encode(entry))
    },
    read() {
      seed()
      const { ino, size, mtimeMs } = statSync(file)
      const key = `${ino}/${size}/${mtimeMs}`
      if (snapshot?.key === key) return snapshot.result
      // Serialize scans so concurrent RPCs cannot warn again for the same lines.
      const result = (snapshot?.result ?? Promise.resolve()).catch(() => undefined).then(() => scan(size))
      snapshot = { key, result }
      void result.catch(() => { if (snapshot?.key === key) snapshot = undefined })
      return result
    },
  }
}
