// Plain data and text shared by the desktop panel and the TUI. The desktop app loads only this folder.

export interface Translation {
  language: string
  text: string
}

export interface TranslationNote {
  kind?: never
  translations: readonly Translation[]
  reason?: string
}

export interface Point {
  at: string
  phrase: string
  heard: string
  aim: string
}

export interface Speech {
  kind: "speech"
  file: string
  overall: string
  strength: string
  pausing: readonly Point[]
  pronunciation: readonly (Point & { word: string })[]
  practice: string
}

export type Note = TranslationNote | Speech

export type Entry = Note & {
  time: string
  sessionID: string
  title: string
  directory: string
  source?: string
}

export interface State {
  pending: boolean
  listening?: boolean
  error?: string
  speechModel?: string
  notes: Note[]
  historyCount: number
}

export const speechPoints = (note: Speech) => [
  ...note.pausing.map(point => ({ ...point, label: `“${point.phrase}”` })),
  ...note.pronunciation.map(point => ({ ...point, label: `${point.word} (“${point.phrase}”)` })),
]

export function speechSummary(note: Speech): string {
  const points = speechPoints(note).map(point => `${point.at} ${point.label}: ${point.heard} → ${point.aim}`)
  return [
    note.overall,
    `✓ ${note.strength}`,
    ...(points.length ? points : ["Nothing clear to fix."]),
    `Practice: ${note.practice}`,
  ].join("\n")
}

export function searchText(entry: Entry): string {
  const parts = entry.kind === "speech"
    ? ["speaking", entry.file, speechSummary(entry)]
    : [entry.source, ...entry.translations.map(item => item.text)]
  return parts.join(" ").toLowerCase()
}

export function matching(entries: readonly Entry[], query: string): Entry[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return entries.filter(entry => {
    const text = searchText(entry)
    return terms.every(term => text.includes(term))
  })
}

export const stamp = (entry: Entry) => entry.time.slice(0, 16).replace("T", " ")

export const headline = (entry: Entry) => entry.kind === "speech" ? entry.overall : entry.translations[0]?.text ?? ""

/** A picked or dropped path, quoted so the server reads it back exactly, backslashes included. */
export const quotePath = (path: string) => `'${path.replaceAll("'", "'\\''")}'`

/** The file name of a picked path or of a typed one, which may be quoted or backslash-escaped. */
export function fileName(path: string, typed = false): string {
  let text = path.trim()
  if (typed) {
    const quoted = /^(['"])([\s\S]*)\1$/.exec(text)
    text = quoted ? quoted[2]! : text.replace(/\\(.)/g, "$1")
  }
  return text.slice(text.lastIndexOf("/") + 1)
}
