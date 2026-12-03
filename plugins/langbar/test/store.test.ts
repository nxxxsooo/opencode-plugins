import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync, utimesSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { noteStore, NOTE_LIMIT, SESSION_TTL } from "../src/store.ts"
import { note } from "./fixtures.ts"

test("notes persist per session, retain the newest 20 in message order, and expire", () => {
  const root = mkdtempSync(join(tmpdir(), "opencode-langbar-"))
  const now = Date.now()
  const stored = (created: number) => ({
    messageID: `msg_${created}`, created, ...note(`English ${created}`, `„Deutsch ${created}“`),
  })
  try {
    const store = noteStore(root, () => now)
    for (let i = NOTE_LIMIT + 5; i > 0; i--) store.append("ses_recent", stored(i))
    store.append("ses_recent", { ...stored(15), ...note("Duplicate", "„Duplikat“") })
    store.append("ses_old", stored(1))
    const old = join(root, "ses_old.json")
    utimesSync(old, (now - SESSION_TTL - 1000) / 1000, (now - SESSION_TTL - 1000) / 1000)

    const reopened = noteStore(root, () => now)
    expect(reopened.read("ses_recent")).toEqual(Array.from({ length: NOTE_LIMIT }, (_, i) => stored(i + 6)))
    expect(reopened.read("ses_old")).toEqual([])
    reopened.prune()
    expect(existsSync(old)).toBeFalse()
    expect(reopened.read("ses_recent")).toHaveLength(NOTE_LIMIT)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
