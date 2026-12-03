import { describe, expect, test } from "bun:test"
import { notePrompt, parseLanguages, parseNote, typedText } from "../src/note.ts"
import { note } from "./fixtures.ts"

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

describe("model output", () => {
  test("parses the note and an optional reason", () => {
    const example = note("I've been there twice.", "„Ich war zweimal dort.“")
    const lines = `1: ${example.translations[0].text}\n2: ${example.translations[1].text}`
    expect(parseNote(lines)).toEqual(example)
    expect(parseNote(`${lines}\nReason: Use the past participle after “have”.`)).toEqual({
      ...example, reason: "Use the past participle after “have”.",
    })
  })

  test("recognizes SKIP", () => expect(parseNote("\nSKIP\n")).toBeNull())

  test.each(["1: Hello", "1: Hello\n2: Hallo", "1: Hi\n2: „Hallo“\nExtra"])(
    "rejects malformed output %s", output => expect(() => parseNote(output)).toThrow("Invalid language note"),
  )

  test("uses configured language tags in order", () => {
    const pair = parseLanguages(["FR", "ja"])
    expect(notePrompt("Hi", pair)).toContain("1: <idiomatic French>\n2: <idiomatic Japanese>")
    expect(parseNote("1: Bonjour\n2: こんにちは", pair)?.translations).toEqual([
      { language: "fr", text: "Bonjour" }, { language: "ja", text: "こんにちは" },
    ])
    expect(() => parseLanguages(["en", "EN"])).toThrow("two distinct language tags")
  })
})
