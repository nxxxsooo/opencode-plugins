import {
  existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync,
} from "node:fs"
import { join, resolve } from "node:path"
import { DEFAULT_LANGUAGES, isNote } from "./note.ts"
import { STATE_DIRECTORY } from "./store.ts"

function migrateNote(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value
  const { en, de, ...rest } = value as Record<string, unknown>
  if (typeof en !== "string" || typeof de !== "string" || rest.translations !== undefined) return value
  const [first, second] = DEFAULT_LANGUAGES
  const note = { ...rest, translations: [{ language: first, text: en }, { language: second, text: de }] }
  return isNote(note) ? note : value
}

export function migrateState(directory: string, backup: string) {
  if (resolve(backup) === resolve(directory)) throw new Error("Choose a separate backup directory.")
  const changes = readdirSync(directory).filter(name => /^ses_[\w-]+\.json$/.test(name) || name === "history.jsonl")
    .map(name => {
      const path = join(directory, name)
      const stat = statSync(path)
      const before = readFileSync(path, "utf8")
      let records = 0
      const convert = (value: unknown) => {
        const next = migrateNote(value)
        if (next !== value) records++
        return next
      }
      const after = name.endsWith(".jsonl")
        ? before.split("\n").map(line => {
          try {
            const value: unknown = JSON.parse(line)
            const next = convert(value)
            return value === next ? line : JSON.stringify(next)
          } catch {
            return line
          }
        }).join("\n")
        : JSON.stringify((JSON.parse(before) as unknown[]).map(convert))
      return { name, path, stat, before, after, records }
    }).filter(change => change.records > 0)
  if (!changes.length) return { files: 0, records: 0 }
  mkdirSync(backup, { mode: 0o700 })
  for (const { name, stat, before } of changes) {
    const saved = join(backup, name)
    writeFileSync(saved, before, { flag: "wx", mode: 0o600 })
    utimesSync(saved, stat.atime, stat.mtime)
  }
  for (const { path, stat, before, after } of changes) {
    const temp = `${path}.${crypto.randomUUID()}.tmp`
    writeFileSync(temp, after, { flag: "wx", mode: 0o600 })
    try {
      utimesSync(temp, stat.atime, stat.mtime)
      if (readFileSync(path, "utf8") !== before) throw new Error("State changed during migration. Retry with a fresh backup path.")
      renameSync(temp, path)
    } finally {
      if (existsSync(temp)) unlinkSync(temp)
    }
  }
  return { files: changes.length, records: changes.reduce((count, change) => count + change.records, 0) }
}

if (import.meta.main) {
  const backup = process.argv[2]
  if (!backup) throw new Error("Usage: bun src/migrate-state.ts <new-backup-directory>")
  const { files, records } = migrateState(STATE_DIRECTORY, backup)
  console.log(`Migrated ${records} notes across ${files} files.`)
}
