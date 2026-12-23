export interface Limits {
  /** Shorter Chinese messages get no note. */
  minCharacters: number
  /** Shorter Chinese messages get a note but are never judged for history. */
  minHistoryCharacters: number
  /** Shorter messages in Latin script get no note. */
  minWords: number
}

const DEFAULTS: Limits = { minCharacters: 11, minHistoryCharacters: 16, minWords: 3 }

export function parseLimits(options: Record<string, unknown>): Limits {
  const read = (name: keyof Limits) => {
    const value = options[name] ?? DEFAULTS[name]
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new Error(`opencode-langbar: ${name} must be a whole number, 0 or more`)
    }
    return value
  }
  return {
    minCharacters: read("minCharacters"),
    minHistoryCharacters: read("minHistoryCharacters"),
    minWords: read("minWords"),
  }
}

const count = (text: string) => ({
  han: text.match(/\p{Script=Han}/gu)?.length ?? 0,
  words: text.match(/[\p{Script=Latin}\p{N}][\p{Script=Latin}\p{M}\p{N}_'’./-]*/gu)?.length ?? 0,
})

/** The length of a Chinese message. Undefined when it is not Chinese, split as in detectLanguage. */
export function chineseLength(text: string): number | undefined {
  const { han, words } = count(text)
  if (han >= 2 || (han === 1 && words < 3)) return han + words
}

/** Decided by counting alone, so a short message costs no model call. */
export function worth(text: string, limits: Limits): { note: boolean; history: boolean } {
  const length = chineseLength(text)
  if (length !== undefined) {
    const note = length >= limits.minCharacters
    return { note, history: note && length >= limits.minHistoryCharacters }
  }
  // Scripts without a sensible word count here, such as Thai or kana, are never too short.
  const other = /(?![\p{Script=Latin}\p{Script=Han}])\p{L}/u.test(text)
  const note = other || count(text).words >= limits.minWords
  return { note, history: note }
}
