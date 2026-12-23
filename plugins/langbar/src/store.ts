import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Note } from "./note.ts"
import type { SpeechNote } from "./speech.ts"

export const NOTE_LIMIT = 20
export const SESSION_TTL = 14 * 24 * 60 * 60 * 1000
export const STATE_DIRECTORY = join(homedir(), ".local", "state", "opencode-langbar")

export type SidebarNote = Note | SpeechNote

export type StoredNote = SidebarNote & {
  messageID: string
  created: number
}

function sessionFile(sessionID: string) {
  if (!/^[\w-]+$/.test(sessionID)) throw new Error("Invalid session ID")
  return `${sessionID}.json`
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT"
}

export function noteStore(directory = STATE_DIRECTORY, now = Date.now) {
  function read(sessionID: string): StoredNote[] {
    const file = join(directory, sessionFile(sessionID))
    try {
      if (now() - statSync(file).mtimeMs >= SESSION_TTL) return []
      return JSON.parse(readFileSync(file, "utf8")) as StoredNote[]
    } catch (error) {
      if (missing(error)) return []
      throw error
    }
  }

  function append(sessionID: string, note: StoredNote) {
    const notes = read(sessionID)
    if (notes.some(item => item.messageID === note.messageID)) return
    notes.push(note)
    notes.sort((a, b) => a.created - b.created)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const file = join(directory, sessionFile(sessionID))
    const temp = `${file}.${crypto.randomUUID()}.tmp`
    writeFileSync(temp, JSON.stringify(notes.slice(-NOTE_LIMIT)), { mode: 0o600 })
    try {
      renameSync(temp, file)
    } catch (error) {
      unlinkSync(temp)
      throw error
    }
  }

  function prune() {
    try {
      for (const name of readdirSync(directory)) {
        if (!/^[\w-]+\.json$/.test(name)) continue
        const file = join(directory, name)
        try {
          if (now() - statSync(file).mtimeMs >= SESSION_TTL) unlinkSync(file)
        } catch (error) {
          if (!missing(error)) throw error
        }
      }
    } catch (error) {
      if (!missing(error)) throw error
    }
  }

  return { read, append, prune }
}
