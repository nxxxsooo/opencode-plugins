import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { migrateState } from "../src/migrate-state.ts"
import { note } from "./fixtures.ts"

test("migrates legacy history and session notes, backing up bytes and preserving expiry timestamps", () => {
  const root = mkdtempSync(join(tmpdir(), "langbar-migration-"))
  const state = join(root, "state")
  const backup = join(root, "backup")
  const latest = { messageID: "msg_1", created: 42, en: "Hello", de: "„Hallo“" }
  const history = JSON.stringify({ time: "2026-12-03T08:00:00Z", en: "Hello", de: "„Hallo“", source: "你好" }) + "\ninvalid\n"
  try {
    mkdirSync(state)
    const sessionPath = join(state, "ses_one.json")
    const historyPath = join(state, "history.jsonl")
    writeFileSync(sessionPath, JSON.stringify([latest]))
    writeFileSync(historyPath, history)
    utimesSync(sessionPath, 42, 42)
    expect(migrateState(state, backup)).toEqual({ files: 2, records: 2 })
    expect(readFileSync(join(backup, "ses_one.json"), "utf8")).toBe(JSON.stringify([latest]))
    expect(readFileSync(join(backup, "history.jsonl"), "utf8")).toBe(history)
    expect(JSON.parse(readFileSync(sessionPath, "utf8"))).toEqual([{ messageID: "msg_1", created: 42, ...note("Hello", "„Hallo“") }])
    const [line, invalid] = readFileSync(historyPath, "utf8").split("\n")
    expect(JSON.parse(line!)).toEqual({ time: "2026-12-03T08:00:00Z", source: "你好", ...note("Hello", "„Hallo“") })
    expect(invalid).toBe("invalid")
    expect(statSync(sessionPath).mtimeMs).toBe(42_000)
    expect(migrateState(state, join(root, "another-backup"))).toEqual({ files: 0, records: 0 })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
