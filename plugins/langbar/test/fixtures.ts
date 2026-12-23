import type { Translation } from "../gui/model.ts"
import type { Note } from "../src/note.ts"
import type { SpeechNote } from "../src/speech.ts"

/** A note as stored before the original was part of it. */
export function note(en: string, de: string, reason?: string): Note & { translations: [Translation, Translation] } {
  return { translations: [{ language: "en", text: en }, { language: "de", text: de }], ...(reason ? { reason } : {}) }
}

export const speech: SpeechNote = {
  kind: "speech",
  file: "take-1.m4a",
  overall: "Clear and steady, with two rushed spots.",
  strength: "Word endings are easy to hear.",
  pausing: [{ at: "00:02", phrase: "check stock and lead time", heard: "no pause before the list", aim: "a short pause after check" }],
  pronunciation: [{ at: "00:05", word: "quote", phrase: "and quote a landed cost", heard: "sounded like coat", aim: "start with kw" }],
  practice: "We cross-reference each part number, / check stock and lead time, / and quote a landed cost.",
}
