import type { Note } from "../src/note.ts"

export function note(en: string, de: string, reason?: string): Note {
  return { translations: [{ language: "en", text: en }, { language: "de", text: de }], ...(reason ? { reason } : {}) }
}
