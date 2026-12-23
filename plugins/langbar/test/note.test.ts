import { describe, expect, test } from "bun:test"
import { isNote, notePrompt, parseLanguages, parseNote, targetLanguages, typedText } from "../src/note.ts"

describe("prompt filtering", () => {
  test.each([
    "ok", "好", "可以", "go", "继续！", " /reload ", "/test with arguments",
    "/opt/example/docs", "~/Some/file", "./foo", "../foo", "`src/index.ts`", "README.md", '"/some/file with spaces"',
    "```ts\nconst a = 1\n```",
  ])("skips %s", text => {
    expect(typedText({ text })).toBeUndefined()
  })

  test.each(["<background-result", "<system-update>", "<hindsight_knowledge>", "<skill_content>"])(
    "skips harness input containing %s", marker => {
      expect(typedText({ text: `Forwarded update:\n${marker}` })).toBeUndefined()
    },
  )

  test("skips child sessions, synthetic parts and injected steer", () => {
    const text = "Could you check this?"
    expect(typedText({ text, parentID: "ses_parent" })).toBeUndefined()
    expect(typedText({ text, synthetic: true })).toBeUndefined()
    expect(typedText({ text, metadata: { source: "plugin.steer" } })).toBeUndefined()
    expect(typedText({ text, metadata: { anotherReference: { sessionID: "ses_source" } } })).toBeUndefined()
    expect(typedText({ text, metadata: { command: "test" } })).toBeUndefined()
  })

  test.each(["明天下午我们再聊这件事。", "I have went there twice.", "可以，明天下午再聊。"])(
    "keeps %s", text => expect(typedText({ text })).toBe(text),
  )

  test.each([
    ["不是这个原因 [Image 1] 是 [Image 2] 的条不显示了", "不是这个原因 是 的条不显示了"],
    ["[Image 1] 我其实指的是History的页面卡片", "我其实指的是History的页面卡片"],
    ["看这段 [Pasted ~42 lines] 哪里错了", "看这段 哪里错了"],
    ["这个图标 [SVG: logo.svg] 太大", "这个图标 太大"],
  ])("omits attachment placeholders from %s", (text, expected) => {
    expect(typedText({ text })).toBe(expected)
  })

  test.each(["[Image 1]", "[Image 1] [Image 2]", "[Pasted ~3 lines]", "[Image 1] 好"])(
    "skips a message that is only attachments or an approval around them: %s", text => {
      expect(typedText({ text })).toBeUndefined()
    },
  )
})

const output = (language: string, ...lines: string[]) => [`Language: ${language}`, ...lines].join("\n")
const zh = "zh: 我昨天去过了。"
const en = "en: I went there yesterday."
const de = "de: „Ich war gestern dort.“"

describe("languages", () => {
  test("defaults to Chinese, English and German and takes two or three", () => {
    expect(parseLanguages()).toEqual(["zh", "en", "de"])
    expect(parseLanguages(["FR", "ja"])).toEqual(["fr", "ja"])
    for (const value of [["en"], ["en", "EN"], ["en-US", "en-GB"], ["zh", "en", "de", "fr"], ["en", "??"], "en"]) {
      expect(() => parseLanguages(value)).toThrow("two or three distinct language tags")
    }
  })

  test.each([
    ["zh", ["en", "de"]], ["zh-TW", ["en", "de"]], ["en", ["zh", "de"]], ["de", ["zh", "en"]], ["fr", ["zh", "en"]],
  ])("a message in %s gets cards for %p", (written, targets) => {
    expect(targetLanguages(written, ["zh", "en", "de"])).toEqual(targets)
  })

  test("two languages give one card when the message is in one of them", () => {
    expect(targetLanguages("zh", ["en", "de"])).toEqual(["en", "de"])
    expect(targetLanguages("en", ["en", "de"])).toEqual(["de"])
  })

  test("the prompt lists the cards for every message language", () => {
    const prompt = notePrompt("Hi")
    expect(prompt).toContain("- zh: \"en: <idiomatic English>\", then \"de: „<idiomatic German>“\"")
    expect(prompt).toContain("- de: \"zh: <idiomatic Simplified Chinese>\", then \"en: <idiomatic English>\"")
    expect(prompt).toContain("- any other language: \"zh:")
  })
})

describe("model output", () => {
  test("takes the message language from the model", () => {
    expect(parseNote(output("zh", en, de))).toEqual({
      language: "zh", translations: [{ language: "en", text: "I went there yesterday." }, { language: "de", text: "„Ich war gestern dort.“" }],
    })
    expect(parseNote(output("de", zh, en))!.translations.map(item => item.language)).toEqual(["zh", "en"])
    expect(parseNote(output("fr", zh, en))!.language).toBe("fr")
    expect(parseNote(output("en", "de: „Gut.“"), ["en", "de"])!.translations).toHaveLength(1)
  })

  test("reads a correction with its reason", () => {
    const lines = output("en", zh, de, "Correction: I went there yesterday.", "Reason: Use the past tense with “yesterday”.")
    expect(parseNote(lines, undefined, "I have went there yesterday.")).toMatchObject({
      correction: "I went there yesterday.", reason: "Use the past tense with “yesterday”.",
    })
  })

  test("drops a correction that changes nothing or is for a language not asked for", () => {
    const fix = ["Correction: I went there yesterday.", "Reason: None."]
    expect(parseNote(output("en", zh, de, ...fix), undefined, "Well. I went there\nyesterday.")).not.toHaveProperty("correction")
    expect(parseNote(output("fr", zh, en, "Correction: Salut.", "Reason: None."), undefined, "Slut.")).not.toHaveProperty("reason")
  })

  test("recognizes SKIP", () => expect(parseNote("\nSKIP\n")).toBeNull())

  test.each([
    output("zh", en), output("zh", de, en), output("en", en, de), output("Chinese please", en, de), output("zh", en, "de: Hallo"),
    output("zh", en, de, "Extra"), output("en", zh, de, "Correction: Fixed."), output("en", zh, de, "Reason: Why."),
    `${en}\n${de}`,
  ])("rejects malformed output %s", text => expect(() => parseNote(text)).toThrow("Invalid language note"))

  test("notes stored before the original and new ones both load", () => {
    const pair = [{ language: "en", text: "Hi" }, { language: "de", text: "„Hallo“" }]
    expect(isNote({ translations: pair, reason: "r" })).toBe(true)
    expect(isNote({ translations: pair.slice(1), language: "en", correction: "Hi.", reason: "r" })).toBe(true)
    expect(isNote({ translations: [] })).toBe(false)
    expect(isNote({ translations: [pair[0], pair[0]] })).toBe(false)
    expect(isNote({ translations: pair, language: 1 })).toBe(false)
  })
})
