// Plain data and text shared by the desktop panel and the TUI. The desktop app loads only this folder.

export interface Translation {
  language: string
  text: string
}

export interface TranslationNote {
  kind?: never
  translations: readonly Translation[]
  reason?: string
  /** The message as typed. Notes made before it was stored have none. */
  source?: string
  /** The language the message is mainly written in. */
  language?: string
  /** The one sentence of the message with a mistake, corrected. */
  correction?: string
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
}

export const ANALYSIS_LIMITS = { grammar: 2, vocabulary: 4, expression: 2 }

/** What one message can teach about the user's English. Explanations are in Chinese. */
export interface Analysis {
  /** A longer Chinese message said more clearly, in Chinese. */
  tidy?: string
  grammar: { pattern: string; explanation: string }[]
  vocabulary: { term: string; meaning: string; example: string }[]
  expression: { instead: string; phrase: string; use: string }[]
}

export interface AnalysisResult {
  analysis?: Analysis
  error?: string
}

export const ANALYSIS_EMPTY = "Nothing worth adding for this message."

/** A typed message the Improve tab can study. The session cache and history agree on its session and time. */
export interface Typed {
  sessionID: string
  time: string
  title?: string
  text: string
}

export const analysisKey = (message: { sessionID: string; time: string }) => `${message.sessionID}\n${Date.parse(message.time)}`

/** The parts that have something to say: English first, the Chinese explanation under it. */
export const analysisSections = (analysis: Analysis) => [
  { title: "Grammar", points: analysis.grammar.map(point => ({ head: point.pattern, note: point.explanation, extra: "" })) },
  { title: "Vocabulary", points: analysis.vocabulary.map(point => ({ head: point.term, note: point.meaning, extra: point.example })) },
  { title: "Expression", points: analysis.expression.map(point => ({ head: point.phrase, note: point.use, extra: `instead of “${point.instead}”` })) },
].filter(section => section.points.length)

export interface State {
  pending: boolean
  listening?: boolean
  error?: string
  speechModel?: string
  notes: Note[]
  historyCount: number
  /** The session's newest typed message that has a note. */
  typed?: { time: string; text: string }
}

export const baseLanguage = (tag: string) => tag.split("-")[0]!.toLowerCase()
export const languageLabel = (tag: string) => baseLanguage(tag) === "zh" ? "CN" : tag.toUpperCase()
/** One colour per language wherever its card sits. */
export const languageTone = (tag: string) =>
  baseLanguage(tag) === "zh" ? "success" as const : baseLanguage(tag) === "de" ? "warning" as const : "accent" as const

/** The English wording of a note: its translation, or what was typed in English, corrected if need be. */
export function englishText(note: TranslationNote): string {
  const translated = note.translations.find(item => baseLanguage(item.language) === "en")?.text
  const typed = note.language && baseLanguage(note.language) === "en" ? note.correction ?? note.source : undefined
  return translated ?? typed ?? note.translations[0]?.text ?? ""
}

/** Originals this long start folded in the desktop panel. */
export const longOriginal = (text: string) => text.length > 400 || text.split("\n").length > 6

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
    : [entry.source, entry.correction, ...entry.translations.map(item => item.text)]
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

/** A history row: the message as typed, on one line. */
export const headline = (entry: Entry) =>
  entry.kind === "speech" ? entry.overall : entry.source?.replace(/\s+/g, " ").trim() || englishText(entry)

export const typedOf = (entry: TranslationNote & { sessionID: string; time: string; title?: string }): Typed =>
  ({ sessionID: entry.sessionID, time: entry.time, title: entry.title, text: entry.source ?? englishText(entry) })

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
